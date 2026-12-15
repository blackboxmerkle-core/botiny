// BE-17: email-only sign-in with one chosen role per session, and ONE SIWE-proven wallet stored against the email account.
import { tosHashOf, DEFAULT_TOS } from "../src/tos";
const TOSH = tosHashOf(DEFAULT_TOS.agent);
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
process.env.DASHBOARD_PASSWORD = "Test-Pass-0123456789";
delete process.env.PUBLIC_BASE_URL; delete process.env.WALLET_SIGNIN;
import { createApp } from "../src/app";
import { pool } from "../src/db";
import { resetTestDb } from "../src/seed";
import { _resetRateLimits } from "../src/portal";
import { hashPassword } from "../src/email-auth";
import { createSiweMessage } from "viem/siwe";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { ensureSources } from "../../crawler/src/sources";

const W1 = privateKeyToAccount(generatePrivateKey()), W2 = privateKeyToAccount(generatePrivateKey()), LEG = privateKeyToAccount(generatePrivateKey()), EXTRA = privateKeyToAccount(generatePrivateKey());
let base = "", host = "", server: any, n = 0;
before(async () => { await resetTestDb(); await ensureSources(); server = createApp().listen(0); const port = (server.address() as AddressInfo).port; base = `http://127.0.0.1:${port}`; host = `127.0.0.1:${port}`; });
after(async () => { server.close(); await pool.end(); });
const J = async (r: Response) => { const t = await r.text(); let b: any = {}; try { b = JSON.parse(t); } catch { b = { text: t }; } return { ...b, status: r.status }; };
const C = { "X-Botiny-Client": "test" };
const get = (p: string, tok?: string) => fetch(base + p, { headers: tok ? { authorization: "Bearer " + tok } : {} }).then(J);
const post = (p: string, body: any, tok?: string) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...C, ...(tok ? { authorization: "Bearer " + tok } : {}) }, body: JSON.stringify(body) }).then(J);
const PW = "correct horse battery 9";
async function account(email: string) {
  const id = "acc_" + (++n).toString(16).padStart(16, "0");
  await pool.query("INSERT INTO portal_accounts(account_id,email,email_norm,password_hash,email_verified_at) VALUES ($1,$2,$3,$4,now())", [id, email, email.toLowerCase(), await hashPassword(PW)]);
  return id;
}
const login = (email: string, role?: string) => post("/v1/auth/email/login", { email, password: PW, ...(role ? { role } : {}) });
async function linkMsg(acct: any, accountId: string, o: { resources?: string[]; address?: string } = {}) {
  const nonce = (await get("/v1/auth/siwe/nonce")).nonce;
  const message = createSiweMessage({ domain: host, address: (o.address ?? acct.address) as any, statement: "Connect this wallet to my Botiny account (testnet).", uri: `http://${host}`, version: "1",
    chainId: 84532, nonce, issuedAt: new Date(), resources: o.resources ?? ["botiny:account:" + accountId] });
  return { message, signature: await acct.signMessage({ message }) };
}
const rec = (payer: string) => fetch(base + "/v1/recommend", { method: "POST", headers: { "content-type": "application/json", "X-TOS-ACCEPT": TOSH,
  "X-PAYMENT": `mock:em${Date.now()}${n++}:${payer}`, "X-Agent-Id": "agent-em" }, body: JSON.stringify({ query: "vector database MCP server", k: 3 }) }).then(J);

test("wallet sign-in is retired: /v1/auth/siwe/verify answers 410 and creates no session", async () => {
  const m = await linkMsg(W1, "acc_x", { resources: ["botiny:role:agent_owner"] });
  const r = await post("/v1/auth/siwe/verify", m);
  assert.equal(r.status, 410); assert.equal(r.error, "wallet_signin_retired");
  assert.equal((await pool.query("SELECT count(*)::int c FROM portal_sessions")).rows[0].c, 0);
});

