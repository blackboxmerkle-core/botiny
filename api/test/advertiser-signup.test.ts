import { tosHashOf, DEFAULT_TOS } from "../src/tos";
const TOSH = tosHashOf(DEFAULT_TOS.agent);
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
process.env.DASHBOARD_PASSWORD = "Test-Pass-0123456789";
delete process.env.PUBLIC_BASE_URL;
process.env.WALLET_SIGNIN = "legacy";   // these suites exercise wallet-session scoping kept for legacy sessions (wallet sign-in is retired by default, BE-17)
process.env.SELF_SERVE_SIGNUP_WALLET = "50"; process.env.SELF_SERVE_LISTING_WALLET = "50";
import { createApp } from "../src/app";
import { pool } from "../src/db";
import { resetTestDb } from "../src/seed";
import { currentTos } from "../src/tos";
import { _resetRateLimits } from "../src/portal";
import { signupMessage, _setListingChecker, limits } from "../src/advertiser-signup";
import { _setContractSigVerifier } from "../src/sigverify";
import { createSiweMessage } from "viem/siwe";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";

const w1 = privateKeyToAccount(generatePrivateKey()), w2 = privateKeyToAccount(generatePrivateKey());
let base = "", host = "", server: any, n = 0;
before(async () => { await resetTestDb(); server = createApp().listen(0); const port = (server.address() as AddressInfo).port; base = `http://127.0.0.1:${port}`; host = `127.0.0.1:${port}`; });
after(async () => { server.close(); await pool.end(); });
const J = async (r: Response) => { const t = await r.text(); let b: any = {}; try { b = JSON.parse(t); } catch { b = { text: t }; } return { ...b, status: r.status, headers: r.headers }; };
const get = (p: string, tok?: string) => fetch(base + p, { headers: tok ? { authorization: "Bearer " + tok } : {} }).then(J);
const post = (p: string, body: any, tok?: string, extra: any = {}) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...(tok ? { authorization: "Bearer " + tok } : {}), ...extra }, body: JSON.stringify(body) }).then(J);
async function signIn(acct: any, roles = ["advertiser"]) {
  const { nonce } = await get("/v1/auth/siwe/nonce");
  const message = createSiweMessage({ domain: host, address: acct.address, statement: "Sign in to Botiny (testnet).", uri: `http://${host}`, version: "1", chainId: 84532, nonce, issuedAt: new Date(), resources: roles.map(r => `botiny:role:${r}`) });
  return post("/v1/auth/siwe/verify", { message, signature: await acct.signMessage({ message }) });
}
async function acceptance(acct: any, over: any = {}) {
  const tos = await currentTos("advertiser"), issued_at = over.issued_at ?? new Date().toISOString();
  const message = signupMessage(acct.address, { version: tos.version, sha256: over.sha ?? tos.sha256 }, issued_at);
  return { tos_sha256: over.sha ?? tos.sha256, issued_at, signature: await (over.signer ?? acct).signMessage({ message }) };
}
const stub = (urls: Record<string, any> = {}) => _setListingChecker(async (url, h2) => { if (urls[h2]) throw urls[h2]; return { title: "Stub Site " + h2, description: "A real website used by the advertiser sign-up tests." }; });
const topup = (tok: string, amt: number) => post(`/v1/advertisers/me/topup?amount_atomic=${amt}`, {}, tok, { "X-PAYMENT": `mock:t${Date.now()}${n++}`, "X-TOS-ACCEPT": tosHashOfAdv });
let tosHashOfAdv = "";
const rec = (query: string) => fetch(base + "/v1/recommend", { method: "POST", headers: { "content-type": "application/json", "X-TOS-ACCEPT": TOSH, "X-PAYMENT": `mock:r${Date.now()}${n++}` }, body: JSON.stringify({ query, k: 5 }) }).then(J);

test("sign-up info is public and states ToS, minimum prepay and the message to sign", async () => {
  const i = await get("/v1/advertisers/signup"); assert.equal(i.status, 200);
  tosHashOfAdv = i.tos.sha256; assert.equal(i.tos.kind, "advertiser"); assert.equal(i.min_prepay_atomic, limits().min_prepay_atomic);
  assert.match(i.message_template, /Botiny advertiser sign-up/); assert.ok(!("listing_kinds" in i)); assert.ok(i.categories.some((c: any) => c.id === "travel") && i.categories.some((c: any) => c.id === "software") && i.categories.length >= 20);
});

