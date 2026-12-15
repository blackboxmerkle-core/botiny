// BE-18: one API key per user (advertiser / publisher), publisher key on agent calls, admin overview at /admin.
import { tosHashOf, DEFAULT_TOS } from "../src/tos";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
process.env.DASHBOARD_PASSWORD = "Test-Pass-0123456789";
process.env.AGENT_KEY_REQUIRED = "0";
const BASIC = { authorization: "Basic " + Buffer.from("admin:Test-Pass-0123456789").toString("base64") };
import { createApp } from "../src/app";
import { pool } from "../src/db";
import { resetTestDb } from "../src/seed";
import { sha256 } from "../src/canonical";
import { _resetRateLimits } from "../src/portal";
import { maskEmail } from "../src/admin-overview";
const TOSH = tosHashOf(DEFAULT_TOS.agent);

let base = "", server: any;
before(async () => { await resetTestDb(); server = createApp().listen(0); base = "http://127.0.0.1:" + (server.address() as AddressInfo).port; });
after(async () => { server.close(); await pool.end(); });
const J = async (r: Response) => { const t = await r.text(); let b: any = {}; try { b = JSON.parse(t); } catch { b = { text: t }; } return { ...b, status: r.status, raw: t }; };
const call = (method: string, p: string, h: Record<string, string> = {}, body?: any) => fetch(base + p, { method, headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...h }, body: body === undefined ? undefined : JSON.stringify(body) }).then(J);
const bearer = (t: string) => ({ authorization: "Bearer " + t });
const nonce = () => "t" + Date.now() + Math.floor(Math.random() * 1e9);

/** An email account (+ optional advertiser) with a live session; roles as the session would carry them. */
async function emailUser(email: string, roles: string[], advertiser = false) {
  const acc = "acc_" + randomBytes(8).toString("hex");
  let adv: string | null = null;
  if (advertiser) { adv = "adv:" + randomBytes(10).toString("hex"); await pool.query("INSERT INTO advertisers(advertiser_id,name,api_key_hash,created_via) VALUES ($1,$2,NULL,'self_serve')", [adv, "Shop " + email]); }
  await pool.query("INSERT INTO portal_accounts(account_id,email,email_norm,password_hash,email_verified_at,advertiser_id) VALUES ($1,$2,$3,'scrypt$x',now(),$4)", [acc, email, email.toLowerCase(), adv]);
  const tok = "bts_" + randomBytes(32).toString("base64url");
  await pool.query("INSERT INTO portal_sessions(token_hash,address,roles,chain_id,expires_at) VALUES ($1,$2,$3,84532,now()+interval '1 hour')", [sha256(tok), "email:" + acc, roles]);
  return { tok, principal: "email:" + acc, adv };
}
let pub: any, advU: any, pubKey = "", advKey = "";

test("API key needs a signed-in session; a publisher gets one bk_pub_ key, shown once, stored as a hash", async () => {
  _resetRateLimits();
  assert.equal((await call("GET", "/v1/me/api-key")).status, 401);
  pub = await emailUser("Pia@Example.com", ["agent_owner"]);
  const g0 = await call("GET", "/v1/me/api-key", bearer(pub.tok)); assert.equal(g0.status, 200); assert.equal(g0.key, null); assert.deepEqual(g0.roles, ["publisher"]);
  const r = await call("POST", "/v1/me/api-key", bearer(pub.tok), {});
  assert.equal(r.status, 201); assert.match(r.api_key, /^bk_pub_[0-9a-f]{48}$/); assert.equal(r.key.role, "publisher"); assert.equal(r.replaced_previous, false);
  pubKey = r.api_key;
  const row = (await pool.query("SELECT * FROM user_api_keys WHERE principal=$1", [pub.principal])).rows[0];
  assert.equal(row.key_hash, sha256(pubKey)); assert.ok(!JSON.stringify(row).includes(pubKey), "plaintext never stored");
  const g = await call("GET", "/v1/me/api-key", bearer(pub.tok)); assert.ok(!g.raw.includes(pubKey), "never shown again"); assert.equal(g.key.key_hint, pubKey.slice(0, 11) + "…" + pubKey.slice(-4));
  // a key cannot manage keys; cookie writes need the CSRF header
  assert.equal((await call("POST", "/v1/me/api-key", bearer(pubKey), {})).status, 401);
  assert.equal((await call("POST", "/v1/me/api-key", { cookie: "botiny_session=" + pub.tok }, {})).status, 403);
});

test("publisher key opens the publisher API only", async () => {
  const me = await call("GET", "/v1/agents/me", bearer(pubKey)); assert.equal(me.status, 200); assert.equal(me.address, pub.principal);
  const viaHeader = await call("GET", "/v1/agents/me", { "X-Botiny-Key": pubKey }); assert.equal(viaHeader.status, 200);
  assert.equal((await call("GET", "/v1/agents/me/earnings", bearer(pubKey))).status, 200);
  const adv = await call("GET", "/v1/advertisers/me", bearer(pubKey)); assert.equal(adv.status, 403); assert.equal(adv.error, "advertiser_key_required");
  assert.equal((await call("GET", "/v1/agents/me", bearer("bk_pub_" + "0".repeat(48)))).status, 401);
  assert.equal((await call("GET", "/v1/auth/session", bearer(pubKey))).status, 401, "a key is not a session");
});

