// Botiny demo chat app (/demo). A general-purpose, last-mile assistant owned by a dummy provider ("Botiny Demo Chat Co."):
// visitors chat with one of three free-tier Gemini API models. On every non-trivial message the server runs one fixed
// pipeline: model answer -> topic-aware search intent (category + keywords) -> a real x402 testnet query (Base Sepolia) paid
// from the provider wallet -> relevance-filtered ads and organic results. Keys stay server-side.
// Public link => every path is capped: per session, per IP (hashed, never stored raw), and a global daily budget.
import express from "express";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { pool } from "./db";
import { basicAuth } from "./auth";
import { clientIp } from "./bans";
import { paidFetch } from "./payclient";
import { readFileSync } from "node:fs";
import { DEMO_CATEGORIES, REAL_LISTINGS } from "./demo-real-catalog";
/** Per-reply payment line (paid amount + basescan tx) under the results: preview only. Production leaves it unset (off). */
export const SHOW_TX_META = /^(1|true|on|yes)$/i.test(process.env.DEMO_SHOW_TX_META ?? "");

/** Build commit: api/BUILD_COMMIT is written at deploy time and baked into the image; env wins if set. */
export const BUILD_COMMIT = (process.env.BUILD_COMMIT || (() => { try { return readFileSync(path.join(__dirname, "..", "BUILD_COMMIT"), "utf8"); } catch { return "dev"; } })()).trim().slice(0, 12) || "dev";

const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const RPC = process.env.DEMO_RPC_URL ?? "https://sepolia.base.org";
const LOCAL = process.env.DEMO_LOCAL_URL ?? `http://127.0.0.1:${process.env.PORT ?? 8402}`;
const MAX_PER_PAYMENT = 10_000n;   // 0.01 test USDC hard cap per query
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/models";

export const MODELS: Record<string, { label: string; note: string; system: boolean }> = {
  "gemini-3.1-flash-lite": { label: "Gemini 3.1 Flash-Lite", note: "fast, light", system: true },
  "gemini-3.5-flash-lite": { label: "Gemini 3.5 Flash-Lite", note: "newest Flash-Lite", system: true },
  "gemma-4-26b-a4b-it": { label: "Gemma 4 26B", note: "open model", system: false },
};
export const DEFAULT_SETTINGS = {
  paused: false,
  models: Object.fromEntries(Object.keys(MODELS).map(m => [m, true])) as Record<string, boolean>,
  daily_payment_cap_atomic: 200_000,   // 0.2 test USDC / day across all visitors
  daily_llm_call_cap: 800,             // Gemini calls / day across all visitors
  session_message_cap: 30,
  session_payment_cap: 10,
  ip_messages_per_hour: 40,
  ip_payments_per_day: 25,
  low_usdc_warn: 0.5,
};
type Settings = typeof DEFAULT_SETTINGS;

