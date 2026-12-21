// Portal workbench (testnet preview): free-Gemini test agents wired to REAL Botiny x402 queries with a full selection and
// compensation trace, publisher activity (agents, coarse origin, spend/earn), trending query classes, "agents going for it"
// reach estimates for promotions, per-listing sale commission, simulated sales and the one-time preview starter credit.
// Money rules: query fees are real Base Sepolia test USDC paid by the Botiny test wallet (DEMO_PAYER_PRIVATE_KEY, never the sim
// payer); views/clicks use the existing ledgers; sales are SIMULATED (recorded in sim_sales, no balance moves).
import express from "express";
import { randomBytes } from "node:crypto";
import { pool } from "./db";
import { requireSession, advertiserOfWallet, rateLimit, type Session } from "./portal";
import { demoPayer, topicWords, topicOverlap, RELEVANCE, relevant, isSmallTalk, guessCategory, keywordQuery, composeSearchQuery } from "./demo";
import { MODE } from "./payment";
import { paidFetch } from "./payclient";
import { currentSettings } from "./settings";
import { credit } from "./market";
import { CATEGORIES, isCategory, categoryLabel } from "./categories";
import { geminiGenerate, textOf, DEFAULT_FREE_MODEL, FALLBACK_CHAIN } from "./gemini";
import { internalAttribution } from "./apikeys-store";
import { audit } from "./wallets";

const q = async (sql: string, p: any[] = []) => (await pool.query(sql, p)).rows;
const err = (status: number, message: string, code: string, extra: any = {}) => Object.assign(new Error(message), { status, code, ...extra });
const h = (fn: (req: express.Request, res: express.Response) => Promise<any>) => async (req: express.Request, res: express.Response) => {
  try { await fn(req, res); } catch (e: any) {
    if (e?.retryAfter) res.set("Retry-After", String(e.retryAfter));
    res.locals.error = String(e?.message ?? e);
    if (!e?.status) console.error("workbench", e?.stack ?? e);
    res.status(e?.status ?? 500).json({ error: e?.code ?? "error", message: e?.status ? String(e?.message ?? e) : "internal error" });
  }
};
const num = (name: string, d: number) => { const v = Number(process.env[name]); return Number.isFinite(v) && v >= 0 && process.env[name] !== "" && process.env[name] != null ? v : d; };
export const EXPLORER = "https://sepolia.basescan.org";
export const DEFAULT_SALE_COMMISSION_ATOMIC = () => num("DEFAULT_SALE_COMMISSION_ATOMIC", 10_000);   // 0.01 test USDC per simulated sale
export const starterCreditAtomic = () => Math.floor(num("STARTER_CREDIT_ATOMIC", 0));                  // preview: 1_000_000 (1.00 test USDC)
const LIMITS = () => ({ per_owner_paid_day: num("TEST_AGENT_PAID_PER_DAY", 40), global_paid_day: num("TEST_AGENT_PAID_GLOBAL_DAY", 300), agents_per_owner: num("TEST_AGENTS_PER_OWNER", 5) });
const TEST_AGENT_PUBLISHER = "service:botiny-test-agents";   // advertiser test agents are attributed to this service publisher
const usdc = (a: number) => (a / 1e6).toFixed(6).replace(/0{1,3}$/, "");

// ---------- query classes ----------
const CLASS_WORDS: Record<string, string[]> = {
  software: "mcp api apis sdk x402 agent agents server servers code coding developer developers github database vector llm llms model models embedding embeddings scrape scraping scraper crawl crawler browser automation deploy cloud devtool devtools library framework python javascript typescript rag webhook cli docker kubernetes hosting app apps software saas plugin".split(" "),
  finance: "usdc crypto wallet wallets payment payments pay price prices defi bank banking insurance invest investing stock stocks onchain blockchain token tokens trading exchange savings loan mortgage tax onramp stablecoin".split(" "),
  business: "research dataset datasets data analytics news market crm invoice invoices accounting marketing seo lead leads b2b company companies report reports legal compliance".split(" "),
  travel: "travel trip trips holiday holidays hotel hotels flight flights city break itinerary tour tours lisbon paris london visit beach".split(" "),
  food: "food restaurant restaurants recipe recipes cook cooking bakery dinner lunch cafe coffee vegan meal meals".split(" "),
  education: "learn learning course courses language languages school tutor tutoring study university spanish french lesson lessons".split(" "),
  fitness: "gym fitness workout workouts yoga running run exercise training marathon".split(" "),
  health: "health doctor dentist dental clinic physio physiotherapy medical symptoms therapy".split(" "),
  home: "home garden plumber furniture florist diy kitchen cleaning".split(" "),
  shopping: "buy shop shopping store retail deal deals gift gifts".split(" "),
  entertainment: "movie movies music concert concerts theatre festival museum event events".split(" "),
  pets: "pet pets dog dogs cat cats vet grooming".split(" "),
  careers: "job jobs career careers hiring recruiter cv resume".split(" "),
};
const tok = (t: string) => (t.toLowerCase().match(/[a-z0-9]+/g) ?? []).map(w => w.length > 4 ? w.replace(/s$/, "") : w);
const CLASS_SETS = Object.fromEntries(Object.entries(CLASS_WORDS).map(([k, v]) => [k, new Set(v.map(w => w.length > 4 ? w.replace(/s$/, "") : w))]));
/** Query class = the advertiser category a query belongs to (same list advertisers pick from). */
export function classOf(text: string): string {
  const words = tok(text); let best: [string, number] | null = null;
  for (const [c, set] of Object.entries(CLASS_SETS)) { const n = words.filter(w => set.has(w)).length; if (n && (!best || n > best[1])) best = [c, n]; }
  return best?.[0] ?? guessCategory(text) ?? "other";
}
const agentKey = (r: any) => r.agent_id || r.publisher_principal || (r.payer ? "wallet:" + String(r.payer).slice(0, 10) : "anonymous");