test("regenerating replaces the old key at once (still one key per user); revoke works", async () => {
  _resetRateLimits();
  const r = await call("POST", "/v1/me/api-key", bearer(pub.tok), { role: "publisher" }); assert.equal(r.status, 201); assert.equal(r.replaced_previous, true);
  assert.equal((await call("GET", "/v1/agents/me", bearer(pubKey))).status, 401, "old key dead");
  assert.equal((await call("GET", "/v1/agents/me", bearer(r.api_key))).status, 200);
  assert.equal((await pool.query("SELECT count(*)::int n FROM user_api_keys WHERE principal=$1", [pub.principal])).rows[0].n, 1);
  const d = await call("DELETE", "/v1/me/api-key", bearer(pub.tok)); assert.equal(d.status, 200); assert.equal(d.revoked, true);
  assert.equal((await call("GET", "/v1/agents/me", bearer(r.api_key))).status, 401, "revoked");
  assert.equal((await call("DELETE", "/v1/me/api-key", bearer(pub.tok))).status, 404);
  pubKey = (await call("POST", "/v1/me/api-key", bearer(pub.tok), {})).api_key;
  // a publisher-only session cannot take an advertiser key
  assert.equal((await call("POST", "/v1/me/api-key", bearer(pub.tok), { role: "advertiser" })).error, "role_required");
});

test("advertiser key opens the advertiser API only; a two-role session must choose", async () => {
  _resetRateLimits();
  advU = await emailUser("ada@shop.example", ["agent_owner", "advertiser"], true);
  assert.equal((await call("POST", "/v1/me/api-key", bearer(advU.tok), {})).error, "role_ambiguous");
  const r = await call("POST", "/v1/me/api-key", bearer(advU.tok), { role: "advertiser" });
  assert.equal(r.status, 201); assert.match(r.api_key, /^bk_adv_[0-9a-f]{48}$/); advKey = r.api_key;
  const me = await call("GET", "/v1/advertisers/me", bearer(advKey)); assert.equal(me.status, 200); assert.equal(me.advertiser_id, advU.adv);
  assert.equal((await call("GET", "/v1/advertisers/me/campaigns", bearer(advKey))).status, 200);
  const a = await call("GET", "/v1/agents/me", bearer(advKey)); assert.equal(a.status, 403); assert.ok([a.error, a.code].includes("publisher_key_required"), a.raw);
  // advertiser role without an advertiser account
  const half = await emailUser("half@example.com", ["advertiser"]);
  assert.equal((await call("POST", "/v1/me/api-key", bearer(half.tok), {})).error, "advertiser_account_missing");
});