const q = async (sql: string, p: any[] = []) => (await pool.query(sql, p)).rows;
let cache: { s: Settings; salt: string; at: number } | null = null;
export async function demoSettings(): Promise<{ s: Settings; salt: string }> {
  if (cache && Date.now() - cache.at < 5_000) return cache;
  await q(`INSERT INTO demo_settings(id, settings) VALUES (1, $1) ON CONFLICT (id) DO NOTHING`, [DEFAULT_SETTINGS]);
  const r = (await q(`SELECT settings, salt FROM demo_settings WHERE id=1`))[0];
  const s = { ...DEFAULT_SETTINGS, ...r.settings, models: { ...DEFAULT_SETTINGS.models, ...(r.settings.models ?? {}) } };
  cache = { s, salt: process.env.DEMO_HASH_SALT || r.salt, at: Date.now() };
  return cache;
}
export async function saveDemoSettings(patch: any, by: string) {
  const { s } = await demoSettings();
  const next: any = { ...s };
  if (typeof patch.paused === "boolean") next.paused = patch.paused;
  if (patch.models && typeof patch.models === "object") for (const m of Object.keys(MODELS)) if (typeof patch.models[m] === "boolean") next.models = { ...next.models, [m]: patch.models[m] };
  const nums: [keyof Settings, number, number][] = [["daily_payment_cap_atomic", 0, 2_000_000], ["daily_llm_call_cap", 0, 5000], ["session_message_cap", 1, 200],
    ["session_payment_cap", 0, 100], ["ip_messages_per_hour", 1, 1000], ["ip_payments_per_day", 0, 500], ["low_usdc_warn", 0, 100]];
  for (const [k, lo, hi] of nums) if (patch[k] !== undefined) {
    const v = Number(patch[k]); if (!Number.isFinite(v) || v < lo || v > hi) throw Object.assign(new Error(`${k} must be ${lo}..${hi}`), { status: 400 });
    next[k] = k === "low_usdc_warn" ? v : Math.floor(v);
  }
  await q(`UPDATE demo_settings SET settings=$1, updated_at=now(), updated_by=$2 WHERE id=1`, [next, by]);
  await event({ kind: "admin", detail: { by, patch } });
  cache = null;
  return next;
}
const hash = (salt: string, v: string) => createHash("sha256").update(salt + ":" + v).digest("hex").slice(0, 32);
async function event(e: { kind: string; session_id?: string | null; ip_hash?: string | null; model?: string | null; request_id?: string | null; amount_atomic?: number | null; detail?: any }) {
  await q(`INSERT INTO demo_events(kind,session_id,ip_hash,model,request_id,amount_atomic,detail) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [e.kind, e.session_id ?? null, e.ip_hash ?? null, e.model ?? null, e.request_id ?? null, e.amount_atomic ?? null, e.detail ?? {}]).catch(err => console.error("demo event", err?.message));
}

// ---------- wallets ----------
let payerAcct: any = null;
async function payer() {
  if (payerAcct) return payerAcct;
  const raw = process.env.DEMO_PAYER_PRIVATE_KEY; if (!raw) return null;
  if (process.env.PAYER_PRIVATE_KEY && raw.replace(/^0x/, "") === process.env.PAYER_PRIVATE_KEY.replace(/^0x/, "")) throw new Error("demo payer must not be the sim payer");
  const { privateKeyToAccount } = await import("viem/accounts");
  payerAcct = privateKeyToAccount((raw.startsWith("0x") ? raw : "0x" + raw) as `0x${string}`);
  // The provider's own wallet pays the queries, so the click incentives (bound to the paying wallet) are earned by it too.
  if (providerAddr() && payerAcct.address.toLowerCase() !== providerAddr()) throw new Error("demo payer key must belong to DEMO_PROVIDER_ADDRESS");
  return payerAcct;
}
export const PROVIDER = { name: "Botiny Demo Chat Co.", agent_id: "demo-chat" };
const providerAddr = () => (process.env.DEMO_PROVIDER_ADDRESS ?? "").toLowerCase() || null;
const advertiserId = () => process.env.DEMO_ADVERTISER_ID ?? "adv:demo-showcase";
const simAddr = () => (process.env.DEMO_ADVERTISER_FUNDER_ADDRESS ?? "").toLowerCase() || null;
let balCache: { at: number; v: any } | null = null;
async function walletBalances() {
  if (balCache && Date.now() - balCache.at < 60_000) return balCache.v;
  const { createPublicClient, http, erc20Abi } = await import("viem");
  const { baseSepolia } = await import("viem/chains");
  const pc = createPublicClient({ chain: baseSepolia, transport: http(RPC, { timeout: 8000, retryCount: 1 }) });
  const one = async (role: string, address: string | null) => {
    if (!address) return { role, address: null };
    try {
      const [usdc, eth] = await Promise.all([pc.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [address as `0x${string}`] }), pc.getBalance({ address: address as `0x${string}` })]);
      return { role, address, usdc: Number(usdc) / 1e6, eth: Number(eth) / 1e18 };
    } catch (e: any) { return { role, address, error: String(e?.shortMessage ?? e?.message ?? e).slice(0, 120) }; }
  };
  const adv = (await q(`SELECT COALESCE(SUM(delta_atomic),0)::bigint b FROM balance_ledger WHERE advertiser_id=$1`, [advertiserId()]))[0];
  const legacy = (process.env.DEMO_LEGACY_PAYER_ADDRESS ?? "").toLowerCase() || null;
  const v = { provider: await one("app provider (pays queries, earns clicks)", providerAddr()), legacy_payer: await one("legacy payer (retired)", legacy),
    advertiser_funder: await one("advertiser funding wallet", simAddr()), advertiser_prepaid_usdc: Number(adv?.b ?? 0) / 1e6, advertiser_id: advertiserId() };
  balCache = { at: Date.now(), v };
  return v;
}

// ---------- caps ----------
const today = `date_trunc('day', now() AT TIME ZONE 'Europe/London') AT TIME ZONE 'Europe/London'`;
async function capCheck(kind: "message" | "payment", s: Settings, sess: any, ipH: string): Promise<string | null> {
  if (kind === "message") {
    if (sess.messages >= s.session_message_cap) return `This chat reached its ${s.session_message_cap}-message demo limit. Start a new chat to keep going.`;
    const ipm = Number((await q(`SELECT count(*) n FROM demo_events WHERE kind='message' AND ip_hash=$1 AND at > now() - interval '1 hour'`, [ipH]))[0].n);
    if (ipm >= s.ip_messages_per_hour) return "You've hit the hourly demo message limit for your network. Please try again in a little while.";
    const llm = Number((await q(`SELECT count(*) n FROM demo_events WHERE kind='llm_call' AND at >= ${today}`))[0].n);
    if (llm >= s.daily_llm_call_cap) return "The demo has reached today's model-call limit. It resets at midnight (London time).";
    return null;
  }
  if (sess.payments >= s.session_payment_cap) return `session payment limit (${s.session_payment_cap}) reached`;
  const ipp = Number((await q(`SELECT count(*) n FROM demo_events WHERE kind='botiny_call' AND ip_hash=$1 AND at >= ${today} AND (detail->>'paid')::boolean`, [ipH]))[0].n);
  if (ipp >= s.ip_payments_per_day) return "daily payment limit for this network reached";
  const spent = Number((await q(`SELECT COALESCE(SUM(amount_atomic),0) n FROM demo_events WHERE kind='botiny_call' AND at >= ${today} AND (detail->>'paid')::boolean`))[0].n);
  if (spent + Number(MAX_PER_PAYMENT) > s.daily_payment_cap_atomic && spent + 1000 > s.daily_payment_cap_atomic) return "the demo's daily testnet payment budget is used up";
  return null;
}

// ---------- Botiny call (real paid x402 query) ----------
async function botinyRecommend(query: string, sessionId: string) {
  const acct = await payer(); if (!acct) throw new Error("demo payer not configured");
  const params = { query: String(query).slice(0, 300), k: 8 };
  const r = await paidFetch(`${LOCAL}/v1/recommend`, "/v1/recommend", params, JSON.stringify(params), { account: acct, networks: ["base-sepolia"], maxAmount: MAX_PER_PAYMENT,
    headers: { ...(process.env.DEMO_PUBLISHER_KEY ? { "X-Botiny-Key": process.env.DEMO_PUBLISHER_KEY } : {}), "X-Agent-Id": PROVIDER.agent_id, "X-Agent-Channel": "chat", "user-agent": "botiny-demo-chat/1 (session " + sessionId.slice(0, 8) + ")" } });
  const body: any = await r.res.json().catch(() => ({}));
  const xpr = r.res.headers.get("x-payment-response");
  const pr = xpr ? JSON.parse(Buffer.from(xpr, "base64").toString("utf8")) : null;
  const links = new Map<string, any>((body.click_links ?? []).map((l: any) => [l.listing_id, l]));
  const results = (body.response?.results ?? []).map((x: any) => {
    const l = links.get(x.listing_id) ?? {};
    return { rank: x.rank, name: x.name, description: x.description, kind: x.kind, sponsored: !!x.sponsored, score_ppm: Number(x.score_ppm ?? 0), url: l.short_url ?? l.track_url ?? x.address,
      show_incentive_atomic: l.show_incentive_atomic ?? 0, click_incentive_atomic: l.click_incentive_atomic ?? 0, disclosure: l.disclosure ?? null };
  });
  return { status: r.res.status, paid: !!pr?.success, amount_atomic: r.paid ? Number(r.accept.maxAmountRequired) : 0, tx: pr?.transaction ?? body.payment?.settle_tx ?? null,
    request_id: body.request_id ?? null, results, error: body.error ?? null };
}

// ---------- relevance ----------
// The ranker is a hashed bag-of-words with 256 dims, so unrelated text can collide into a non-zero score. Before showing a
// result the demo also needs real word overlap on topic words. Better no ad than an irrelevant one.
export const RELEVANCE = { organic_min_ppm: 200_000, sponsored_min_ppm: 250_000, max_organic: 3, max_ads: 1 };
// category ids that are also ordinary topic words in a query ("gaming laptop", "sports bar", "family hotel"): kept as topic words
const GENERIC_EXEMPT = new Set(["software", "automotive", "property", "local", "business", "family", "sports", "gaming", "other"]);
const GENERIC = new Set(("best good great cheap cheaper cheapest affordable free top new find finding help helps helpful need needs want wants looking " +
  "use using used way ways get getting make making thing things idea ideas option options tips guide guides app apps service services tool tools " +
  "online plan plans day days week weeks one two three simple easy quick beginner beginners start starting work works like also more much many " +
  "recommend recommendation recommendations suggest suggestions some any all other per").split(" ")
  .concat((DEMO_CATEGORIES as string[]).filter(c => !GENERIC_EXEMPT.has(c))));
const stem = (w: string) => w.length > 4 ? w.replace(/(ies)$/, "y").replace(/(ing|es|s)$/, "") : w;
export const topicWords = (t: string) => new Set((t.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(w => w.length > 2 && !STOP.has(w) && !GENERIC.has(w)).map(stem));
/** A short generic word like "trip" is not enough on its own (it is how a ski-forecast listing slipped into a Lisbon holiday query).
 *  Require either two shared topic words, or one distinctive word of 5+ letters. */
export function topicOverlap(query: string, text: string) {
  const shared = [...topicWords(text)].filter(w => topicWords(query).has(w));
  return shared.some(w => w.length >= 5) || shared.length >= 2;
}
/** Keep results that clear the score floor AND have a real topic overlap with the query; at most 1 ad and 3 organic. */
export function relevant<T extends { name: string; description: string; sponsored: boolean; score_ppm: number }>(query: string, results: T[]) {
  const ok = (r: T) => r.score_ppm >= (r.sponsored ? RELEVANCE.sponsored_min_ppm : RELEVANCE.organic_min_ppm) && topicOverlap(query, r.name + " " + r.description);
  const ads = results.filter(r => r.sponsored && ok(r)).slice(0, RELEVANCE.max_ads), org = results.filter(r => !r.sponsored && ok(r)).slice(0, RELEVANCE.max_organic);
  return { shown: [...ads, ...org], hidden: results.length - ads.length - org.length };
}

// ---------- Gemini ----------
const SYSTEM = `You are the assistant inside "Botiny Demo Chat", a general-purpose everyday assistant made by ${PROVIDER.name}. Help with whatever the user is talking about (travel, days out, food, fitness, money, shopping, learning, home, health information, cars, property, jobs, pets, hobbies and anything else). Be friendly, concise and useful, and answer the user's message directly. For health, money or legal topics give general information and suggest a professional where it matters.
After your answer the app automatically shows matching businesses, products, places and services from Botiny (some are paid placements marked "Ad"). Don't mention that step, don't promise specific results and don't paste URLs.
This is a testnet demo: no real money moves.`;
const INTENT_PROMPT = `You turn a chat turn into a search for Botiny, a marketplace of businesses, products, places, services and apps from every industry.
Read the USER's message first (it decides the topic), then the assistant's answer for detail. Reply with ONLY one JSON object:
{"category": "<one of: ${DEMO_CATEGORIES.join(", ")}>", "query": "<4 to 10 plain keywords>"}
query: the specific things the user wants, in everyday words the user would search with: the place, product, subject or task, Stay close to the USER's own wording and add at most one short synonym (for example "Lisbon holiday hotels"). Do not invent places, trails or attractions the user did not name. No filler words, no brand names unless the user named one. Use "software" only for coding, AI agents, apps and developer tools, "tech" for gadgets and electronics, and "other" if nothing fits. No prose, no code fences.`;
async function gemini(model: string, contents: any[], system: string | null, maxTokens = 1024) {
  const key = process.env.GEMINI_API_KEY; if (!key) throw new Error("GEMINI_API_KEY not set");
  const body: any = { contents, generationConfig: { temperature: 0.6, maxOutputTokens: maxTokens } };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(`${GEMINI}/${model}:generateContent`, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(body), signal: AbortSignal.timeout(45_000) });
    const j: any = await r.json().catch(() => ({}));
    if (r.ok) return j;
    if ((r.status === 503 || r.status === 429) && attempt < 2) { await new Promise(ok => setTimeout(ok, 2500 * (attempt + 1))); continue; }
    throw Object.assign(new Error(`model ${r.status}: ${String(j?.error?.message ?? "").slice(0, 160)}`), { upstream: r.status });
  }
}
const textOf = (c: any) => (c?.parts ?? []).filter((p: any) => p.text && !p.thought).map((p: any) => p.text).join("").trim();