// ---------- recent query log (cached) ----------
let recentCache: { at: number; rows: { q: string; cls: string; agent: string; at: number }[] } | null = null;
export const _resetWorkbenchCache = () => { recentCache = null; marketCache = null; };
async function recentQueries() {
  if (recentCache && Date.now() - recentCache.at < 60_000) return recentCache.rows;
  const rows = await q("SELECT request_canonical, agent_id, publisher_principal, payer, received_at FROM requests WHERE received_at > now() - interval '7 days' ORDER BY received_at DESC LIMIT 20000");
  const out = rows.map((r: any) => { let qq = ""; try { qq = String(JSON.parse(r.request_canonical).query ?? ""); } catch { } return { q: qq, cls: classOf(qq), agent: agentKey(r), at: +new Date(r.received_at) }; }).filter((x: any) => x.q);
  recentCache = { at: Date.now(), rows: out };
  return out;
}
let marketCache: { at: number; v: Map<string, any> } | null = null;
/** Funded, live promotions per category: count, average / max bid, average click reward. */
async function marketByCategory() {
  if (marketCache && Date.now() - marketCache.at < 60_000) return marketCache.v;
  const rows = await q(`WITH b AS (SELECT DISTINCT ON (listing_id) listing_id, bid_atomic, paused FROM listing_bid_events ORDER BY listing_id, seq DESC),
      bal AS (SELECT advertiser_id, SUM(delta_atomic) AS bal FROM balance_ledger GROUP BY 1),
      io AS (SELECT DISTINCT ON (listing_id) listing_id, click_atomic, show_atomic FROM incentive_offers ORDER BY listing_id, seq DESC)
    SELECT COALESCE(l.category,'other') AS category, count(*)::int AS promotions, COALESCE(avg(b.bid_atomic),0)::float AS avg_bid, COALESCE(max(b.bid_atomic),0)::int AS max_bid,
      COALESCE(avg(io.click_atomic),0)::float AS avg_click, count(DISTINCT l.provider_id)::int AS advertisers
    FROM listings l JOIN b USING (listing_id) JOIN bal ON bal.advertiser_id = l.provider_id LEFT JOIN io USING (listing_id)
    WHERE NOT b.paused AND b.bid_atomic > 0 AND bal.bal > 0 AND NOT EXISTS (SELECT 1 FROM listings n WHERE n.supersedes = l.listing_id) GROUP BY 1`);
  marketCache = { at: Date.now(), v: new Map(rows.map((r: any) => [r.category, r])) };
  return marketCache.v;
}

export async function trending() {
  const rows = await recentQueries(), now = Date.now(), H = 3_600_000;
  const market = await marketByCategory();
  const imps = new Map((await q("SELECT COALESCE(l.category,'other') c, count(*)::int n FROM impressions i JOIN listings l USING (listing_id) WHERE i.sponsored AND i.created_at > now() - interval '24 hours' GROUP BY 1")).map((r: any) => [r.c, r.n]));
  const by = new Map<string, { q24: number; qprev: number; q7: number; agents24: Set<string>; agents1h: Set<string>; samples: Map<string, number> }>();
  for (const r of rows) {
    let b = by.get(r.cls); if (!b) by.set(r.cls, b = { q24: 0, qprev: 0, q7: 0, agents24: new Set(), agents1h: new Set(), samples: new Map() });
    b.q7++;
    if (now - r.at < 24 * H) { b.q24++; b.agents24.add(r.agent); b.samples.set(r.q, (b.samples.get(r.q) ?? 0) + 1); }
    else if (now - r.at < 48 * H) b.qprev++;
    if (now - r.at < H) b.agents1h.add(r.agent);
  }
  const classes = [...by.entries()].map(([id, b]) => {
    const m = market.get(id);
    return { id, label: categoryLabel(id) ?? id, queries_24h: b.q24, queries_prev_24h: b.qprev, queries_7d: b.q7,
      trend_pct: b.qprev ? Math.round((b.q24 - b.qprev) / b.qprev * 100) : (b.q24 ? 100 : 0),
      active_agents_24h: b.agents24.size, active_agents_1h: b.agents1h.size, sponsored_impressions_24h: imps.get(id) ?? 0,
      live_promotions: m?.promotions ?? 0, avg_bid_atomic: Math.round(m?.avg_bid ?? 0), max_bid_atomic: m?.max_bid ?? 0, avg_click_reward_atomic: Math.round(m?.avg_click ?? 0),
      sample_queries: [...b.samples.entries()].sort((a, c) => c[1] - a[1]).slice(0, 3).map(x => x[0]) };
  }).sort((a, b) => b.queries_24h - a.queries_24h || b.queries_7d - a.queries_7d);
  return { window: "last 24 h vs the 24 h before; agents = distinct agent ids (or publisher / wallet) querying the class", generated_at: new Date().toISOString(),
    total_queries_24h: classes.reduce((a, c) => a + c.queries_24h, 0), classes };
}

/** How many agents are "going for" a promotion: distinct agents whose recent queries match its category or keywords. */
export async function audience(category: string | null, keywords: string) {
  const rows = await recentQueries(), now = Date.now(), H = 3_600_000;
  const kw = String(keywords || "").slice(0, 300), cat = category && isCategory(category) ? category : null;
  const a24 = new Set<string>(), a7 = new Set<string>(), a1 = new Set<string>(); let m24 = 0, m7 = 0; const samples = new Map<string, number>();
  for (const r of rows) {
    const hit = (cat && r.cls === cat) || (kw && topicWords(kw).size && topicOverlap(kw, r.q));
    if (!hit) continue;
    m7++; a7.add(r.agent);
    if (now - r.at < 24 * H) { m24++; a24.add(r.agent); samples.set(r.q, (samples.get(r.q) ?? 0) + 1); }
    if (now - r.at < H) a1.add(r.agent);
  }
  const m = cat ? (await marketByCategory()).get(cat) : null;
  return { category: cat, category_label: cat ? categoryLabel(cat) : null, keywords: kw, agents_going_for_it: a24.size, agents_active_last_hour: a1.size, agents_7d: a7.size,
    matching_queries_24h: m24, matching_queries_7d: m7, competing_promotions: m?.promotions ?? 0, avg_competing_bid_atomic: Math.round(m?.avg_bid ?? 0),
    sample_queries: [...samples.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]),
    note: "Agents going for it = distinct agents whose queries in the last 24 h match this category or these keywords (real query log, testnet)." };
}

