// Botiny demo chat app (/demo). A small agent app owned by a dummy provider ("Botiny Demo Chat Co."): visitors chat with one
// of three free-tier Gemini API models; when a tool or service recommendation would help, the model calls the botiny_recommend
// tool and THIS server pays a real x402 testnet query (Base Sepolia) from the demo agent wallet. Keys stay server-side.
// Public link => every path is capped: per session, per IP (hashed, never stored raw), and a global daily budget.
import express from "express";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { pool } from "./db";
import { basicAuth } from "./auth";
import { clientIp } from "./bans";
import { paidFetch } from "./payclient";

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
  const params = { query: String(query).slice(0, 300), k: 4 };
  const r = await paidFetch(`${LOCAL}/v1/recommend`, "/v1/recommend", params, JSON.stringify(params), { account: acct, networks: ["base-sepolia"], maxAmount: MAX_PER_PAYMENT,
    headers: { "X-Agent-Id": PROVIDER.agent_id, "X-Agent-Channel": "chat", "user-agent": "botiny-demo-chat/1 (session " + sessionId.slice(0, 8) + ")" } });
  const body: any = await r.res.json().catch(() => ({}));
  const xpr = r.res.headers.get("x-payment-response");
  const pr = xpr ? JSON.parse(Buffer.from(xpr, "base64").toString("utf8")) : null;
  const links = new Map<string, any>((body.click_links ?? []).map((l: any) => [l.listing_id, l]));
  const results = (body.response?.results ?? []).map((x: any) => {
    const l = links.get(x.listing_id) ?? {};
    return { rank: x.rank, name: x.name, description: x.description, kind: x.kind, sponsored: !!x.sponsored, url: l.short_url ?? l.track_url ?? x.address,
      show_incentive_atomic: l.show_incentive_atomic ?? 0, click_incentive_atomic: l.click_incentive_atomic ?? 0, disclosure: l.disclosure ?? null };
  });
  return { status: r.res.status, paid: !!pr?.success, amount_atomic: r.paid ? Number(r.accept.maxAmountRequired) : 0, tx: pr?.transaction ?? body.payment?.settle_tx ?? null,
    request_id: body.request_id ?? null, results, error: body.error ?? null };
}

// ---------- Gemini ----------
const SYSTEM = `You are the assistant inside "Botiny Demo Chat", a demo app made by ${PROVIDER.name}. Be friendly, concise and useful.
You have one tool, botiny_recommend, which searches Botiny: a live catalogue of agent services (MCP servers, x402 pay-per-call APIs, developer tools, data APIs).
Call it whenever the user wants a tool, API, service, MCP server, library or product recommendation, or asks how to get something done with software or agents.
Each call is a real paid testnet query, so call it at most once per user message, and don't call it for small talk.
After a tool result, recommend the most relevant results by name, say briefly why each fits, and mention if a result is sponsored. Don't paste URLs; the app shows clickable result cards.
This is a testnet demo: no real money moves.`;
const TOOL = { functionDeclarations: [{ name: "botiny_recommend", description: "Search the Botiny catalogue of agent services (MCP servers, x402 pay-per-call APIs, developer and data tools). Use whenever a tool, API, service or product recommendation would help the user.",
  parameters: { type: "object", properties: { query: { type: "string", description: "What the user needs, as a short search query" } }, required: ["query"] } }] };
async function gemini(model: string, contents: any[], withSystem: boolean) {
  const key = process.env.GEMINI_API_KEY; if (!key) throw new Error("GEMINI_API_KEY not set");
  const body: any = { contents, tools: [TOOL], generationConfig: { temperature: 0.6, maxOutputTokens: 1024 } };
  if (withSystem) body.systemInstruction = { parts: [{ text: SYSTEM }] };
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch(`${GEMINI}/${model}:generateContent`, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(body), signal: AbortSignal.timeout(45_000) });
    const j: any = await r.json().catch(() => ({}));
    if (r.ok) return j;
    if ((r.status === 503 || r.status === 429) && attempt === 0) { await new Promise(ok => setTimeout(ok, 1500)); continue; }
    throw Object.assign(new Error(`model ${r.status}: ${String(j?.error?.message ?? "").slice(0, 160)}`), { upstream: r.status });
  }
}
const textOf = (c: any) => (c?.parts ?? []).filter((p: any) => p.text && !p.thought).map((p: any) => p.text).join("").trim();