test("self-serve sign-up: wallet session + signed ToS acceptance creates the advertiser with no API key; idempotent; roles updated", async () => {
  _resetRateLimits();
  assert.equal((await post("/v1/advertisers/signup", {})).status, 401, "needs a session");
  const s = await signIn(w1, ["agent_owner"]); assert.deepEqual(s.roles, ["agent_owner"]);
  const tok = s.session_token;
  assert.equal((await get("/v1/advertisers/me", tok)).error, "advertiser_auth_required", "no advertiser yet");
  const t = await currentTos("advertiser");
  assert.equal((await post("/v1/advertisers/signup", await acceptance(w1, { sha: "0x" + "ab".repeat(32) }), tok)).error, "tos_stale");
  assert.equal((await post("/v1/advertisers/signup", await acceptance(w1, { issued_at: new Date(Date.now() - 3_600_000).toISOString() }), tok)).error, "validation");
  assert.equal((await post("/v1/advertisers/signup", await acceptance(w1, { signer: w2 }), tok)).error, "bad_signature", "another wallet's signature");
  assert.equal((await post("/v1/advertisers/signup", { ...(await acceptance(w1)), signature: "0x12" }, tok)).error, "bad_signature");
  const ok = await post("/v1/advertisers/signup", { ...(await acceptance(w1)), name: "Acme Tools" }, tok);
  assert.equal(ok.status, 201); assert.equal(ok.created, true); assert.equal(ok.api_key, null); assert.match(ok.advertiser_id, /^adv:[0-9a-f]{20}$/);
  assert.ok(ok.roles.includes("advertiser")); assert.equal(ok.tos.version, t.version);
  const row = (await pool.query("SELECT created_via, wallet, api_key_hash, name FROM advertisers WHERE advertiser_id=$1", [ok.advertiser_id])).rows[0];
  assert.deepEqual(row, { created_via: "self_serve", wallet: w1.address.toLowerCase(), api_key_hash: null, name: "Acme Tools" });
  const acc = (await pool.query("SELECT tos_version, tos_hash, signature FROM advertiser_tos_acceptances WHERE advertiser_id=$1", [ok.advertiser_id])).rows;
  assert.equal(acc.length, 1); assert.equal(acc[0].tos_hash, t.sha256); assert.equal(acc[0].tos_version, t.version);
  const again = await post("/v1/advertisers/signup", await acceptance(w1), tok); assert.equal(again.status, 200); assert.equal(again.created, false); assert.equal(again.advertiser_id, ok.advertiser_id);
  const me = await get("/v1/advertisers/me", tok); assert.equal(me.status, 200); assert.equal(me.advertiser_id, ok.advertiser_id); assert.equal(me.created_via, "self_serve");
  // the wallet signs in again later asking for the advertiser role: no API key needed
  const s2 = await signIn(w1); assert.deepEqual(s2.roles, ["advertiser"]); assert.equal(s2.advertiser_id, ok.advertiser_id);
  assert.equal((await get("/v1/advertisers/me/campaigns", s2.session_token)).status, 200);
  // no orphaning: a key-less advertiser cannot be unlinked
  const un = await fetch(base + "/v1/advertisers/me/link", { method: "DELETE", headers: { authorization: "Bearer " + s2.session_token, "X-Botiny-Client": "t" } }).then(J); assert.equal(un.error, "self_serve_no_unlink");
  assert.equal((await pool.query("SELECT count(*)::int n FROM admin_audit WHERE action='advertiser_self_signup'")).rows[0].n, 1);
});

test("sign-up abuse limits: per-wallet and per-IP rate limits", async () => {
  _resetRateLimits();
  const s = await signIn(w2, ["agent_owner"]);
  process.env.SELF_SERVE_SIGNUP_WALLET = "5"; const L = limits(); let last: any;
  for (let i = 0; i <= L.signup_per_wallet_hour; i++) last = await post("/v1/advertisers/signup", { tos_sha256: tosHashOfAdv, issued_at: new Date().toISOString(), signature: "0x" + "00".repeat(65) }, s.session_token);
  assert.equal(last.status, 429); assert.equal(last.error, "rate_limited"); assert.ok(last.headers.get("retry-after"));
  process.env.SELF_SERVE_SIGNUP_WALLET = "50"; _resetRateLimits();
});