// ---------- starter credit ----------
export async function grantStarterCredit(adv: string) {
  const amount = starterCreditAtomic(); if (!amount) return null;
  const ins = (await q("INSERT INTO starter_credits(advertiser_id, amount_atomic) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING created_at", [adv, amount]))[0];
  if (!ins) return null;
  const c = await credit(adv, amount, "admin_credit", { note: "Testnet starter credit (preview): " + usdc(amount) + " test USDC, no funds moved" });
  await audit("system:starter-credit", "advertiser_starter_credit", { advertiser_id: adv, amount_atomic: amount });
  return { amount_atomic: amount, balance_atomic: c.balance_atomic, label: "Testnet starter credit" };
}
const starterStatus = async (adv: string) => {
  const r = (await q("SELECT amount_atomic::bigint a, created_at FROM starter_credits WHERE advertiser_id=$1", [adv]))[0];
  return { enabled: starterCreditAtomic() > 0, amount_atomic: starterCreditAtomic(), granted: !!r, granted_atomic: r ? Number(r.a) : 0, granted_at: r?.created_at ?? null };
};

// ---------- test agents ----------
const roleOf = (s: Session): "publisher" | "advertiser" => s.roles.includes("advertiser") && !s.roles.includes("agent_owner") ? "advertiser" : s.roles.includes("agent_owner") ? "publisher" : "advertiser";
async function ownAgent(s: Session, id: string) {
  if (!/^ta_[0-9a-f]{12}$/.test(id)) throw err(404, "test agent not found", "not_found");
  const a = (await q("SELECT * FROM test_agents WHERE agent_id=$1 AND principal=$2", [id, s.address]))[0];
  if (!a) throw err(404, "test agent not found", "not_found");
  return a;
}
const latestListing = async (lid: string) => (await q("SELECT listing_id, name, description, category, provider_id FROM listings l WHERE listing_id=$1 AND NOT EXISTS (SELECT 1 FROM listings n WHERE n.supersedes=l.listing_id)", [lid]))[0] ?? null;
export function suggestionsFor(listing: any | null): string[] {
  if (!listing) return ["Which tool can scrape web pages into clean markdown for my AI agent?", "What's a good vector database MCP server for RAG?", "Which x402 payment APIs can my agent call on Base?",
    "Plan a weekend city break in Lisbon", "Where can I learn Spanish online?"];
  const kws = [...topicWords(listing.name + " " + listing.description)].slice(0, 4);
  const cat = (categoryLabel(listing.category) ?? "").toLowerCase();
  const desc = String(listing.description).replace(/\(.*?\)/g, "").split(/[.:;]/)[0].trim().toLowerCase().split(/\s+/).slice(0, 8).join(" ");
  return [desc ? "I need something to " + desc.replace(/^(a|an|the)\s+/, "") : null, kws.length >= 2 ? "What's the best " + kws.slice(0, 2).join(" ") + " option?" : null,
    "Recommend " + (cat || "options") + " for " + (kws[0] ?? listing.name.toLowerCase()), "Tell me about " + listing.name].filter(Boolean) as string[];
}
const agentView = (a: any, extra: any = {}) => ({ agent_id: a.agent_id, name: a.name, role: a.role, listing_id: a.listing_id, created_at: a.created_at, last_used_at: a.last_used_at, messages: a.messages,
  x_agent_id: "test-agent:" + a.agent_id, model: DEFAULT_FREE_MODEL, console_url: "test-agent.html?agent=" + a.agent_id, ...extra });

type Rec = { status: number; body: any; paid: boolean; amount_atomic: number; tx: string | null; error: string | null };
let recommender: ((base: string, query: string, headers: Record<string, string>) => Promise<Rec>) | null = null;
export const _setRecommender = (f: typeof recommender) => { recommender = f; };
async function callBotiny(base: string, query: string, headers: Record<string, string>): Promise<Rec> {
  if (recommender) return recommender(base, query, headers);
  const params = { query: query.slice(0, 300), k: 8 }, body = JSON.stringify(params), url = base + "/v1/recommend";
  if (MODE === "mock") {   // tests / local dev: same 402 -> pay flow with the mock scheme
    const r1 = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });
    if (r1.status !== 402) { const b = await r1.json().catch(() => ({})); return { status: r1.status, body: b, paid: false, amount_atomic: 0, tx: null, error: b.error ?? null }; }
    const ch: any = await r1.json(); const acc = ch.accepts?.[0]; const tos = ch.tos ?? acc?.extra?.tos;
    const r2 = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers, "X-PAYMENT": "mock:ta" + randomBytes(8).toString("hex") + ":0x" + "7e57".repeat(10), "X-TOS-ACCEPT": String(tos?.sha256 ?? "") }, body });
    const b = await r2.json().catch(() => ({}));
    return { status: r2.status, body: b, paid: r2.status === 200, amount_atomic: r2.status === 200 ? Number(acc?.maxAmountRequired ?? 0) : 0, tx: b.payment?.settle_tx ?? null, error: r2.status === 200 ? null : b.error ?? "HTTP " + r2.status };
  }
  const acct = await demoPayer(); if (!acct) throw err(503, "the Botiny test wallet is not configured on this server", "test_wallet_missing");
  const r = await paidFetch(url, "/v1/recommend", params, body, { account: acct, networks: ["base-sepolia"], maxAmount: 10_000n, headers });
  const b: any = await r.res.json().catch(() => ({}));
  const xpr = r.res.headers.get("x-payment-response"); let pr: any = null; try { pr = xpr ? JSON.parse(Buffer.from(xpr, "base64").toString("utf8")) : null; } catch { }
  return { status: r.res.status, body: b, paid: r.res.status === 200 && (!!pr?.success || !!b.payment), amount_atomic: r.paid ? Number((r as any).accept.maxAmountRequired) : 0,
    tx: pr?.transaction ?? b.payment?.settle_tx ?? null, error: r.res.status === 200 ? null : (b.message ?? b.error ?? "HTTP " + r.res.status) };
}

async function paidCaps(principal: string) {
  const L = LIMITS();
  const mine = Number((await q("SELECT count(*)::int n FROM requests r JOIN test_agents t ON r.agent_id = 'test-agent:' || t.agent_id WHERE t.principal=$1 AND r.received_at > now() - interval '24 hours'", [principal]))[0].n);
  if (mine >= L.per_owner_paid_day) return "daily limit of " + L.per_owner_paid_day + " paid test queries for your account reached (resets over 24 h)";
  const all = Number((await q("SELECT count(*)::int n FROM requests WHERE agent_id LIKE 'test-agent:%' AND received_at > now() - interval '24 hours'"))[0].n);
  if (all >= L.global_paid_day) return "the preview's daily budget for test-agent queries is used up; try again tomorrow";
  return null;
}