test("agent calls: a publisher key is REQUIRED, checked before payment, and attributes the search; no loopback exemption", async () => {
  process.env.AGENT_KEY_REQUIRED = "1";   // (npm test sets 0 for the legacy suites; production default is required)
  try {
  const paid = (h: Record<string, string> = {}) => call("POST", "/v1/recommend", { "X-TOS-ACCEPT": TOSH, "X-PAYMENT": "mock:" + nonce(), "X-Agent-Id": "agent-k", ...h }, { query: "x402 payments facilitator", k: 3 });
  const count = async () => (await pool.query("SELECT count(*)::int n FROM requests WHERE agent_id='agent-k'")).rows[0].n;
  const none = await paid(); assert.equal(none.status, 401); assert.equal(none.error, "publisher_key_required");
  assert.equal((await paid({ "X-Botiny-Key": "bk_pub_" + "1".repeat(48) })).error, "publisher_key_invalid");
  assert.equal((await paid({ "X-Botiny-Key": "garbage" })).error, "publisher_key_invalid");
  assert.equal((await paid({ "X-Botiny-Key": advKey })).error, "publisher_key_required");
  assert.equal(await count(), 0, "refused before payment: nothing logged, no nonce used");
  const ok = await paid({ "X-Botiny-Key": pubKey }); assert.equal(ok.status, 200);
  assert.equal((await pool.query("SELECT publisher_principal FROM requests WHERE request_id=$1", [ok.request_id])).rows[0].publisher_principal, pub.principal);
  assert.equal((await paid({ authorization: "Bearer " + pubKey })).status, 200, "Authorization: Bearer bk_pub_ works too");
  assert.equal((await paid({ "X-Botiny-Key": pubKey, "X-PAYMENT": "" })).status, 402, "a valid key does not replace payment");
  assert.equal((await paid({ "x-forwarded-for": "203.0.113.9" })).status, 401);
  const mcp = (h: any) => call("POST", "/mcp", { accept: "application/json, text/event-stream", ...h }, { jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.equal((await mcp({})).status, 401); assert.equal((await mcp({ "X-Botiny-Key": advKey })).status, 403);
  const k = await call("GET", "/v1/me/api-key", bearer(pub.tok)); assert.equal(k.agent_key_required, true); assert.ok(k.key.calls >= 3); assert.ok(k.key.last_used_at);
  } finally { process.env.AGENT_KEY_REQUIRED = "0"; }
});

test("service keys (demo chat, sim agents): issued to a service publisher, written 0600 to an env file, never printed; rotation kills the old key", async () => {
  const { mkdtempSync, readFileSync, statSync, writeFileSync, rmSync } = await import("node:fs"); const { tmpdir } = await import("node:os"); const { join } = await import("node:path");
  const { issueServiceKey } = await import("../src/service-keys");
  const dir = mkdtempSync(join(tmpdir(), "svckey-")), f = join(dir, "x.env"); writeFileSync(f, "KEEP=1\n", { mode: 0o644 });
  const r = await issueServiceKey("demo-chat", f, "DEMO_PUBLISHER_KEY");
  assert.ok(!JSON.stringify(r).includes("bk_pub_" + "") || r.key_hint.includes("…"), "only a hint is returned");
  const txt = readFileSync(f, "utf8"), key = /^DEMO_PUBLISHER_KEY=(bk_pub_[0-9a-f]{48})$/m.exec(txt)![1];
  assert.match(txt, /^KEEP=1$/m); assert.equal(statSync(f).mode & 0o777, 0o600);
  process.env.AGENT_KEY_REQUIRED = "1";
  try {
    const search = (k: string) => call("POST", "/v1/recommend", { "X-Botiny-Key": k, "X-TOS-ACCEPT": TOSH, "X-PAYMENT": "mock:" + nonce(), "X-Agent-Id": "demo-chat" }, { query: "x402 payments facilitator", k: 3 });
    const ok = await search(key); assert.equal(ok.status, 200);
    assert.equal((await pool.query("SELECT publisher_principal FROM requests WHERE request_id=$1", [ok.request_id])).rows[0].publisher_principal, "service:demo-chat");
    assert.equal((await issueServiceKey("demo-chat", f, "DEMO_PUBLISHER_KEY")).replaced, true);
    assert.equal((await search(key)).status, 401, "old service key dead after rotation");
    const key2 = /^DEMO_PUBLISHER_KEY=(\S+)$/m.exec(readFileSync(f, "utf8"))![1]; assert.equal((await search(key2)).status, 200);
    assert.equal((readFileSync(f, "utf8").match(/DEMO_PUBLISHER_KEY=/g) ?? []).length, 1);
  } finally { process.env.AGENT_KEY_REQUIRED = "0"; rmSync(dir, { recursive: true }); }
});

test("/admin: same basic auth as /dashboard; users, roles, calls and finance from the database; nothing secret", async () => {
  assert.equal((await call("GET", "/admin/")).status, 401);
  assert.equal((await call("GET", "/admin/api/overview")).status, 401);
  const redirect = await fetch(base + "/admin", { headers: BASIC, redirect: "manual" }); assert.equal(redirect.status, 301); assert.equal(redirect.headers.get("location"), "/admin/");
  const page = await call("GET", "/admin/", BASIC); assert.equal(page.status, 200); assert.match(page.raw, /Botiny admin/); assert.match(page.raw, /TESTNET/);
  assert.equal((await call("GET", "/dashboard/")).status, 401, "/dashboard still protected");
  assert.equal((await call("GET", "/dashboard/", BASIC)).status, 200, "/dashboard still works");
  const o = await call("GET", "/admin/api/overview", BASIC); assert.equal(o.status, 200); assert.equal(o.testnet, true);
  assert.equal(o.users.total, 3); assert.deepEqual(o.users.by_role, { advertiser: 2, publisher: 1 }, "latest sign-in role wins; the two-role legacy session falls back to records");
  assert.deepEqual(o.users.api_keys.map((k: any) => [k.key, k.n]), [["advertiser", 1], ["publisher", 1]]);
  const reqs = (await pool.query("SELECT count(*)::int n FROM requests")).rows[0].n;
  assert.equal(o.calls.searches.total, reqs); assert.ok(o.calls.searches.with_publisher_key >= 3); assert.equal(o.calls.daily.length, 14);
  const settled = (await pool.query("SELECT coalesce(sum(payment_amount_atomic),0)::int s FROM requests WHERE payment_method='per_query' AND payment_status='settled'")).rows[0].s;
  assert.equal(o.finance.all.query_fees_settled, settled);
  assert.match(o.finance.network, /TESTNET/);
  assert.ok("advertiser_prepaid_outstanding" in o.finance.balances && o.finance.publisher_earnings);
  for (const bad of [pubKey, advKey, "bk_pub_", "bk_adv_", "scrypt$", "Pia@Example.com", "ada@shop.example", "203.0.113.9", "key_hash", "password", "ip_hash"]) assert.ok(!o.raw.includes(bad), "overview leaks " + bad);
  assert.ok(o.raw.includes(maskEmail("ada@shop.example")!));
  assert.equal(maskEmail("ada@shop.example"), "a***@shop.example");
});