test("own listing: validated URL, duplicate/robots/unreachable refused, per-advertiser cap, ownership enforced", async () => {
  _resetRateLimits(); stub({ "blocked.test-site.org": Object.assign(new Error("robots.txt at that host disallows automated access to this URL; listing refused"), { status: 422, code: "robots_disallowed" }) });
  const s = await signIn(w1); const tok = s.session_token;
  assert.equal((await post("/v1/advertisers/me/listings", { url: "http://localhost/x", category: "travel" }, tok)).error, "validation");
  assert.equal((await post("/v1/advertisers/me/listings", { url: "ftp://a.org/x", category: "travel" }, tok)).error, "validation");
  assert.equal((await post("/v1/advertisers/me/listings", { url: "https://10.0.0.1/x", category: "travel" }, tok)).error, "validation");
  assert.equal((await post("/v1/advertisers/me/listings", { url: "https://ok.org", category: "travel", kind: "weird" }, tok)).error, "validation");
  assert.equal((await post("/v1/advertisers/me/listings", { url: "https://ok.org" }, tok)).field, "category", "category is required");
  assert.equal((await post("/v1/advertisers/me/listings", { url: "https://ok.org", category: "mcp_server" }, tok)).field, "category", "must be one of the general categories");
  assert.equal((await post("/v1/advertisers/me/listings", { url: "https://blocked.test-site.org/", category: "travel", name: "x" }, tok)).error, "robots_disallowed");
  const a = await post("/v1/advertisers/me/listings", { url: "https://alpha.acme-tools.org/", category: "software", name: "Alpha vector store", description: "Vector database hosting for agents with fast semantic search", tags: ["Vector", "database"] }, tok);
  assert.equal(a.status, 201); assert.equal(a.name, "Alpha vector store"); assert.equal(a.category, "software"); assert.deepEqual(a.tags, ["software", "vector", "database"]); assert.equal(a.kind, undefined); assert.equal((await pool.query("SELECT kind, category FROM listings WHERE listing_id=$1", [a.listing_id])).rows[0].kind, "site"); assert.equal(a.provider_id, (await get("/v1/advertisers/me", tok)).advertiser_id);
  const dup = await post("/v1/advertisers/me/listings", { url: "https://alpha.acme-tools.org", category: "travel" }, tok); assert.equal(dup.status, 409); assert.equal(dup.error, "duplicate"); assert.equal(dup.listing_id, a.listing_id);
  const L = limits();
  _resetRateLimits();
  for (let i = 1; i < L.max_listings; i++) assert.equal((await post("/v1/advertisers/me/listings", { url: `https://site${i}.acme-tools.org/`, category: "business" }, tok)).status, 201);
  assert.equal((await post("/v1/advertisers/me/listings", { url: "https://one-too-many.acme-tools.org/", category: "travel" }, tok)).error, "listing_limit");
  // another self-serve advertiser can neither bid on it nor list the same URL
  _resetRateLimits();
  const s2 = await signIn(w2, ["agent_owner"]); await post("/v1/advertisers/signup", await acceptance(w2), s2.session_token);
  const t2 = (await signIn(w2)).session_token;
  assert.equal((await post("/v1/advertisers/me/campaigns", { listing_id: a.listing_id, bid_atomic: 100, dry_run: true }, t2)).status, 403);
  assert.equal((await post("/v1/advertisers/me/listings", { url: "https://alpha.acme-tools.org/", category: "travel" }, t2)).error, "duplicate");
  process.env.SELF_SERVE_LISTING_WALLET = "1"; _resetRateLimits();
  assert.equal((await post("/v1/advertisers/me/listings", { url: "https://x1.other-co.org/", category: "travel" }, t2)).status, 201);
  assert.equal((await post("/v1/advertisers/me/listings", { url: "https://x2.other-co.org/", category: "travel" }, t2)).error, "rate_limited", "per-wallet listing limit");
  process.env.SELF_SERVE_LISTING_WALLET = "50"; _resetRateLimits();
  // listing is in the catalogue (organic result)
  const r = await rec("vector database hosting semantic search"); assert.ok(r.response.results.some((x: any) => x.listing_id === a.listing_id), "new listing is searchable");
});