const SYSTEM = (name: string) => "You are \"" + name + "\", a test assistant agent running inside the Botiny portal on testnet. Answer the user's question helpfully and concisely (under 170 words). "
  + "If Botiny recommendations are provided, finish with a short 'Recommended' list using ONLY those items: name and one short line on why it fits. Put \"(Sponsored)\" after sponsored items. Never invent items, prices or links. If none are provided, just answer.";

export async function chatTurn(a: any, s: Session, base: string, msgIn: string, history: any[], modelIn: unknown) {
  const msg = String(msgIn ?? "").trim().slice(0, 600); if (!msg) throw err(400, "type a message", "validation");
  const model = typeof modelIn === "string" && [...FALLBACK_CHAIN].includes(modelIn) ? modelIn : DEFAULT_FREE_MODEL;
  const { settings } = await currentSettings();
  const category = classOf(msg);
  const query = composeSearchQuery(category === "other" ? null : category, msg, keywordQuery(msg, ""));
  let rec: Rec | null = null, limited: string | null = null, skipped: string | null = null;
  if (isSmallTalk(msg)) skipped = "small talk: no paid query for greetings or very short messages";
  else if ((limited = await paidCaps(s.address))) { /* answer without a paid query */ }
  else {
    const principal = a.role === "publisher" ? s.address : TEST_AGENT_PUBLISHER;
    try { rec = await callBotiny(base, query, { ...internalAttribution(principal), "X-Agent-Id": "test-agent:" + a.agent_id, "X-Agent-Channel": "test-console", "user-agent": "botiny-test-agent/1 (" + a.role + ")" }); }
    catch (e: any) { rec = { status: 0, body: {}, paid: false, amount_atomic: 0, tx: null, error: String(e?.message ?? e).slice(0, 200) }; }
  }
  const resp = rec?.status === 200 ? rec.body : null;
  const raw: any[] = resp?.response?.results ?? [];
  const links = new Map<string, any>((resp?.click_links ?? []).map((l: any) => [l.listing_id, l]));
  const ids = raw.map(r => r.listing_id);
  const meta = new Map((ids.length ? await q("SELECT l.listing_id, l.category, l.provider_id, a.name AS advertiser_name, c.commission_atomic FROM listings l LEFT JOIN advertisers a ON a.advertiser_id=l.provider_id LEFT JOIN listing_sale_commission c ON c.listing_id=l.listing_id WHERE l.listing_id = ANY($1)", [ids]) : []).map((r: any) => [r.listing_id, r]));
  const rel = relevant(query, raw.map(r => ({ ...r, name: String(r.name ?? ""), description: String(r.description ?? ""), sponsored: !!r.sponsored, score_ppm: Number(r.score_ppm ?? 0) })));
  const shownIds = new Set(rel.shown.map((r: any) => r.listing_id));
  const qw = topicWords(query); const fundedTotal = [...(await marketByCategory()).values()].reduce((x: number, m: any) => x + m.promotions, 0);
  const sponsoredReturned = raw.filter(r => r.sponsored).length;
  const results = raw.map((r: any) => {
    const m: any = meta.get(r.listing_id) ?? {}, l = links.get(r.listing_id) ?? {}, sponsored = !!r.sponsored, score = Number(r.score_ppm ?? 0);
    const text = String(r.name ?? "") + " " + String(r.description ?? ""), shared = [...topicWords(text)].filter(w => qw.has(w));
    const floor = sponsored ? RELEVANCE.sponsored_min_ppm : RELEVANCE.organic_min_ppm, scoreOk = score >= floor, topicOk = topicOverlap(query, text), shown = shownIds.has(r.listing_id);
    const bid = Number(r.bid_atomic ?? 0), viewCost = sponsored ? settings.fixed_cpi_atomic + bid : 0;
    const why = shown
      ? (sponsored ? "Won the sponsored slot: relevance " + (score / 1e4).toFixed(1) + "% (sponsored floor " + (settings.sponsored_floor_ppm / 1e4).toFixed(0) + "%), relevance band " + (r.relevance_band ?? "-") + ", bid " + bid + " atomic; ranked first among " + sponsoredReturned + " funded candidate(s) in this result set. Topic match: " + (shared.join(", ") || "-") + "."
        : "Organic result #" + r.rank + ": relevance " + (score / 1e4).toFixed(1) + "% (floor " + (RELEVANCE.organic_min_ppm / 1e4).toFixed(0) + "%). Topic match: " + (shared.join(", ") || "-") + ". Organic results are never paid for.")
      : "Not shown: " + [!scoreOk ? "relevance " + (score / 1e4).toFixed(1) + "% is under the " + (floor / 1e4).toFixed(0) + "% floor" : null, !topicOk ? "no real topic overlap with the question" : null,
        scoreOk && topicOk ? "slot limit (at most " + RELEVANCE.max_ads + " ad and " + RELEVANCE.max_organic + " organic results per answer)" : null].filter(Boolean).join("; ") + ".";
    const show = Number(l.show_incentive_atomic ?? 0), click = Number(l.click_incentive_atomic ?? 0), sale = sponsored ? Number(m.commission_atomic ?? DEFAULT_SALE_COMMISSION_ATOMIC()) : 0;
    return { rank: r.rank, listing_id: r.listing_id, name: r.name, description: r.description, category: m.category ?? null, sponsored, shown, advertiser: sponsored ? (m.advertiser_name ?? r.advertiser ?? m.provider_id) : null,
      advertiser_id: sponsored ? (r.advertiser ?? m.provider_id) : null, score_ppm: score, relevance_pct: Math.round(score / 100) / 100, relevance_band: r.relevance_band ?? null, bid_atomic: bid,
      matched_words: shared, why, click_url: l.short_url ?? l.track_url ?? r.address ?? null, disclosure: l.disclosure ?? null,
      advertiser_pays: { per_view_atomic: viewCost, view_detail: sponsored ? "base " + settings.fixed_cpi_atomic + " + bid " + bid + " (to Botiny, charged now)" : "organic: no charge",
        per_view_reward_atomic: show, per_click_atomic: click, per_sale_atomic: sale, sale_is_simulated: true },
      publisher_earns: { per_view_atomic: show, per_click_atomic: click, per_sale_atomic: sale } };
  });
  const shownRes = results.filter(r => r.shown);
  // Gemini answers with the shown results (fallback chain on busy models)
  const recoText = shownRes.length ? shownRes.map((r, i) => (i + 1) + ". " + (r.sponsored ? "[Sponsored] " : "") + r.name + " - " + String(r.description).slice(0, 200)).join("\n") : "(none)";
  const contents: any[] = (Array.isArray(history) ? history.slice(-8) : []).filter((x: any) => x && typeof x.text === "string" && (x.role === "user" || x.role === "model")).map((x: any) => ({ role: x.role, parts: [{ text: String(x.text).slice(0, 1500) }] }));
  contents.push({ role: "user", parts: [{ text: "User question:\n" + msg + "\n\nBotiny recommendations for this question:\n" + recoText }] });
  let reply = "", used: string | null = null, fell = false, modelError: string | null = null;
  try { const g = await geminiGenerate(model, contents, SYSTEM(a.name), 700); reply = textOf(g.json?.candidates?.[0]?.content); used = g.model; fell = g.fell_back; }
  catch (e: any) { modelError = e?.upstream === 429 ? "the free model quota is busy right now" : "the free models did not answer (busy)"; }
  if (!reply) reply = (modelError ? "(" + modelError + "; showing the Botiny results directly)\n\n" : "") + (shownRes.length ? "Recommended:\n" + shownRes.map(r => "- " + r.name + (r.sponsored ? " (Sponsored)" : "")).join("\n") : "I don't have a recommendation for that.");
  await q("UPDATE test_agents SET messages=messages+1, last_used_at=now() WHERE agent_id=$1", [a.agent_id]);
  const price = settings.query_price_atomic, request_id = resp?.request_id ?? null;
  const ad = shownRes.find(r => r.sponsored);
  return { reply, model: { requested: model, used, fell_back: fell, error: modelError },
    trace: { request_id, query, query_class: category, query_class_label: categoryLabel(category) ?? category, intent: "keywords from the message plus its category as a ranking hint (no extra model call)",
      skipped, limited, error: rec && rec.status !== 200 ? rec.error : null,
      payment: { paid: !!rec?.paid, amount_atomic: rec?.paid ? rec.amount_atomic || price : 0, amount_usdc: rec?.paid ? usdc(rec.amount_atomic || price) : "0", network: "base-sepolia (testnet)",
        paid_by: "Botiny test wallet on behalf of " + (a.role === "publisher" ? "your agent" : "the promotion test agent"), tx: rec?.tx ?? null, tx_url: rec?.tx ? EXPLORER + "/tx/" + rec.tx : null, mode: MODE },
      selection: { ranker: resp?.response?.ranker_version ?? null, candidates_returned: raw.length, shown: shownRes.length, filtered: raw.length - shownRes.length, sponsored_candidates: sponsoredReturned,
        funded_promotions_in_market: fundedTotal, relevance_threshold_ppm: settings.relevance_threshold_ppm, sponsored_floor_ppm: settings.sponsored_floor_ppm, bid_weight_ppm_per_atomic: settings.bid_weight_ppm_per_atomic,
        rule: "Sponsored: relevance must clear the sponsored floor, then the slot goes by relevance band, then bid. At most " + RELEVANCE.max_ads + " ad and " + RELEVANCE.max_organic + " organic results are shown, and only with real topic overlap." },
      results,
      economics: { asset: "test USDC (6 decimals), Base Sepolia", query_fee_atomic: rec?.paid ? rec.amount_atomic || price : 0,
        advertiser_view_charge_atomic: shownRes.reduce((x, r) => x + r.advertiser_pays.per_view_atomic, 0),
        your_potential_earn_atomic: { views: shownRes.reduce((x, r) => x + r.publisher_earns.per_view_atomic, 0), click_on_ad: ad?.publisher_earns.per_click_atomic ?? 0, sale_on_ad: ad?.publisher_earns.per_sale_atomic ?? 0 },
        share: "Advertisers pay Botiny the view fee (base + bid) per sponsored impression. Their per-view and per-click rewards and the per-sale commission go 100% to the agent that showed the ad (you). Sales are simulated on testnet: recorded, no money moves." } } };
}