// ---------- router ----------
export function demoRouter() {
  const r = express.Router();
  const pub = path.join(__dirname, "..", "public", "demo");
  r.get("/demo", (req, res) => req.originalUrl.split("?")[0].endsWith("/") ? res.sendFile(path.join(pub, "index.html")) : res.redirect(301, "/demo/"));
  r.get("/demo/admin", basicAuth(), (_q, res) => res.sendFile(path.join(pub, "admin.html")));
  r.use("/demo/assets", express.static(path.join(pub, "assets"), { maxAge: "5m" }));

  r.get("/demo/api/config", async (_q, res, next) => {
    try {
      const { s } = await demoSettings();
      res.json({ paused: s.paused, models: Object.entries(MODELS).map(([id, m]) => ({ id, label: m.label, note: m.note, enabled: s.models[id] !== false })),
        provider: { name: PROVIDER.name, agent_id: PROVIDER.agent_id, wallet: providerAddr() }, advertiser_id: advertiserId(),
        limits: { session_message_cap: s.session_message_cap, session_payment_cap: s.session_payment_cap }, explorer: "https://sepolia.basescan.org" });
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
      const contents: any[] = hist.filter((h: any) => h && typeof h.text === "string" && (h.role === "user" || h.role === "model"))
        .map((h: any) => ({ role: h.role, parts: [{ text: String(h.text).slice(0, 2000) }] }));
      contents.push({ role: "user", parts: [{ text: msg }] });
      if (!sys) contents[0] = { role: "user", parts: [{ text: `[Instructions]\n${SYSTEM}\n[/Instructions]\n\n` + contents[0].parts[0].text }] };
      await event({ kind: "llm_call", session_id: sid, ip_hash: ipH, model });
      const first = await gemini(model, contents, sys);
      const cand = first?.candidates?.[0]?.content;
      const fc = (cand?.parts ?? []).find((p: any) => p.functionCall)?.functionCall;
      if (!fc) return res.json({ reply: textOf(cand) || "(no reply)", botiny: null });

      const query = String(fc.args?.query ?? msg).slice(0, 300);
      let tool: any, call: any = null;
      const payCap = await capCheck("payment", s, (await q(`SELECT * FROM demo_sessions WHERE session_id=$1`, [sid]))[0], ipH);
      if (payCap) { await event({ kind: "limit", session_id: sid, ip_hash: ipH, model, detail: { what: "payment_cap", reason: payCap } }); tool = { error: `Botiny search unavailable: ${payCap}. Answer from general knowledge and say the demo's search limit was reached.` }; }
      else {
        try { call = await botinyRecommend(query, sid); }
        catch (e: any) { call = { status: 0, paid: false, error: String(e?.message ?? e).slice(0, 200), results: [] }; }
        await event({ kind: "botiny_call", session_id: sid, ip_hash: ipH, model, request_id: call.request_id, amount_atomic: call.paid ? call.amount_atomic : 0,
          detail: { query, paid: call.paid, status: call.status, tx: call.tx, error: call.error, results: call.results.length, sponsored: call.results.filter((x: any) => x.sponsored).length } });
        if (call.paid) await q(`UPDATE demo_sessions SET payments=payments+1 WHERE session_id=$1`, [sid]);
        tool = call.status === 200 ? { results: call.results.map((x: any) => ({ rank: x.rank, name: x.name, description: x.description, kind: x.kind, sponsored: x.sponsored })) }
          : { error: "Botiny search failed; answer from general knowledge." };
      }
      contents.push(cand);
      contents.push({ role: "user", parts: [{ functionResponse: { name: "botiny_recommend", id: fc.id, response: tool } }] });
      await event({ kind: "llm_call", session_id: sid, ip_hash: ipH, model });
      const second = await gemini(model, contents, sys);
      const reply = textOf(second?.candidates?.[0]?.content) || (call?.results?.length ? "Here's what Botiny found:" : "Sorry, I couldn't find anything useful.");
      res.json({ reply, botiny: call ? { query, request_id: call.request_id, paid: call.paid, amount_atomic: call.amount_atomic, tx: call.tx, results: call.results, error: call.status === 200 ? null : call.error }
        : { query, limited: payCap } });
    } catch (e: any) {
      await event({ kind: "error", session_id: sid || null, ip_hash: ipH, model, detail: { error: String(e?.message ?? e).slice(0, 300) } });
      if (e?.upstream) return res.status(502).json({ error: "model_error", message: e.upstream === 429 ? "The free model quota is busy right now. Try again in a minute or pick another model." : "The model didn't answer. Try again or pick another model." });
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
  const calls = await q(`SELECT e.at, e.model, e.request_id, e.amount_atomic, e.detail->>'query' AS query, (e.detail->>'paid')::boolean AS paid,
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
    totals: { paid_atomic: n("paid"), earned_atomic: n("earned_atomic"), offered_atomic: n("offered_atomic"), advertiser_spend_atomic: n("advertiser_spend_atomic"), calls: calls.length,
      settled: calls.filter((c: any) => c.payment_status === "settled").length } };
}

export async function adminStats() {
  const one = async (sql: string, p: any[] = []) => (await q(sql, p))[0];
  const windows = { active_now: "now() - interval '5 minutes'", today, last_7_days: "now() - interval '7 days'", all_time: "'-infinity'::timestamptz" };
  const audience: any = {};
  for (const [k, since] of Object.entries(windows)) audience[k] = await one(`SELECT COUNT(DISTINCT visitor_hash)::int visitors, COUNT(DISTINCT ip_hash)::int networks, COUNT(*)::int sessions,
      COUNT(*) FILTER (WHERE messages > 0)::int chats_started, COALESCE(SUM(messages),0)::int messages FROM demo_sessions WHERE last_seen >= ${since}`);
  const usage = await one(`SELECT COUNT(*) FILTER (WHERE kind='botiny_call')::int botiny_calls, COUNT(*) FILTER (WHERE kind='botiny_call' AND (detail->>'paid')::boolean)::int payments,
      COALESCE(SUM(amount_atomic) FILTER (WHERE kind='botiny_call' AND (detail->>'paid')::boolean),0)::bigint usdc_spent_atomic,
      COUNT(*) FILTER (WHERE kind='llm_call')::int llm_calls, COUNT(*) FILTER (WHERE kind='limit')::int limit_hits, COUNT(*) FILTER (WHERE kind='error')::int errors FROM demo_events`);
  const usageToday = await one(`SELECT COUNT(*) FILTER (WHERE kind='llm_call')::int llm_calls, COALESCE(SUM(amount_atomic) FILTER (WHERE kind='botiny_call' AND (detail->>'paid')::boolean),0)::bigint usdc_spent_atomic,
      COUNT(*) FILTER (WHERE kind='botiny_call' AND (detail->>'paid')::boolean)::int payments FROM demo_events WHERE at >= ${today}`);
  const money = await one(`WITH r AS (SELECT DISTINCT request_id FROM demo_events WHERE kind='botiny_call' AND request_id IS NOT NULL)
    SELECT (SELECT COALESCE(SUM(l.delta_atomic) FILTER (WHERE l.kind IN ('accrue_held','review_hold','clawback')),0) FROM incentive_ledger l JOIN harvest_tokens h ON h.token=l.token WHERE h.request_id IN (SELECT request_id FROM r))::bigint provider_earned_atomic,
      (SELECT COALESCE(-SUM(b.delta_atomic),0) FROM balance_ledger b WHERE b.request_id IN (SELECT request_id FROM r) AND b.kind IN ('impression_debit','incentive_escrow','impression_refund','incentive_escrow_void'))::bigint advertiser_spend_atomic,
      (SELECT COUNT(*) FROM requests q WHERE q.request_id IN (SELECT request_id FROM r) AND q.payment_status='settled')::int settled,
      (SELECT COUNT(*) FROM clicks c WHERE c.set_id IN (SELECT request_id FROM r))::int clicks`);
  const perModel = await q(`SELECT model, COUNT(*) FILTER (WHERE kind='message')::int messages, COUNT(*) FILTER (WHERE kind='botiny_call')::int botiny_calls,
      COUNT(*) FILTER (WHERE kind='error')::int errors FROM demo_events WHERE model IS NOT NULL GROUP BY 1 ORDER BY 2 DESC`);
  const daily = await q(`SELECT to_char(d, 'YYYY-MM-DD') AS day,
      (SELECT COUNT(DISTINCT visitor_hash) FROM demo_sessions s WHERE (s.created_at AT TIME ZONE 'Europe/London')::date = d)::int visitors,
      (SELECT COUNT(*) FROM demo_events e WHERE e.kind='message' AND (e.at AT TIME ZONE 'Europe/London')::date = d)::int messages,
      (SELECT COUNT(*) FROM demo_events e WHERE e.kind='botiny_call' AND (e.detail->>'paid')::boolean AND (e.at AT TIME ZONE 'Europe/London')::date = d)::int payments
    FROM generate_series((now() AT TIME ZONE 'Europe/London')::date - 13, (now() AT TIME ZONE 'Europe/London')::date, interval '1 day') AS g(d) ORDER BY d`);
  const sessions = await q(`SELECT session_id, left(visitor_hash, 8) visitor, model, messages, payments, created_at, last_seen,
      (SELECT COALESCE(SUM(amount_atomic),0) FROM demo_events e WHERE e.session_id=s.session_id AND e.kind='botiny_call' AND (e.detail->>'paid')::boolean)::bigint spent_atomic
    FROM demo_sessions s ORDER BY last_seen DESC LIMIT 25`);
  const problems = await q(`SELECT at, kind, model, left(session_id, 11) session, detail FROM demo_events WHERE kind IN ('error','limit') OR (kind='botiny_call' AND NOT (detail->>'paid')::boolean) ORDER BY at DESC LIMIT 25`);
  const { s } = await demoSettings();
  return { audience, usage: { ...usage, usdc_spent_atomic: Number(usage.usdc_spent_atomic) }, today: { ...usageToday, usdc_spent_atomic: Number(usageToday.usdc_spent_atomic) },
    money: { ...money, provider_earned_atomic: Number(money.provider_earned_atomic), advertiser_spend_atomic: Number(money.advertiser_spend_atomic) },
    per_model: perModel, daily, sessions: sessions.map((x: any) => ({ ...x, spent_atomic: Number(x.spent_atomic) })), problems, settings: s,
    models: MODELS, provider: { ...PROVIDER, wallet: providerAddr() } };
}