test("prepay minimum + rate limits, spend cap pauses the campaign, dashboard data (balance, impressions, spend, settle tx)", async () => {
  _resetRateLimits(); stub();
  const tok = (await signIn(w1)).session_token, min = limits().min_prepay_atomic;
  assert.equal((await topup(tok, min - 1)).error, "below_min_prepay");
  const t = await topup(tok, min); assert.equal(t.status, 200); assert.equal(t.credited_atomic, min); assert.equal(t.balance_atomic, min);
  const camps = (await get("/v1/advertisers/me/campaigns?all=1", tok)).campaigns; const lid = camps.find((c: any) => /alpha/.test(c.address)).listing_id;
  const cost = (await get("/v1/pricing/impression-base")).fixed_cpi_atomic;
  assert.equal((await post("/v1/advertisers/me/campaigns", { listing_id: lid, bid_atomic: 100, spend_cap_atomic: 1, dry_run: true }, tok)).error, "validation", "cap below one impression");
  const launched = await post("/v1/advertisers/me/campaigns", { listing_id: lid, bid_atomic: 100, spend_cap_atomic: (cost + 100) * 2 }, tok);
  assert.equal(launched.status, 201); assert.equal(launched.campaign.state, "active");
  let sponsored = 0;
  for (let i = 0; i < 6; i++) { const r = await rec("vector database hosting semantic search"); if (r.response.results.some((x: any) => x.listing_id === lid && x.sponsored)) sponsored++; }
  assert.equal(sponsored, 2, "cap = two impressions");
  const after = (await get("/v1/advertisers/me/campaigns?all=1", tok)).campaigns.find((c: any) => c.listing_id === lid);
  assert.equal(after.state, "paused"); assert.equal(after.spend_cap.spend_cap_atomic, (cost + 100) * 2); assert.ok(after.spend_cap.reached_at); assert.equal(after.spend_30d_atomic, (cost + 100) * 2);
  assert.equal((await pool.query("SELECT set_by FROM listing_bid_events WHERE listing_id=$1 ORDER BY seq DESC LIMIT 1", [lid])).rows[0].set_by, "spend_cap");
  const me = await get("/v1/advertisers/me", tok); assert.equal(me.spend_atomic, (cost + 100) * 2); assert.equal(me.balance_atomic, min - (cost + 100) * 2);
  assert.ok(me.ledger.some((l: any) => l.kind === "topup_x402"));
  // raising the cap and unpausing restarts a fresh window
  assert.equal((await post("/v1/advertisers/me/campaigns", { listing_id: lid, bid_atomic: 100, spend_cap_atomic: null }, tok)).status, 201);
  // per-wallet top-up rate limit (checked before any payment is taken)
  process.env.SELF_SERVE_TOPUP_WALLET = "2"; _resetRateLimits();
  assert.equal((await topup(tok, min)).status, 200); assert.equal((await topup(tok, min)).status, 200);
  const lim = await topup(tok, min); assert.equal(lim.status, 429); assert.equal(lim.error, "rate_limited"); assert.ok(lim.headers.get("retry-after"));
  delete process.env.SELF_SERVE_TOPUP_WALLET; _resetRateLimits();
});

test("API-key advertisers are unaffected: no minimum beyond the legacy range, key still works", async () => {
  _resetRateLimits();
  const a = await fetch(base + "/dashboard/api/admin/advertisers", { method: "POST", headers: { "content-type": "application/json", authorization: "Basic " + Buffer.from("admin:Test-Pass-0123456789").toString("base64") }, body: JSON.stringify({ advertiser_id: "adv:legacy", name: "Legacy" }) }).then(J);
  assert.match(a.api_key, /^adv_/);
  const t = await topup(a.api_key, 1000); assert.equal(t.status, 200);
  assert.equal((await get("/v1/advertisers/me", a.api_key)).created_via, "api_key");
});