export async function requestStatus(a: any, rid: string) {
  if (!/^req_[0-9a-f-]{36}$/.test(rid)) throw err(400, "bad request id", "validation");
  const r = (await q("SELECT request_id, payment_status, settle_tx, payment_amount_atomic::bigint amt FROM requests WHERE request_id=$1 AND agent_id=$2", [rid, "test-agent:" + a.agent_id]))[0];
  if (!r) throw err(404, "not one of this test agent's queries", "not_found");
  const imps = await q("SELECT i.listing_id, i.rank, i.sponsored, i.charge_micro_usdc::bigint charge FROM impressions i WHERE i.request_id=$1 ORDER BY rank", [rid]);
  const clicks = await q("SELECT listing_id, count(*)::int n, count(*) FILTER (WHERE paid)::int paid FROM clicks WHERE set_id=$1 GROUP BY 1", [rid]);
  const earned = await q("SELECT h.listing_id, COALESCE(sum(l.delta_atomic) FILTER (WHERE l.kind IN ('accrue_held','review_hold','clawback')),0)::bigint e FROM harvest_tokens h JOIN incentive_ledger l ON l.token=h.token WHERE h.request_id=$1 GROUP BY 1", [rid]);
  const sales = await q("SELECT listing_id, commission_atomic::bigint c, created_at FROM sim_sales WHERE request_id=$1", [rid]);
  const C = new Map(clicks.map((x: any) => [x.listing_id, x])), E = new Map(earned.map((x: any) => [x.listing_id, Number(x.e)])), S = new Map(sales.map((x: any) => [x.listing_id, x]));
  const per = imps.map((i: any) => ({ listing_id: i.listing_id, rank: i.rank, sponsored: i.sponsored, view_charge_atomic: Number(i.charge), clicks: C.get(i.listing_id)?.n ?? 0, paid_clicks: C.get(i.listing_id)?.paid ?? 0,
    earned_atomic: E.get(i.listing_id) ?? 0, sale: S.get(i.listing_id) ? { commission_atomic: Number(S.get(i.listing_id).c), simulated: true, at: S.get(i.listing_id).created_at } : null }));
  return { request_id: rid, payment_status: r.payment_status, tx: r.settle_tx, fee_atomic: Number(r.amt), listings: per,
    totals: { impressions: per.length, sponsored: per.filter(p => p.sponsored).length, view_charges_atomic: per.reduce((x, p) => x + p.view_charge_atomic, 0), clicks: per.reduce((x, p) => x + p.clicks, 0),
      earned_atomic: per.reduce((x, p) => x + p.earned_atomic, 0), simulated_sales: per.filter(p => p.sale).length, sale_commission_atomic: per.reduce((x, p) => x + (p.sale?.commission_atomic ?? 0), 0) } };
}

