// BE-21: preview-mode sign-up confirm, starter credit, free-Gemini test agents with trace (real mock-paid /v1/recommend),
// publisher activity (agents, coarse origin, spend/earn), trending query classes, "agents going for it", simulated sales.
import "./helpers/testdb";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
process.env.DASHBOARD_PASSWORD = "Test-Pass-0123456789";
process.env.GEMINI_API_KEY = "test-key";
process.env.EMAIL_TEST_MODE = "1"; delete process.env.RESEND_API_KEY; delete process.env.SMTP_HOST;
process.env.STARTER_CREDIT_ATOMIC = "1000000";
process.env.GEMINI_RETRY_MS = "1";
delete process.env.DEMO_PAYER_PRIVATE_KEY; delete process.env.PUBLIC_BASE_URL;
import { createApp } from "../src/app";
import { pool } from "../src/db";
import { resetTestDb } from "../src/seed";
import { _resetRateLimits } from "../src/portal";
import { setBid } from "../src/market";
import { _resetWorkbenchCache, classOf } from "../src/workbench";
import { callerOrigin } from "../src/origin";

const realFetch = globalThis.fetch;
let base = "", server: any, geminiModels: string[] = [];
before(async () => {
  await resetTestDb(); _resetRateLimits?.();
  globalThis.fetch = (async (u: any, o: any) => {
    const url = String(u);
    if (url.startsWith("https://generativelanguage.googleapis.com/")) {
      const m = /models\/([^:]+):/.exec(url)?.[1] ?? ""; geminiModels.push(m);
      if (m === "gemini-3.5-flash-lite") return new Response(JSON.stringify({ error: { code: 503, message: "high demand" } }), { status: 503 });
      return new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "Here is my answer.\n\nRecommended:\n- something" }] } }] }), { status: 200 });
    }
    return realFetch(u, o);
  }) as any;
  server = createApp().listen(0); base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
});
after(async () => { globalThis.fetch = realFetch; server.close(); await pool.end(); });
const J = async (r: Response) => { const t = await r.text(); let b: any = {}; try { b = JSON.parse(t); } catch { b = { text: t }; } return { ...b, status: r.status }; };
const C = { "X-Botiny-Client": "test", "content-type": "application/json" };
const get = (p: string, tok?: string) => realFetch(base + p, { headers: tok ? { authorization: "Bearer " + tok } : {} }).then(J);
const send = (method: string, p: string, body: any, tok?: string) => realFetch(base + p, { method, headers: { ...C, ...(tok ? { authorization: "Bearer " + tok } : {}) }, body: JSON.stringify(body) }).then(J);
const post = (p: string, body: any, tok?: string) => send("POST", p, body, tok);
const PW = "preview pass 12345";
async function previewAccount(email: string, role: "publisher" | "advertiser") {
  const su = await post("/v1/auth/email/signup", { email, password: PW });
  assert.equal(su.status, 202); assert.equal(su.preview_mode, true); assert.match(su.preview_confirm.token, /^[A-Za-z0-9_-]{40,60}$/);
  const v = await post("/v1/auth/email/verify", { token: su.preview_confirm.token, password: PW, role });
  assert.equal(v.status, 200, JSON.stringify(v)); assert.equal(v.verified, true);
  return v.session_token as string;
}
let pubTok = "", advTok = "", advId = "", lid = "", desc = "";

test("preview mode: sign-up returns a one-click confirm token; the confirm still needs the sign-up password", async () => {
  const cfg = await get("/v1/auth/email/config"); assert.equal(cfg.mode, "test_log"); assert.equal(cfg.preview_confirm, true);
  const su = await post("/v1/auth/email/signup", { email: "wrongpw@example.com", password: PW });
  const bad = await post("/v1/auth/email/verify", { token: su.preview_confirm.token, password: "not the password 1", role: "publisher" });
  assert.equal(bad.status, 401);
  pubTok = await previewAccount("pub-be21@example.com", "publisher");
  advTok = await previewAccount("adv-be21@example.com", "advertiser");
  assert.equal((await get("/v1/auth/session", pubTok)).role, "agent_owner");
});

test("new advertiser gets the one-time testnet starter credit (1.00 test USDC), never twice", async () => {
  const info = await get("/v1/advertisers/signup");
  const s = await post("/v1/advertisers/signup", { tos_sha256: info.tos.sha256, accept_tos: true, name: "BE21 adv" }, advTok);
  assert.equal(s.status, 201); assert.equal(s.starter_credit.amount_atomic, 1_000_000); advId = s.advertiser_id;
  assert.equal((await get("/v1/advertisers/me", advTok)).balance_atomic, 1_000_000);
  assert.equal((await post("/v1/advertisers/me/starter-credit", {}, advTok)).status, 409);
  const reach = await get("/v1/advertisers/me/reach", advTok);
  assert.equal(reach.starter_credit.granted, true); assert.equal(reach.balance_atomic, 1_000_000);
});