test("email sign-in must choose exactly one role: advertiser or publisher; nothing is defaulted", async () => {
  _resetRateLimits(); await account("pia@example.com");
  for (const role of [undefined, "", "admin", "both"]) { const r = await login("pia@example.com", role); assert.equal(r.status, 400); assert.equal(r.error, "role_required"); assert.equal(r.field, "role"); }
  const pub = await login("pia@example.com", "publisher"); assert.equal(pub.status, 200); assert.deepEqual(pub.roles, ["agent_owner"]); assert.equal(pub.role_label, "publisher");
  const adv = await login("pia@example.com", "advertiser"); assert.deepEqual(adv.roles, ["advertiser"]); assert.equal(adv.advertiser_signup_required, true);
  assert.deepEqual(adv.roles, (await get("/v1/auth/session", adv.session_token)).roles);
  assert.equal((await login("pia@example.com", "agent_owner")).role_label, "publisher", "the internal name is accepted as an alias");
  // role separation: each session only opens its own dashboard's API
  assert.equal((await get("/v1/agents/me", pub.session_token)).status, 200);
  const no = await get("/v1/agents/me", adv.session_token); assert.equal(no.status, 403); assert.equal(no.error, "wrong_role"); assert.match(no.message, /sign in as publisher/);
  const ea = await get("/v1/agents/me/earnings", adv.session_token); assert.equal(ea.error, "wrong_role", JSON.stringify(ea));
  assert.equal((await get("/v1/advertisers/me", pub.session_token)).error, "advertiser_auth_required");
  // verify and reset links also start a session, so they need the role too
  assert.equal((await post("/v1/auth/email/verify", { token: "x".repeat(43), password: PW })).error, "role_required");
  assert.equal((await post("/v1/auth/email/reset", { token: "x".repeat(43), password: PW })).error, "role_required");
});

test("connect a wallet: SIWE-proven, stored once against the email account; dashboard data comes from the stored wallet", async () => {
  _resetRateLimits(); const acc = await account("ana@example.com");
  const tok = (await login("ana@example.com", "publisher")).session_token;
  assert.equal((await get("/v1/auth/session", tok)).wallet, null);
  assert.equal((await post("/v1/account/wallet", await linkMsg(W1, acc, { resources: ["botiny:role:agent_owner"] }), tok)).error, "link_resource_missing");
  assert.equal((await post("/v1/account/wallet", await linkMsg(W1, "acc_ffffffffffffffff"), tok)).error, "link_resource_missing", "a proof made for another account is refused");
  const forged = await linkMsg(W2, acc, { address: W1.address }); assert.equal((await post("/v1/account/wallet", forged, tok)).error, "bad_signature", "cannot attach a wallet you do not control");
  assert.equal((await post("/v1/account/wallet", await linkMsg(W1, acc))).status, 401, "needs a session");
  const ok = await post("/v1/account/wallet", await linkMsg(W1, acc), tok);
  assert.equal(ok.status, 201); assert.equal(ok.wallet, W1.address.toLowerCase());
  const row = (await pool.query("SELECT wallet, wallet_link_message, wallet_link_signature FROM portal_accounts WHERE account_id=$1", [acc])).rows[0];
  assert.equal(row.wallet, W1.address.toLowerCase()); assert.match(row.wallet_link_message, /botiny:account:acc_/); assert.match(row.wallet_link_signature, /^0x/);
  const s = await get("/v1/auth/session", tok); assert.equal(s.wallet, W1.address.toLowerCase()); assert.equal(s.role, "agent_owner");
  // a later sign-in sees the stored wallet straight away
  assert.equal((await login("ana@example.com", "advertiser")).wallet, W1.address.toLowerCase());
  // same wallet again: unchanged; a different wallet: refused, stored wallet NOT switched
  assert.equal((await post("/v1/account/wallet", await linkMsg(W1, acc), tok)).unchanged, true);
  const sw = await post("/v1/account/wallet", await linkMsg(W2, acc), tok); assert.equal(sw.status, 409); assert.equal(sw.error, "wallet_already_set");
  assert.equal((await get("/v1/auth/session", tok)).wallet, W1.address.toLowerCase());
  // another account cannot take the same wallet
  const acc2 = await account("bo@example.com"); const tok2 = (await login("bo@example.com", "publisher")).session_token;
  assert.equal((await post("/v1/account/wallet", await linkMsg(W1, acc2), tok2)).error, "wallet_linked_elsewhere");
  // only one wallet per account: the old extra-wallet route is closed for email accounts
  assert.equal((await post("/v1/agents/me/wallets", { siwe_message: "x", signature: "0x" }, tok)).error, "one_wallet_per_account");
  // data: requests paid by the stored wallet appear; requests paid by an unrelated wallet do not
  assert.equal((await rec(W1.address)).status, 200); assert.equal((await rec(W2.address)).status, 200);
  const me = await get("/v1/agents/me", tok);
  assert.deepEqual(me.wallets, [W1.address.toLowerCase()]); assert.equal(me.agents.length, 1); assert.equal(me.agents[0].agent_id, "agent-em"); assert.equal(me.totals.queries_30d, 1);
  assert.equal((await get("/v1/agents/me", tok2)).agents.length, 0);
  const audit = (await pool.query("SELECT count(*)::int c FROM admin_audit WHERE action='account_wallet_link'")).rows[0].c; assert.equal(audit, 1);
});