export async function simulateSale(a: any, rid: string, lid: string) {
  if (!/^req_[0-9a-f-]{36}$/.test(rid) || !/^[A-Za-z0-9_:-]{3,80}$/.test(lid)) throw err(400, "request_id and listing_id required", "validation");
  const r = (await q("SELECT publisher_principal, agent_id FROM requests WHERE request_id=$1 AND agent_id=$2", [rid, "test-agent:" + a.agent_id]))[0];
  if (!r) throw err(404, "not one of this test agent's queries", "not_found");
  const i = (await q("SELECT i.provider_id, i.sponsored, c.commission_atomic FROM impressions i LEFT JOIN listing_sale_commission c ON c.listing_id=i.listing_id WHERE i.request_id=$1 AND i.listing_id=$2", [rid, lid]))[0];
  if (!i) throw err(404, "that listing was not in this answer", "not_found");
  if (!i.sponsored) throw err(409, "only sponsored results carry a sale commission", "not_sponsored");
  const commission = Number(i.commission_atomic ?? DEFAULT_SALE_COMMISSION_ATOMIC());
  const row = (await q("INSERT INTO sim_sales(sale_id,request_id,listing_id,provider_id,agent_id,publisher_principal,commission_atomic) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (request_id, listing_id) DO NOTHING RETURNING sale_id, created_at",
    ["sale_" + randomBytes(8).toString("hex"), rid, lid, i.provider_id, r.agent_id, r.publisher_principal, commission]))[0];
  return { recorded: !!row, already_recorded: !row, commission_atomic: commission, simulated: true, note: "Simulated sale (testnet): recorded for both dashboards, no balance moves." };
}

// ---------- publisher activity ----------
export async function publisherActivity(principal: string) {
  const W = "WITH r AS (SELECT request_id, agent_id, received_at, payment_amount_atomic, payment_status, caller_origin FROM requests WHERE publisher_principal=$1 AND received_at > now() - interval '30 days') ";
  const base = await q(W + `SELECT COALESCE(agent_id,'(no X-Agent-Id)') agent, count(*)::int queries_30d, count(*) FILTER (WHERE received_at > now() - interval '24 hours')::int queries_24h,
      COALESCE(sum(payment_amount_atomic) FILTER (WHERE payment_status='settled'),0)::bigint spend, COALESCE(sum(payment_amount_atomic) FILTER (WHERE payment_status <> 'settled'),0)::bigint pending,
      min(received_at) first_seen, max(received_at) last_seen FROM r GROUP BY 1`, [principal]);
  const by = async (sql: string) => new Map((await q(W + sql, [principal])).map((x: any) => [x.agent, x]));
  const [imp, clk, earn, origins] = await Promise.all([
    by("SELECT COALESCE(r.agent_id,'(no X-Agent-Id)') agent, count(*)::int imps, count(*) FILTER (WHERE i.sponsored)::int sponsored, COALESCE(sum(i.charge_micro_usdc),0)::bigint adv_view_charges FROM r JOIN impressions i USING (request_id) GROUP BY 1"),
    by("SELECT COALESCE(r.agent_id,'(no X-Agent-Id)') agent, count(*)::int clicks, count(*) FILTER (WHERE c.paid)::int paid_clicks FROM r JOIN clicks c ON c.set_id=r.request_id GROUP BY 1"),
    by("SELECT COALESCE(r.agent_id,'(no X-Agent-Id)') agent, COALESCE(sum(l.delta_atomic) FILTER (WHERE l.kind IN ('accrue_held','review_hold','clawback')),0)::bigint earned, COALESCE(sum(h.show_atomic),0)::bigint offered_views FROM r JOIN harvest_tokens h ON h.request_id=r.request_id LEFT JOIN incentive_ledger l ON l.token=h.token GROUP BY 1"),
    q(W + "SELECT COALESCE(agent_id,'(no X-Agent-Id)') agent, COALESCE(caller_origin->>'label','unknown (before origin tracking)') label, caller_origin->>'kind' kind, count(*)::int n, max(received_at) last FROM r GROUP BY 1,2,3 ORDER BY 4 DESC", [principal])]);
  const sales = new Map((await q("SELECT COALESCE(agent_id,'(no X-Agent-Id)') agent, count(*)::int n, sum(commission_atomic)::bigint c FROM sim_sales WHERE publisher_principal=$1 AND created_at > now() - interval '30 days' GROUP BY 1", [principal])).map((x: any) => [x.agent, x]));
  const tests = await q("SELECT * FROM test_agents WHERE principal=$1 ORDER BY created_at", [principal]);
  const T = new Map(tests.map((t: any) => ["test-agent:" + t.agent_id, t]));
  const now = Date.now();
  const agents = base.map((b: any) => {
    const t: any = T.get(b.agent), o = origins.filter((x: any) => x.agent === b.agent).slice(0, 3).map((x: any) => ({ label: x.label, kind: x.kind, queries: x.n }));
    const spend = Number(b.spend), earned = Number(earn.get(b.agent)?.earned ?? 0), saleC = Number(sales.get(b.agent)?.c ?? 0);
    const last = +new Date(b.last_seen);
    return { agent_id: b.agent, name: t ? t.name : b.agent, is_test_agent: !!t, test_agent_id: t?.agent_id ?? null, status: now - last < 15 * 60_000 ? "working" : now - last < 24 * 3_600_000 ? "idle" : "inactive",
      origin: o[0]?.label ?? "unknown", origins: o, first_seen: b.first_seen, last_seen: b.last_seen,
      spend: { queries_24h: b.queries_24h, queries_30d: b.queries_30d, query_fees_atomic: spend, pending_atomic: Number(b.pending) },
      earn: { impressions: imp.get(b.agent)?.imps ?? 0, sponsored_impressions: imp.get(b.agent)?.sponsored ?? 0, clicks: clk.get(b.agent)?.clicks ?? 0, paid_clicks: clk.get(b.agent)?.paid_clicks ?? 0,
        incentives_atomic: earned, simulated_sales: sales.get(b.agent)?.n ?? 0, sale_commission_atomic: saleC, total_atomic: earned + saleC },
      net_atomic: earned + saleC - spend, advertiser_view_charges_atomic: Number(imp.get(b.agent)?.adv_view_charges ?? 0) };
  });
  for (const t of tests) if (!agents.find(x => x.test_agent_id === t.agent_id)) agents.push({ agent_id: "test-agent:" + t.agent_id, name: t.name, is_test_agent: true, test_agent_id: t.agent_id, status: "not started", origin: "Preview Test Agent (Botiny Cloud)", origins: [],
    first_seen: null, last_seen: null, spend: { queries_24h: 0, queries_30d: 0, query_fees_atomic: 0, pending_atomic: 0 }, earn: { impressions: 0, sponsored_impressions: 0, clicks: 0, paid_clicks: 0, incentives_atomic: 0, simulated_sales: 0, sale_commission_atomic: 0, total_atomic: 0 }, net_atomic: 0, advertiser_view_charges_atomic: 0 } as any);
  const sum = (f: (a: any) => number) => agents.reduce((x, a) => x + f(a), 0);
  return { principal, window: "30 days", agents, test_agents: tests.map((t: any) => agentView(t)),
    totals: { agents: agents.length, working: agents.filter(a => a.status === "working").length, queries_30d: sum(a => a.spend.queries_30d), spend_atomic: sum(a => a.spend.query_fees_atomic), earn_atomic: sum(a => a.earn.total_atomic), net_atomic: sum(a => a.net_atomic) },
    notes: ["Agents are grouped by X-Agent-Id on calls made with your publisher API key (or by your test agents).", "Origin is a coarse label (network class, /16 prefix, client software). Raw IPs are never stored.",
      "Test-agent queries are paid by the Botiny test wallet on testnet; their earnings are shown here as your agent's.", "Sales are simulated on testnet: recorded only."] };
}