test("advertiser promotion: sale commission, reach ('agents going for it') and audience estimate", async () => {
  const l = (await pool.query("SELECT listing_id, name, description FROM listings WHERE description ~* 'browser|database|search' AND NOT EXISTS (SELECT 1 FROM listings n WHERE n.supersedes=listings.listing_id) ORDER BY seq LIMIT 1")).rows[0];
  assert.ok(l, "seed listing"); lid = l.listing_id; desc = String(l.description);
  await pool.query("UPDATE listings SET provider_id=$1, category='software' WHERE listing_id=$2", [advId, lid]);
  await setBid(lid, { bid_atomic: 2000, paused: false }, "admin");
  assert.equal((await send("PUT", "/v1/advertisers/me/listings/" + lid + "/sale-commission", { commission_atomic: 25000 }, advTok)).status, 200);
  assert.equal((await send("PUT", "/v1/advertisers/me/listings/" + lid + "/sale-commission", { commission_atomic: -1 }, advTok)).status, 400);
  const reach = await get("/v1/advertisers/me/reach", advTok);
  const p = reach.promotions.find((x: any) => x.listing_id === lid); assert.ok(p); assert.equal(p.sale_commission_atomic, 25000); assert.equal(p.promoted, true);
  assert.equal(typeof p.agents_going_for_it, "number"); assert.ok(p.suggestions.length >= 2);
  const a = await get("/v1/market/audience?category=software&keywords=browser+automation");
  assert.equal(a.status, 200); assert.equal(a.category, "software"); assert.equal(typeof a.agents_going_for_it, "number");
});

let agentId = "", turn: any = null;
test("publisher test agent: free Gemini (busy model falls back) + a real paid Botiny query + full trace", async () => {
  const c = await post("/v1/test-agents", {}, pubTok); assert.equal(c.status, 201); agentId = c.agent.agent_id;
  assert.equal((await post("/v1/test-agents", {}, pubTok)).created, false);   // idempotent
  geminiModels = [];
  const msg = desc.replace(/\(.*?\)/g, "").split(/\s+/).slice(0, 10).join(" ");
  turn = await post("/v1/test-agents/" + agentId + "/chat", { message: msg, history: [] }, pubTok);
  assert.equal(turn.status, 200, JSON.stringify(turn).slice(0, 400));
  assert.equal(turn.model.used, "gemini-flash-lite-latest"); assert.equal(turn.model.fell_back, true); assert.deepEqual(geminiModels.slice(0, 3), ["gemini-3.5-flash-lite", "gemini-3.5-flash-lite", "gemini-flash-lite-latest"]);
  const T = turn.trace; assert.match(T.request_id, /^req_/); assert.equal(T.payment.paid, true); assert.equal(T.payment.amount_atomic, 1000);
  assert.ok(T.results.length >= 1); for (const r of T.results) { assert.ok(r.why.length > 10); assert.ok("per_view_atomic" in r.advertiser_pays && "per_click_atomic" in r.advertiser_pays && "per_sale_atomic" in r.advertiser_pays); }
  assert.ok(T.selection.candidates_returned >= 1); assert.match(T.economics.share, /simulated/);
  const row = (await pool.query("SELECT publisher_principal, agent_id, caller_origin FROM requests WHERE request_id=$1", [T.request_id])).rows[0];
  assert.match(row.publisher_principal, /^email:acc_/); assert.equal(row.agent_id, "test-agent:" + agentId);
  assert.equal(row.caller_origin.label, "Preview Test Agent (Botiny Cloud)"); assert.equal(row.caller_origin.net, null);
  const st = await get("/v1/test-agents/" + agentId + "/requests/" + T.request_id, pubTok); assert.equal(st.status, 200); assert.ok(st.totals.impressions >= 1);
});