test("former wallet-only account: linking its wallet (signature) to a confirmed email account adopts its advertiser and extra wallets", async () => {
  _resetRateLimits();
  const leg = LEG.address.toLowerCase(), extra = EXTRA.address.toLowerCase();
  await pool.query("INSERT INTO advertisers(advertiser_id,name,api_key_hash,created_via,wallet) VALUES ('adv:legacy0000000000001','Legacy Co',NULL,'self_serve',$1)", [leg]);
  await pool.query("INSERT INTO advertiser_wallets(address,advertiser_id) VALUES ($1,'adv:legacy0000000000001')", [leg]);
  await pool.query("INSERT INTO agent_owner_wallets(wallet,owner_address) VALUES ($1,$2)", [extra, leg]);
  const acc = await account("legacy@example.com");
  const adv0 = await login("legacy@example.com", "advertiser"); assert.equal(adv0.advertiser_signup_required, true);
  const r = await post("/v1/account/wallet", await linkMsg(LEG, acc), adv0.session_token);
  assert.equal(r.status, 201); assert.equal(r.adopted.advertiser_id, "adv:legacy0000000000001"); assert.deepEqual(r.adopted.linked_wallets, [extra]);
  const me = await get("/v1/advertisers/me", adv0.session_token); assert.equal(me.status, 200); assert.equal(me.advertiser_id, "adv:legacy0000000000001");
  const pub = (await login("legacy@example.com", "publisher")).session_token;
  assert.deepEqual((await get("/v1/agents/me", pub)).wallets, [leg, extra]);
  assert.equal((await get("/v1/advertisers/me", pub)).error, "advertiser_auth_required", "still role-scoped after adoption");
  // conflict: an account that already has its own advertiser cannot swallow another one
  const W3 = privateKeyToAccount(generatePrivateKey()), w3 = W3.address.toLowerCase();
  await pool.query("INSERT INTO advertisers(advertiser_id,name,api_key_hash,created_via,wallet) VALUES ('adv:legacy0000000000002','Other Co',NULL,'self_serve',$1)", [w3]);
  await pool.query("INSERT INTO advertiser_wallets(address,advertiser_id) VALUES ($1,'adv:legacy0000000000002')", [w3]);
  await pool.query("INSERT INTO advertisers(advertiser_id,name,api_key_hash,created_via) VALUES ('adv:emailowned00000000001','Mine',NULL,'self_serve')");
  const acc3 = await account("has-adv@example.com"); await pool.query("UPDATE portal_accounts SET advertiser_id='adv:emailowned00000000001' WHERE account_id=$1", [acc3]);
  const t3 = (await login("has-adv@example.com", "advertiser")).session_token;
  const c = await post("/v1/account/wallet", await linkMsg(W3, acc3), t3); assert.equal(c.status, 409); assert.equal(c.error, "advertiser_conflict");
  assert.equal((await pool.query("SELECT wallet FROM portal_accounts WHERE account_id=$1", [acc3])).rows[0].wallet, null, "nothing stored on conflict");
});