// ---------- advertiser reach ----------
export async function advertiserReach(adv: string) {
  const listings = await q("SELECT l.listing_id, l.name, l.description, l.category, c.commission_atomic FROM listings l LEFT JOIN listing_sale_commission c ON c.listing_id=l.listing_id WHERE l.provider_id=$1 AND NOT EXISTS (SELECT 1 FROM listings n WHERE n.supersedes=l.listing_id) ORDER BY l.seq DESC LIMIT 20", [adv]);
  const stats = new Map((await q(`SELECT i.listing_id, count(*)::int imps, count(*) FILTER (WHERE i.sponsored)::int sponsored, COALESCE(sum(i.charge_micro_usdc),0)::bigint spend,
      count(DISTINCT COALESCE(r.agent_id, r.publisher_principal, r.payer))::int agents_shown, count(*) FILTER (WHERE r.agent_id LIKE 'test-agent:%')::int via_test_agents, max(i.created_at) last_shown
    FROM impressions i JOIN requests r USING (request_id) WHERE i.provider_id=$1 AND i.created_at > now() - interval '7 days' GROUP BY 1`, [adv])).map((x: any) => [x.listing_id, x]));
  const clicks = new Map((await q("SELECT c.listing_id, count(*)::int n FROM clicks c JOIN listings l ON l.listing_id=c.listing_id WHERE l.provider_id=$1 AND c.at > now() - interval '7 days' GROUP BY 1", [adv])).map((x: any) => [x.listing_id, x.n]));
  const sales = new Map((await q("SELECT listing_id, count(*)::int n, sum(commission_atomic)::bigint c FROM sim_sales WHERE provider_id=$1 GROUP BY 1", [adv])).map((x: any) => [x.listing_id, x]));
  const bids = new Map((await q("SELECT DISTINCT ON (listing_id) listing_id, bid_atomic, paused FROM listing_bid_events WHERE listing_id = ANY($1) ORDER BY listing_id, seq DESC", [listings.map((l: any) => l.listing_id)])).map((x: any) => [x.listing_id, x]));
  const out = [];
  for (const l of listings) {
    const kws = [...topicWords(l.name + " " + l.description)].slice(0, 6).join(" ");
    const au = await audience(l.category, kws), s: any = stats.get(l.listing_id) ?? {}, b: any = bids.get(l.listing_id);
    out.push({ listing_id: l.listing_id, name: l.name, category: l.category, category_label: categoryLabel(l.category), keywords: kws, bid_atomic: b ? Number(b.bid_atomic) : 0, promoted: !!b && Number(b.bid_atomic) > 0 && !b.paused,
      agents_going_for_it: au.agents_going_for_it, agents_active_last_hour: au.agents_active_last_hour, matching_queries_24h: au.matching_queries_24h, competing_promotions: au.competing_promotions, sample_queries: au.sample_queries,
      last_7d: { impressions: s.imps ?? 0, sponsored_impressions: s.sponsored ?? 0, view_spend_atomic: Number(s.spend ?? 0), agents_shown: s.agents_shown ?? 0, via_test_agents: s.via_test_agents ?? 0, clicks: clicks.get(l.listing_id) ?? 0, last_shown: s.last_shown ?? null },
      sale_commission_atomic: l.commission_atomic != null ? Number(l.commission_atomic) : DEFAULT_SALE_COMMISSION_ATOMIC(), sale_commission_default: l.commission_atomic == null,
      simulated_sales: sales.get(l.listing_id)?.n ?? 0, simulated_sale_commission_atomic: Number(sales.get(l.listing_id)?.c ?? 0), suggestions: suggestionsFor(l) });
  }
  const bal = Number((await q("SELECT COALESCE(SUM(delta_atomic),0)::bigint b FROM balance_ledger WHERE advertiser_id=$1", [adv]))[0].b);
  return { advertiser_id: adv, balance_atomic: bal, starter_credit: await starterStatus(adv), promotions: out };
}