// ---------- pipeline helpers ----------
const GREETING = /^(hi|hello|hey|yo|hola|howdy|thanks|thank you|thx|ok|okay|cool|nice|great|bye|goodbye|good (morning|evening|afternoon)|how are you|what'?s up|sup)\b[\s!.?,]*$/i;
/** Trivial messages (greetings, thanks, under 3 words) skip the paid Botiny query so caps are not burned. */
export const isSmallTalk = (m: string) => GREETING.test(m.trim()) || m.trim().split(/\s+/).filter(Boolean).length < 3;
const STOP = new Set("a an and are as at be but by can do does for from get give has have how i if in into is it its just like make me my need of on or our please should so some tell that the their them then there these they this to up us use using want was we what when where which who why will with would you your about answer also any been being could each than too very more most other such only own same few both here".split(" "));
/** Fallback intent: the most frequent meaningful words of the user's message (weighted double) and the answer. */
export function keywordQuery(msg: string, answer: string) {
  const score = new Map<string, number>();
  const add = (t: string, w: number) => { for (const x of t.toLowerCase().replace(/[^a-z0-9+#.\- ]+/g, " ").split(/\s+/)) { const w2 = x.replace(/^[.\-]+|[.\-]+$/g, ""); if (w2.length > 2 && !STOP.has(w2)) score.set(w2, (score.get(w2) ?? 0) + w); } };
  add(msg, 3); add(answer.slice(0, 1200), 1);
  return [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(e => e[0]).join(" ") || msg.slice(0, 80);
}
/** Category guess from the demo catalogue's tag words (used by the keyword fallback and to sanity-check the model). */
export function guessCategory(text: string): string | null {
  const w = topicWords(text); let best: [string, number] | null = null;
  const byCat = new Map<string, number>();
  for (const l of REAL_LISTINGS) byCat.set(l.category, (byCat.get(l.category) ?? 0) + l.tags.filter(t => w.has(stem(t))).length);
  for (const [c, n] of byCat) if (n && (!best || n > best[1])) best = [c, n];
  return best?.[0] ?? null;
}
/** Topic-aware search intent from a second small call on the same model ({category, query}); keyword extraction when that
 *  fails or is unusable. The Botiny query is "<category> <keywords>" so the category acts as a hint for the ranker. */
async function deriveQuery(model: string, msg: string, answer: string, sys: boolean, callAllowed: boolean, onCall: () => Promise<void>): Promise<{ query: string; category: string | null; source: "model" | "keywords" }> {
  if (callAllowed) {
    try {
      await onCall();
      const input = `User message:\n${msg.slice(0, 600)}\n\nAssistant answer:\n${answer.slice(0, 1500)}`;
      const contents = [{ role: "user", parts: [{ text: sys ? input : `${INTENT_PROMPT}\n\n${input}` }] }];
      const j = await gemini(model, contents, sys ? INTENT_PROMPT : null, 900);
      const t = textOf(j?.candidates?.[0]?.content);
      // Gemma may think out loud before the JSON, so take the last real {"query": "..."} in the text.
      const real = (re: RegExp) => [...t.matchAll(re)].map((x) => x[1].trim()).filter((x) => x && !/^\.+$/.test(x) && !x.includes("<"));
      const found = real(/"query"\s*:\s*"([^"\n]{3,200})"/g), cats = real(/"category"\s*:\s*"([a-z]{3,20})"/g);
      const qy = (found.length ? found[found.length - 1] : "").replace(/\s+/g, " ").trim().slice(0, 140);
      const cat = cats.length && (DEMO_CATEGORIES as string[]).includes(cats[cats.length - 1]) ? cats[cats.length - 1] : guessCategory(msg + " " + qy);
      if (qy.split(" ").length >= 2) return { query: composeSearchQuery(cat, msg, qy), category: cat, source: "model" };
    } catch { /* fall through to keywords */ }
  }
  const kw = keywordQuery(msg, answer), cat = guessCategory(msg);
  return { query: composeSearchQuery(cat, msg, kw), category: cat, source: "keywords" };
}
/** Put the category and the user's own words first, then any extra model keywords, capped. Extra synonyms in a long model
 *  query were diluting the hashed ranker so a travel listing that matched the user's words missed the result set. */
export function composeSearchQuery(category: string | null, msg: string, keywords: string, cap = 8): string {
  const out: string[] = [], seen = new Set<string>();
  const add = (w: string) => {
    const t = w.toLowerCase().replace(/[^a-z0-9]+/g, "");
    if (t.length < 3 || STOP.has(t) || seen.has(t)) return;
    seen.add(t); out.push(t);
  };
  if (category) add(category);
  for (const w of msg.toLowerCase().match(/[a-z0-9]+/g) ?? []) add(w);
  for (const w of keywords.toLowerCase().match(/[a-z0-9]+/g) ?? []) add(w);
  return out.slice(0, cap).join(" ") || keywords.trim().slice(0, 80) || msg.slice(0, 80);
}


// ---------- router ----------
export function demoRouter() {
  const r = express.Router();
  const pub = path.join(__dirname, "..", "public", "demo");
  // HTML is never cached and its asset URLs carry ?v=<build commit>, so a new deploy shows up on the next page load.
  const html = (file: string) => (_q: express.Request, res: express.Response) => {
    const body = readFileSync(path.join(pub, file), "utf8").replace(/(assets\/[A-Za-z0-9_.-]+\.(?:js|css))"/g, `$1?v=${BUILD_COMMIT}"`).replace(/__BUILD_COMMIT__/g, BUILD_COMMIT);
    res.set("Cache-Control", "no-cache, must-revalidate").type("html").send(body);
  };
  r.get("/demo", (req, res, next) => req.originalUrl.split("?")[0].endsWith("/") ? html("index.html")(req, res) : res.redirect(301, "/demo/"));
  r.get("/demo/admin", basicAuth(), html("admin.html"));
  r.use("/demo/assets", (req, res, next) => { res.set("Cache-Control", req.query.v ? "public, max-age=31536000, immutable" : "no-cache"); next(); },
    express.static(path.join(pub, "assets"), { cacheControl: false }));
  r.get("/demo/version", (_q, res) => res.set("Cache-Control", "no-store").json({ commit: BUILD_COMMIT }));

  r.get("/demo/api/config", async (_q, res, next) => {
    try {
      const { s } = await demoSettings();
      res.json({ paused: s.paused, models: Object.entries(MODELS).map(([id, m]) => ({ id, label: m.label, note: m.note, enabled: s.models[id] !== false })),
        provider: { name: PROVIDER.name, agent_id: PROVIDER.agent_id, wallet: providerAddr() }, advertiser_id: advertiserId(),
        limits: { session_message_cap: s.session_message_cap, session_payment_cap: s.session_payment_cap }, explorer: "https://sepolia.basescan.org", show_tx_meta: SHOW_TX_META });
    } catch (e) { next(e); }
  });

  r.post("/demo/api/session", async (req, res, next) => {
    try {
      const { salt } = await demoSettings();
      const visitor = String(req.body?.visitor_id ?? "").slice(0, 64) || randomUUID();
      const ipH = hash(salt, "ip:" + clientIp(req));
      const ipn = Number((await q(`SELECT count(*) n FROM demo_sessions WHERE ip_hash=$1 AND created_at > now() - interval '1 hour'`, [ipH]))[0].n);
      if (ipn >= 30) return res.status(429).json({ error: "demo_limit", message: "Too many new chats from your network. Please try again later." });
      const id = "ds_" + randomUUID();
      await q(`INSERT INTO demo_sessions(session_id, visitor_hash, ip_hash, ua) VALUES ($1,$2,$3,$4)`, [id, hash(salt, "v:" + visitor), ipH, String(req.get("user-agent") ?? "").slice(0, 200)]);
      await event({ kind: "visit", session_id: id, ip_hash: ipH });
      res.json({ session_id: id });
    } catch (e) { next(e); }
  });

  r.post("/demo/api/chat", async (req, res, next) => {
    const { s, salt } = await demoSettings().catch(() => ({ s: DEFAULT_SETTINGS, salt: "x" }));
    const sid = String(req.body?.session_id ?? ""); const model = String(req.body?.model ?? "");
    const ipH = hash(salt, "ip:" + clientIp(req));
    try {
      const sess = (await q(`SELECT * FROM demo_sessions WHERE session_id=$1`, [sid]))[0];
      if (!sess) return res.status(400).json({ error: "no_session", message: "Your chat session expired. Start a new chat." });
      if (sess.ip_hash !== ipH) await q(`UPDATE demo_sessions SET ip_hash=$2 WHERE session_id=$1`, [sid, ipH]);
      const limited = async (message: string, what: string) => { await event({ kind: "limit", session_id: sid, ip_hash: ipH, model, detail: { what } }); return res.status(429).json({ error: "demo_limit", message }); };
      if (s.paused) return limited("The demo is paused right now. Please check back soon.", "paused");
      if (!MODELS[model]) return res.status(400).json({ error: "bad_model" });
      if (s.models[model] === false) return limited(`${MODELS[model].label} is switched off in the demo right now. Pick another model.`, "model_disabled");
      const hist = Array.isArray(req.body?.history) ? req.body.history.slice(-12) : [];
      const msg = String(req.body?.message ?? "").trim().slice(0, 1500);
      if (!msg) return res.status(400).json({ error: "empty" });
      const capMsg = await capCheck("message", s, sess, ipH); if (capMsg) return limited(capMsg, "message_cap");
      await q(`UPDATE demo_sessions SET messages=messages+1, model=$2, last_seen=now() WHERE session_id=$1`, [sid, model]);
      await event({ kind: "message", session_id: sid, ip_hash: ipH, model, detail: { chars: msg.length } });

      const sys = MODELS[model].system;
      // One fixed pipeline per message (NDJSON stream so the UI can show progress): 1) the model answers, 2) a second small call derives a
      // one-line Botiny search intent from the answer, 3) the server pays the x402 query from the provider wallet, 4) answer + results return together.
      res.status(200).set({ "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" });
      const send = (o: any) => { res.write(JSON.stringify(o) + "\n"); (res as any).flush?.(); };
      send({ type: "stage", stage: "thinking" });
      const contents: any[] = hist.filter((h: any) => h && typeof h.text === "string" && (h.role === "user" || h.role === "model"))
        .map((h: any) => ({ role: h.role, parts: [{ text: String(h.text).slice(0, 2000) }] }));
      contents.push({ role: "user", parts: [{ text: msg }] });
      if (!sys) contents[0] = { role: "user", parts: [{ text: `[Instructions]\n${SYSTEM}\n[/Instructions]\n\n` + contents[0].parts[0].text }] };
      await event({ kind: "llm_call", session_id: sid, ip_hash: ipH, model, detail: { step: "answer" } });
      const first = await gemini(model, contents, sys ? SYSTEM : null);
      const reply = textOf(first?.candidates?.[0]?.content) || "Sorry, I couldn't come up with an answer to that.";

      if (isSmallTalk(msg)) {   // no paid query for greetings / very short messages
        await event({ kind: "botiny_call", session_id: sid, ip_hash: ipH, model, amount_atomic: 0, detail: { skipped: true, reason: "small talk", paid: false } });
        send({ type: "result", reply, botiny: { skipped: "small talk", query: null, results: [] } });
        return void res.end();
      }
      send({ type: "stage", stage: "matching" });
      const llmToday = Number((await q(`SELECT count(*) n FROM demo_events WHERE kind='llm_call' AND at >= ${today}`))[0].n);
      const { query, category, source } = await deriveQuery(model, msg, reply, sys, llmToday < s.daily_llm_call_cap,
        () => event({ kind: "llm_call", session_id: sid, ip_hash: ipH, model, detail: { step: "intent" } }));
      let call: any = null;
      const payCap = await capCheck("payment", s, (await q(`SELECT * FROM demo_sessions WHERE session_id=$1`, [sid]))[0], ipH);
      if (payCap) {
        await event({ kind: "limit", session_id: sid, ip_hash: ipH, model, detail: { what: "payment_cap", reason: payCap, query } });
        send({ type: "result", reply, botiny: { query, category, intent_source: source, limited: payCap, results: [] } });
        return void res.end();
      }
      try { call = await botinyRecommend(query, sid); }
      catch (e: any) { call = { status: 0, paid: false, error: String(e?.message ?? e).slice(0, 200), results: [] }; }
      const rel = relevant(query, call.results as any[]);   // relevance gate: ads first, then organic
      await event({ kind: "botiny_call", session_id: sid, ip_hash: ipH, model, request_id: call.request_id, amount_atomic: call.paid ? call.amount_atomic : 0,
        detail: { query, category, intent_source: source, paid: call.paid, status: call.status, tx: call.tx, error: call.error, results: call.results.length,
          sponsored: rel.shown.filter((x: any) => x.sponsored).length, sponsored_served: call.results.filter((x: any) => x.sponsored).length, filtered: rel.hidden } });
      if (call.paid) await q(`UPDATE demo_sessions SET payments=payments+1 WHERE session_id=$1`, [sid]);
      const results = rel.shown.map(({ score_ppm, ...r }: any) => r);
      send({ type: "result", reply, botiny: { query, category, intent_source: source, request_id: call.request_id, paid: call.paid, amount_atomic: call.amount_atomic, tx: call.tx, results,
        error: call.status === 200 ? null : call.error } });
      res.end();
    } catch (e: any) {
      await event({ kind: "error", session_id: sid || null, ip_hash: ipH, model, detail: { error: String(e?.message ?? e).slice(0, 300) } });
      const message = e?.upstream ? (e.upstream === 429 ? "The free model quota is busy right now. Try again in a minute or pick another model." : "The model didn't answer. Try again or pick another model.") : "Something went wrong. Please try again.";
      if (res.headersSent) { res.write(JSON.stringify({ type: "error", message }) + "\n"); return void res.end(); }
      if (e?.upstream) return res.status(502).json({ error: "model_error", message });
      next(e);
    }
  });

  // Live console for one chat session: every Botiny call with its real payment, the provider's incentive earnings from
  // incentive_ledger and the advertisers' spend from balance_ledger, all scoped to this session's request ids.
  r.get("/demo/api/console", async (req, res, next) => {
    try { res.json(await sessionConsole(String(req.query.session ?? ""))); } catch (e) { next(e); }
  });

  // ---------- operator dashboard ----------
  r.get("/demo/admin/api/stats", basicAuth(), async (_q, res, next) => {
    try { res.json(await adminStats()); } catch (e) { next(e); }
  });
  r.get("/demo/admin/api/wallets", basicAuth(), async (_q, res, next) => {
    try { const { s } = await demoSettings(); res.json({ ...(await walletBalances()), low_usdc_warn: s.low_usdc_warn }); } catch (e) { next(e); }
  });
  r.post("/demo/admin/api/settings", basicAuth(), async (req, res, next) => {
    try { res.json({ settings: await saveDemoSettings(req.body ?? {}, "admin") }); } catch (e: any) { if (e?.status) return res.status(e.status).json({ error: "bad_request", message: e.message }); next(e); }
  });
  return r;
}

export async function sessionConsole(sid: string) {
  if (!/^ds_[0-9a-f-]{36}$/.test(sid)) return { calls: [], totals: { paid_atomic: 0, earned_atomic: 0, advertiser_spend_atomic: 0 } };
  const calls = await q(`SELECT e.at, e.model, e.request_id, e.amount_atomic, e.detail->>'query' AS query, e.detail->>'intent_source' AS intent_source, e.detail->>'category' AS category, COALESCE((e.detail->>'skipped')::boolean,false) AS skipped, e.detail->>'reason' AS skip_reason, (e.detail->>'paid')::boolean AS paid,
      r.payment_status, r.settle_tx, r.payment_amount_atomic::bigint AS price_atomic,
      (SELECT COALESCE(-SUM(b.delta_atomic),0) FROM balance_ledger b WHERE b.request_id=e.request_id AND b.kind IN ('impression_debit','incentive_escrow','impression_refund','incentive_escrow_void'))::bigint AS advertiser_spend_atomic,
      (SELECT COUNT(*) FROM impressions i WHERE i.request_id=e.request_id AND i.sponsored)::int AS sponsored,
      (SELECT COALESCE(SUM(l.delta_atomic) FILTER (WHERE l.kind IN ('accrue_held','review_hold','clawback')),0) FROM incentive_ledger l JOIN harvest_tokens h ON h.token=l.token WHERE h.request_id=e.request_id)::bigint AS earned_atomic,
      (SELECT COALESCE(SUM(h.show_atomic + h.click_atomic),0) FROM harvest_tokens h WHERE h.request_id=e.request_id)::bigint AS offered_atomic,
      (SELECT COUNT(*) FROM clicks c WHERE c.set_id=e.request_id)::int AS clicks
    FROM demo_events e LEFT JOIN requests r ON r.request_id=e.request_id
    WHERE e.session_id=$1 AND e.kind='botiny_call' ORDER BY e.at`, [sid]);
  const n = (k: string) => calls.reduce((a: number, c: any) => a + (c.payment_status === "settled" || k !== "paid" ? Number(c[k === "paid" ? "price_atomic" : k] ?? 0) : 0), 0);
  return { calls: calls.map((c: any) => ({ ...c, amount_atomic: Number(c.amount_atomic ?? 0), price_atomic: Number(c.price_atomic ?? 0), advertiser_spend_atomic: Number(c.advertiser_spend_atomic),
      earned_atomic: Number(c.earned_atomic), offered_atomic: Number(c.offered_atomic), tx_url: c.settle_tx ? `https://sepolia.basescan.org/tx/${c.settle_tx}` : null })),
    totals: { paid_atomic: n("paid"), earned_atomic: n("earned_atomic"), offered_atomic: n("offered_atomic"), advertiser_spend_atomic: n("advertiser_spend_atomic"), calls: calls.filter((c: any) => !c.skipped).length, skipped: calls.filter((c: any) => c.skipped).length,
      settled: calls.filter((c: any) => c.payment_status === "settled").length } };
}

export async function adminStats() {
  const one = async (sql: string, p: any[] = []) => (await q(sql, p))[0];
  const windows = { active_now: "now() - interval '5 minutes'", today, last_7_days: "now() - interval '7 days'", all_time: "'-infinity'::timestamptz" };
  const audience: any = {};
  for (const [k, since] of Object.entries(windows)) audience[k] = await one(`SELECT COUNT(DISTINCT visitor_hash)::int visitors, COUNT(DISTINCT ip_hash)::int networks, COUNT(*)::int sessions,
      COUNT(*) FILTER (WHERE messages > 0)::int chats_started, COALESCE(SUM(messages),0)::int messages FROM demo_sessions WHERE last_seen >= ${since}`);
  const usage = await one(`SELECT COUNT(*) FILTER (WHERE kind='botiny_call' AND NOT COALESCE((detail->>'skipped')::boolean,false))::int botiny_calls, COUNT(*) FILTER (WHERE kind='botiny_call' AND COALESCE((detail->>'skipped')::boolean,false))::int skipped_calls, COUNT(*) FILTER (WHERE kind='botiny_call' AND (detail->>'paid')::boolean)::int payments,
      COALESCE(SUM(amount_atomic) FILTER (WHERE kind='botiny_call' AND (detail->>'paid')::boolean),0)::bigint usdc_spent_atomic,
      COUNT(*) FILTER (WHERE kind='llm_call')::int llm_calls, COUNT(*) FILTER (WHERE kind='limit')::int limit_hits, COUNT(*) FILTER (WHERE kind='error')::int errors FROM demo_events`);
  const usageToday = await one(`SELECT COUNT(*) FILTER (WHERE kind='llm_call')::int llm_calls, COALESCE(SUM(amount_atomic) FILTER (WHERE kind='botiny_call' AND (detail->>'paid')::boolean),0)::bigint usdc_spent_atomic,
      COUNT(*) FILTER (WHERE kind='botiny_call' AND (detail->>'paid')::boolean)::int payments FROM demo_events WHERE at >= ${today}`);
  const money = await one(`WITH r AS (SELECT DISTINCT request_id FROM demo_events WHERE kind='botiny_call' AND request_id IS NOT NULL)
    SELECT (SELECT COALESCE(SUM(l.delta_atomic) FILTER (WHERE l.kind IN ('accrue_held','review_hold','clawback')),0) FROM incentive_ledger l JOIN harvest_tokens h ON h.token=l.token WHERE h.request_id IN (SELECT request_id FROM r))::bigint provider_earned_atomic,
      (SELECT COALESCE(-SUM(b.delta_atomic),0) FROM balance_ledger b WHERE b.request_id IN (SELECT request_id FROM r) AND b.kind IN ('impression_debit','incentive_escrow','impression_refund','incentive_escrow_void'))::bigint advertiser_spend_atomic,
      (SELECT COUNT(*) FROM requests q WHERE q.request_id IN (SELECT request_id FROM r) AND q.payment_status='settled')::int settled,
      (SELECT COUNT(*) FROM clicks c WHERE c.set_id IN (SELECT request_id FROM r))::int clicks`);
  const perModel = await q(`SELECT model, COUNT(*) FILTER (WHERE kind='message')::int messages, COUNT(*) FILTER (WHERE kind='botiny_call' AND NOT COALESCE((detail->>'skipped')::boolean,false))::int botiny_calls, COUNT(*) FILTER (WHERE kind='botiny_call' AND COALESCE((detail->>'skipped')::boolean,false))::int skipped_calls,
      COUNT(*) FILTER (WHERE kind='error')::int errors FROM demo_events WHERE model IS NOT NULL GROUP BY 1 ORDER BY 2 DESC`);
  const daily = await q(`SELECT to_char(d, 'YYYY-MM-DD') AS day,
      (SELECT COUNT(DISTINCT visitor_hash) FROM demo_sessions s WHERE (s.created_at AT TIME ZONE 'Europe/London')::date = d)::int visitors,
      (SELECT COUNT(*) FROM demo_events e WHERE e.kind='message' AND (e.at AT TIME ZONE 'Europe/London')::date = d)::int messages,
      (SELECT COUNT(*) FROM demo_events e WHERE e.kind='botiny_call' AND (e.detail->>'paid')::boolean AND (e.at AT TIME ZONE 'Europe/London')::date = d)::int payments
    FROM generate_series((now() AT TIME ZONE 'Europe/London')::date - 13, (now() AT TIME ZONE 'Europe/London')::date, interval '1 day') AS g(d) ORDER BY d`);
  const sessions = await q(`SELECT session_id, left(visitor_hash, 8) visitor, model, messages, payments, created_at, last_seen,
      (SELECT COALESCE(SUM(amount_atomic),0) FROM demo_events e WHERE e.session_id=s.session_id AND e.kind='botiny_call' AND (e.detail->>'paid')::boolean)::bigint spent_atomic
    FROM demo_sessions s ORDER BY last_seen DESC LIMIT 25`);
  const problems = await q(`SELECT at, kind, model, left(session_id, 11) session, detail FROM demo_events WHERE kind IN ('error','limit') OR (kind='botiny_call' AND NOT (detail->>'paid')::boolean AND NOT COALESCE((detail->>'skipped')::boolean,false)) ORDER BY at DESC LIMIT 25`);
  const { s } = await demoSettings();
  return { audience, usage: { ...usage, usdc_spent_atomic: Number(usage.usdc_spent_atomic) }, today: { ...usageToday, usdc_spent_atomic: Number(usageToday.usdc_spent_atomic) },
    money: { ...money, provider_earned_atomic: Number(money.provider_earned_atomic), advertiser_spend_atomic: Number(money.advertiser_spend_atomic) },
    per_model: perModel, daily, sessions: sessions.map((x: any) => ({ ...x, spent_atomic: Number(x.spent_atomic) })), problems, settings: s,
    models: MODELS, provider: { ...PROVIDER, wallet: providerAddr() } };
}