test("category feeds relevance: a travel advertiser's listing matches a travel query; editing the category supersedes the listing and carries bid and cap", async () => {
  _resetRateLimits(); _setListingChecker(async () => ({})); stub();
  const w3 = privateKeyToAccount(generatePrivateKey());
  await post("/v1/advertisers/signup", await acceptance(w3), (await signIn(w3, ["agent_owner"])).session_token);
  const tok = (await signIn(w3)).session_token;
  const hotel = await post("/v1/advertisers/me/listings", { url: `https://harbourview-${Date.now()}.test-site.org/`, category: "travel", name: "Harbour View Hotel", description: "Seafront boutique hotel with sea view rooms, breakfast and a short walk to the old town", tags: ["hotel", "seaside"] }, tok);
  assert.equal(hotel.status, 201); assert.equal(hotel.category, "travel");
  assert.equal((await pool.query("SELECT category FROM listings WHERE listing_id=$1", [hotel.listing_id])).rows[0].category, "travel");
  const r = await rec("travel seaside hotel with breakfast near the old town"); assert.ok(r.response.results.some((x: any) => x.listing_id === hotel.listing_id), "matches the travel query");
  assert.ok(!r.response.results.some((x: any) => "category" in x), "category is not part of the hashed response");
  // fund + launch with a cap, then change the category
  const tu = await topup(tok, limits().min_prepay_atomic); assert.equal(tu.status, 200);
  assert.equal((await post("/v1/advertisers/me/campaigns", { listing_id: hotel.listing_id, bid_atomic: 100, spend_cap_atomic: 5000 }, tok)).status, 201);
  assert.equal((await fetch(`${base}/v1/advertisers/me/listings/${hotel.listing_id}`, { method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer " + tok }, body: JSON.stringify({ category: "pets" }) }).then(J)).status, 200);
  const ed = (await pool.query("SELECT listing_id FROM listings WHERE supersedes=$1", [hotel.listing_id])).rows[0].listing_id;
  const camps = (await get("/v1/advertisers/me/campaigns?all=1", tok)).campaigns;
  assert.ok(!camps.some((c: any) => c.listing_id === hotel.listing_id), "old version is gone from the campaign list");
  const c2 = camps.find((c: any) => c.listing_id === ed); assert.equal(c2.category, "pets"); assert.equal(c2.bid_atomic, 100); assert.equal(c2.spend_cap.spend_cap_atomic, 5000); assert.equal(c2.state, "active");
  assert.equal((await fetch(`${base}/v1/advertisers/me/listings/${ed}`, { method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer " + tok }, body: JSON.stringify({ category: "mcp" }) }).then(J)).field, "category");
  assert.equal((await fetch(`${base}/v1/advertisers/me/listings/${hotel.listing_id}`, { method: "PUT", headers: { "content-type": "application/json", authorization: "Bearer " + tok }, body: JSON.stringify({ category: "food" }) }).then(J)).status, 404, "superseded version can no longer be edited");
  assert.equal((await get("/v1/categories")).categories.length, (await get("/v1/advertisers/signup")).categories.length);
});

test("smart-contract wallet: signs in and accepts the ToS through the on-chain (ERC-1271/6492) check", async () => {
  const sw = privateKeyToAccount(generatePrivateKey()), blob = "0x" + "44".repeat(120);
  try {
    const { nonce } = await get("/v1/auth/siwe/nonce");
    const message = createSiweMessage({ domain: host, address: sw.address, statement: "Sign in to Botiny (testnet).", uri: `http://${host}`, version: "1", chainId: 84532, nonce, issuedAt: new Date(), resources: ["botiny:role:advertiser"] });
    const tos = await currentTos("advertiser"), issued_at = new Date().toISOString(), tosMsg = signupMessage(sw.address, { version: tos.version, sha256: tos.sha256 }, issued_at);
    _setContractSigVerifier(async a => a.address.toLowerCase() === sw.address.toLowerCase() && a.signature === blob && (a.message === message || a.message === tosMsg));
    const s = await post("/v1/auth/siwe/verify", { message, signature: blob }); assert.equal(s.status, 200);
    assert.equal((await post("/v1/advertisers/signup", { tos_sha256: tos.sha256, issued_at, signature: "0x" + "55".repeat(120) }, s.session_token)).error, "bad_signature");
    const ok = await post("/v1/advertisers/signup", { tos_sha256: tos.sha256, issued_at, signature: blob, name: "Smart Wallet Co" }, s.session_token);
    assert.equal(ok.status, 201); assert.equal(ok.created, true); assert.equal(ok.wallet, sw.address.toLowerCase());
  } finally { _setContractSigVerifier(null); }
});