// ---------- router ----------
export function workbenchRouter(advAuth: express.RequestHandler) {
  const r = express.Router();
  const ip = (req: express.Request) => req.ip ?? "x";
  r.get("/v1/workbench/config", (_req, res) => res.json({ default_model: DEFAULT_FREE_MODEL, models: FALLBACK_CHAIN, payment_mode: MODE, network: "base-sepolia", starter_credit_atomic: starterCreditAtomic(),
    default_sale_commission_atomic: DEFAULT_SALE_COMMISSION_ATOMIC(), limits: LIMITS(), categories: CATEGORIES.map(c => ({ id: c.id, label: c.label })) }));
  r.get("/v1/market/trending", h(async (req, res) => { rateLimit("trend:" + ip(req), 120, 60_000); res.set("Cache-Control", "no-store").json(await trending()); }));
  r.get("/v1/market/audience", h(async (req, res) => { rateLimit("aud:" + ip(req), 240, 60_000);
    res.set("Cache-Control", "no-store").json(await audience(typeof req.query.category === "string" ? req.query.category : null, typeof req.query.keywords === "string" ? req.query.keywords : "")); }));
  r.get("/v1/publisher/activity", requireSession(), h(async (_req, res) => res.set("Cache-Control", "no-store").json(await publisherActivity((res.locals.session as Session).address))));
  r.get("/v1/advertisers/me/reach", advAuth, h(async (_req, res) => res.set("Cache-Control", "no-store").json(await advertiserReach(res.locals.adv))));
  r.post("/v1/advertisers/me/starter-credit", advAuth, h(async (_req, res) => {
    if (!starterCreditAtomic()) throw err(403, "starter credit is only offered on the testnet preview", "starter_credit_off");
    const g = await grantStarterCredit(res.locals.adv); if (!g) throw err(409, "the starter credit was already granted to this advertiser", "starter_credit_used");
    res.status(201).json(g);
  }));
  r.put("/v1/advertisers/me/listings/:lid/sale-commission", advAuth, h(async (req, res) => {
    const lid = String(req.params.lid), v = req.body?.commission_atomic;
    if (!Number.isSafeInteger(v) || v < 0 || v > 1_000_000) throw err(400, "commission_atomic must be an integer 0..1000000 (max 1 test USDC per sale)", "validation", { field: "commission_atomic" });
    const l = await latestListing(lid); if (!l) throw err(404, "listing not found", "not_found"); if (l.provider_id !== res.locals.adv) throw err(403, "not your listing", "forbidden");
    await q("INSERT INTO listing_sale_commission(listing_id,commission_atomic,set_by) VALUES ($1,$2,$3) ON CONFLICT (listing_id) DO UPDATE SET commission_atomic=EXCLUDED.commission_atomic, set_by=EXCLUDED.set_by, updated_at=now()", [lid, v, "advertiser:" + res.locals.adv]);
    res.json({ listing_id: lid, commission_atomic: v, simulated: true });
  }));
  r.get("/v1/test-agents", requireSession(), h(async (_req, res) => {
    const s: Session = res.locals.session;
    res.set("Cache-Control", "no-store").json({ role: roleOf(s), agents: (await q("SELECT * FROM test_agents WHERE principal=$1 ORDER BY created_at DESC", [s.address])).map((a: any) => agentView(a)) });
  }));
  r.post("/v1/test-agents", requireSession(), h(async (req, res) => {
    const s: Session = res.locals.session, role = roleOf(s);
    rateLimit("ta-create:" + s.address, 20, 3_600_000);
    let listing: any = null, adv: string | null = null;
    if (role === "advertiser") {
      adv = await advertiserOfWallet(s.address); if (!adv) throw err(403, "create your advertiser account first", "advertiser_account_missing");
      if (req.body?.listing_id) { listing = await latestListing(String(req.body.listing_id)); if (!listing || listing.provider_id !== adv) throw err(404, "promotion not found among your listings", "not_found"); }
    }
    const existing = (await q("SELECT * FROM test_agents WHERE principal=$1 AND role=$2 AND listing_id IS NOT DISTINCT FROM $3 ORDER BY created_at LIMIT 1", [s.address, role, listing?.listing_id ?? null]))[0];
    if (existing) return res.json({ created: false, agent: agentView(existing, { suggestions: suggestionsFor(listing) }) });
    const n = Number((await q("SELECT count(*)::int n FROM test_agents WHERE principal=$1", [s.address]))[0].n);
    if (n >= LIMITS().agents_per_owner) throw err(409, "you already have " + n + " test agents (the preview limit)", "limit");
    const name = typeof req.body?.name === "string" && req.body.name.trim() ? req.body.name.trim().slice(0, 40) : listing ? "Test agent · " + String(listing.name).slice(0, 26) : "My test agent";
    const id = "ta_" + randomBytes(6).toString("hex");
    const a = (await q("INSERT INTO test_agents(agent_id,principal,role,name,listing_id,advertiser_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *", [id, s.address, role, name, listing?.listing_id ?? null, adv]))[0];
    await audit("portal:" + s.address, "test_agent_create", { agent_id: id, role, listing_id: listing?.listing_id ?? null });
    res.status(201).json({ created: true, agent: agentView(a, { suggestions: suggestionsFor(listing) }) });
  }));
  r.get("/v1/test-agents/:id", requireSession(), h(async (req, res) => {
    const a = await ownAgent(res.locals.session, String(req.params.id)); const l = a.listing_id ? await latestListing(a.listing_id) : null;
    res.set("Cache-Control", "no-store").json({ agent: agentView(a, { suggestions: suggestionsFor(l), listing: l ? { listing_id: l.listing_id, name: l.name, category: l.category } : null }) });
  }));
  r.post("/v1/test-agents/:id/chat", requireSession(), h(async (req, res) => {
    const s: Session = res.locals.session, a = await ownAgent(s, String(req.params.id));
    rateLimit("ta-chat:" + s.address, 20, 60_000);
    const base = "http://127.0.0.1:" + (req.socket.localPort ?? (process.env.PORT ?? 8402));
    res.set("Cache-Control", "no-store").json(await chatTurn(a, s, base, req.body?.message, req.body?.history, req.body?.model));
  }));
  r.get("/v1/test-agents/:id/requests/:rid", requireSession(), h(async (req, res) => res.set("Cache-Control", "no-store").json(await requestStatus(await ownAgent(res.locals.session, String(req.params.id)), String(req.params.rid)))));
  r.post("/v1/test-agents/:id/sale", requireSession(), h(async (req, res) => {
    const a = await ownAgent(res.locals.session, String(req.params.id)); rateLimit("ta-sale:" + a.principal, 60, 3_600_000);
    res.json(await simulateSale(a, String(req.body?.request_id ?? ""), String(req.body?.listing_id ?? "")));
  }));
  return r;
}