test("simulated sale on a sponsored result is recorded once; organic results refuse it; strangers cannot read the agent", async () => {
  const T = turn.trace, ad = T.results.find((r: any) => r.sponsored);
  if (ad) {
    assert.equal(ad.listing_id, lid); assert.equal(ad.advertiser_pays.per_sale_atomic, 25000); assert.equal(ad.advertiser_pays.per_view_atomic, 100 + 2000);
    const s1 = await post("/v1/test-agents/" + agentId + "/sale", { request_id: T.request_id, listing_id: lid }, pubTok); assert.equal(s1.recorded, true); assert.equal(s1.commission_atomic, 25000);
    const s2 = await post("/v1/test-agents/" + agentId + "/sale", { request_id: T.request_id, listing_id: lid }, pubTok); assert.equal(s2.already_recorded, true);
  }
  const org = T.results.find((r: any) => !r.sponsored);
  if (org) assert.equal((await post("/v1/test-agents/" + agentId + "/sale", { request_id: T.request_id, listing_id: org.listing_id }, pubTok)).status, 409);
  assert.equal((await get("/v1/test-agents/" + agentId, advTok)).status, 404);
  assert.equal((await post("/v1/test-agents/" + agentId + "/chat", { message: "hello" }, advTok)).status, 404);
});

test("publisher activity: the test agent is listed as working, with origin, spend and earn", async () => {
  const a = await get("/v1/publisher/activity", pubTok); assert.equal(a.status, 200);
  const ag = a.agents.find((x: any) => x.test_agent_id === agentId); assert.ok(ag);
  assert.equal(ag.status, "working"); assert.equal(ag.origin, "Preview Test Agent (Botiny Cloud)"); assert.equal(ag.spend.queries_30d, 1); assert.equal(ag.spend.query_fees_atomic, 1000);
  assert.ok(ag.earn.impressions >= 1); assert.equal(typeof ag.net_atomic, "number");
  if (turn.trace.results.some((r: any) => r.sponsored)) { assert.equal(ag.earn.simulated_sales, 1); assert.equal(ag.earn.sale_commission_atomic, 25000); }
});

test("advertiser test agent for a promotion; its queries count on the advertiser dashboard; trending classes", async () => {
  const c = await post("/v1/test-agents", { listing_id: lid }, advTok); assert.equal(c.status, 201); assert.equal(c.agent.role, "advertiser");
  const msg = desc.replace(/\(.*?\)/g, "").split(/\s+/).slice(0, 10).join(" ");
  const t2 = await post("/v1/test-agents/" + c.agent.agent_id + "/chat", { message: msg }, advTok); assert.equal(t2.status, 200); assert.equal(t2.trace.payment.paid, true);
  const r = (await pool.query("SELECT publisher_principal FROM requests WHERE request_id=$1", [t2.trace.request_id])).rows[0]; assert.equal(r.publisher_principal, "service:botiny-test-agents");
  _resetWorkbenchCache();
  const reach = await get("/v1/advertisers/me/reach", advTok); const p = reach.promotions.find((x: any) => x.listing_id === lid);
  if (t2.trace.results.some((x: any) => x.sponsored)) { assert.ok(p.last_7d.sponsored_impressions >= 1); assert.ok(p.last_7d.via_test_agents >= 1); }
  const tr = await get("/v1/market/trending"); assert.equal(tr.status, 200); assert.ok(tr.total_queries_24h >= 2); assert.ok(tr.classes.length >= 1);
  assert.ok(tr.classes.every((k: any) => typeof k.active_agents_24h === "number" && typeof k.trend_pct === "number"));
  assert.equal(classOf("which MCP server can scrape web pages for my agent"), "software"); assert.equal(classOf("cheap hotel for a city break in Lisbon"), "travel");
});

test("internal attribution cannot be forged from outside; origin never stores a raw IP", async () => {
  const q = { query: "vector database MCP server", k: 3 };
  const r1 = await realFetch(base + "/v1/recommend", { method: "POST", headers: { "content-type": "application/json", "X-Botiny-Internal": "f".repeat(64), "X-Botiny-On-Behalf": "email:acc_0000000000000001" }, body: JSON.stringify(q) });
  const ch: any = await r1.json(); const tos = ch.tos ?? ch.accepts?.[0]?.extra?.tos;
  const r2 = await J(await realFetch(base + "/v1/recommend", { method: "POST", headers: { "content-type": "application/json", "X-Botiny-Internal": "f".repeat(64), "X-Botiny-On-Behalf": "email:acc_0000000000000001", "X-PAYMENT": "mock:forge1:0x" + "ab".repeat(20), "X-TOS-ACCEPT": tos.sha256 }, body: JSON.stringify(q) }));
  assert.equal(r2.status, 200);
  const row = (await pool.query("SELECT publisher_principal FROM requests WHERE request_id=$1", [r2.request_id])).rows[0]; assert.equal(row.publisher_principal, null);
  const o = callerOrigin({ ip: "203.0.113.77", ua: "python-requests/2.31", agent_id: "my-bot" });
  assert.equal(o.net, "203.0.0.0/16"); assert.equal(o.software, "Python"); assert.ok(!JSON.stringify(o).includes("113.77"));
});
