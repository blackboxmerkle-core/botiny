import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
process.env.DASHBOARD_PASSWORD = "Test-Pass-0123456789";
delete process.env.PUBLIC_BASE_URL; delete process.env.RESEND_API_KEY; delete process.env.EMAIL_FROM; delete process.env.EMAIL_TEST_MODE;
import { createApp } from "../src/app";
import { pool } from "../src/db";
import { resetTestDb } from "../src/seed";
import { currentTos } from "../src/tos";
import { _resetRateLimits } from "../src/portal";
import { _setMailer, emailMode, hashPassword, verifyPassword, type Mail } from "../src/email-auth";
import { _setListingChecker } from "../src/advertiser-signup";

let base = "", server: any;
const mails: Mail[] = [];
before(async () => { await resetTestDb(); server = createApp().listen(0); base = "http://127.0.0.1:" + (server.address() as AddressInfo).port; });
after(async () => { _setMailer(null); server.close(); await pool.end(); });
const J = async (r: Response) => { const t = await r.text(); let b: any = {}; try { b = JSON.parse(t); } catch { b = { text: t }; } return { ...b, status: r.status, headers: r.headers }; };
const get = (p: string, tok?: string) => fetch(base + p, { headers: tok ? { authorization: "Bearer " + tok } : {} }).then(J);
const post = (p: string, body: any, tok?: string, hdr: any = { "X-Botiny-Client": "test" }) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...(tok ? { authorization: "Bearer " + tok } : {}), ...hdr }, body: JSON.stringify(body) }).then(J);
const tokenOf = (m: Mail) => /#(?:verify|reset)=([A-Za-z0-9_-]+)$/.exec(m.link ?? "")![1];
const PW = "correct horse battery 9";

test("passwords: scrypt hash round-trip, wrong password fails, salted", async () => {
  const a = await hashPassword(PW), b = await hashPassword(PW);
  assert.match(a, /^scrypt\$16384\$8\$1\$/); assert.notEqual(a, b);
  assert.equal(await verifyPassword(PW, a), true); assert.equal(await verifyPassword(PW + "x", a), false); assert.equal(await verifyPassword(PW, "garbage"), false);
});

test("email sign-up is off without a sender; test mode is labelled; a real sender wins over test mode", async () => {
  _resetRateLimits();
  assert.equal(emailMode(), "disabled");
  const c = await get("/v1/auth/email/config"); assert.equal(c.enabled, false);
  assert.equal((await post("/v1/auth/email/signup", { email: "a@example.com", password: PW })).error, "email_disabled");
  process.env.EMAIL_TEST_MODE = "1"; const t = await get("/v1/auth/email/config"); assert.equal(t.test_mode, true); assert.match(t.notice, /no email is sent/i);
  process.env.RESEND_API_KEY = "x"; process.env.EMAIL_FROM = "Botiny <no-reply@example.com>"; assert.equal(emailMode(), "resend");
  delete process.env.RESEND_API_KEY; delete process.env.EMAIL_FROM; delete process.env.EMAIL_TEST_MODE;
  _setMailer(async m => { mails.push(m); });
});

test("sign-up: CSRF header, validation, generic answer, verify link, no sign-in before verification", async () => {
  _resetRateLimits();
  assert.equal((await post("/v1/auth/email/signup", { email: "ana@example.com", password: PW }, undefined, {})).status, 403, "needs X-Botiny-Client");
  assert.equal((await post("/v1/auth/email/signup", { email: "not-an-email", password: PW })).field, "email");
  assert.equal((await post("/v1/auth/email/signup", { email: "ana@example.com", password: "short" })).error, "weak_password");
  assert.equal((await post("/v1/auth/email/signup", { email: "ana@example.com", password: "ana@example.com" })).error, "weak_password");
  const s = await post("/v1/auth/email/signup", { email: "Ana@Example.com", password: PW });
  assert.equal(s.status, 202); assert.ok(!("token" in s) && !JSON.stringify(s).includes("verify="), "the link is never in the response");
  const m = mails.at(-1)!; assert.equal(m.purpose, "verify"); assert.equal(m.to, "Ana@Example.com"); assert.match(m.link!, /\/portal\/signin\.html#verify=/);
  const row = (await pool.query("SELECT password_hash, email_verified_at FROM portal_accounts WHERE email_norm='ana@example.com'")).rows[0];
  assert.ok(row && !row.email_verified_at && !row.password_hash.includes(PW));
  const stored = (await pool.query("SELECT token_hash FROM portal_email_tokens")).rows.map(r => r.token_hash); assert.ok(!stored.includes(tokenOf(m)), "only the hash is stored");
  assert.equal((await post("/v1/auth/email/login", { role: "publisher", email: "ana@example.com", password: PW })).error, "email_unverified");
  assert.equal((await post("/v1/auth/email/login", { role: "publisher", email: "ana@example.com", password: "wrong password 123" })).error, "bad_credentials");
  assert.equal((await post("/v1/auth/email/login", { role: "publisher", email: "nobody@example.com", password: PW })).error, "bad_credentials", "same answer for unknown emails");
  // a second sign-up for the same address: same generic answer, a second link bound to THAT sign-up's password; the first link stays valid
  const OTHER = "another password 77";
  const again = await post("/v1/auth/email/signup", { email: "ana@example.com", password: OTHER }); assert.equal(again.status, 202);
  const m2 = mails.at(-1)!; assert.equal(m2.purpose, "verify"); assert.notEqual(tokenOf(m2), tokenOf(m)); assert.equal((await pool.query("SELECT count(*)::int n FROM portal_accounts")).rows[0].n, 1);
  assert.equal((await post("/v1/auth/email/verify", { role: "publisher", token: tokenOf(m) })).error, "password_mismatch", "password is required");
  assert.equal((await post("/v1/auth/email/verify", { role: "publisher", token: tokenOf(m), password: OTHER })).error, "password_mismatch", "link 1 needs the password of sign-up 1");
  assert.equal((await post("/v1/auth/email/verify", { role: "publisher", token: tokenOf(m2), password: PW })).error, "password_mismatch", "link 2 needs the password of sign-up 2");
  assert.equal((await pool.query("SELECT email_verified_at FROM portal_accounts")).rows[0].email_verified_at, null, "wrong passwords verify nothing");
  const v = await post("/v1/auth/email/verify", { role: "publisher", token: tokenOf(m), password: PW });
  assert.equal(v.status, 200); assert.equal(v.kind, "email"); assert.match(v.address, /^email:acc_[0-9a-f]{16}$/); assert.deepEqual(v.roles, ["agent_owner"]);
  assert.match(v.headers.get("set-cookie"), /botiny_session=bts_.*HttpOnly; SameSite=Strict/);
  assert.equal((await post("/v1/auth/email/verify", { role: "publisher", token: tokenOf(m), password: PW })).error, "token_invalid", "single use");
  assert.equal((await post("/v1/auth/email/verify", { role: "publisher", token: tokenOf(m2), password: OTHER })).error, "token_invalid", "other pending sign-ups die once the address is confirmed");
  assert.equal((await post("/v1/auth/email/login", { role: "publisher", email: "ana@example.com", password: OTHER })).error, "bad_credentials", "the account keeps the password bound to the used link");
  const sess = await get("/v1/auth/session", v.session_token);
  assert.equal(sess.kind, "email"); assert.equal(sess.email, "Ana@Example.com"); assert.equal(sess.advertiser_id, null); assert.deepEqual(sess.linked_wallets, []);
  // verified account signing up again: generic answer, an "already registered" notice to the inbox, password unchanged
  assert.equal((await post("/v1/auth/email/signup", { email: "ana@example.com", password: "attacker password 1" })).status, 202);
  assert.equal(mails.at(-1)!.purpose, "already_registered"); assert.equal(mails.at(-1)!.link, undefined);
  const l = await post("/v1/auth/email/login", { role: "publisher", email: " ANA@example.com ", password: PW }); assert.equal(l.status, 200); assert.equal(l.kind, "email");
  const ag = await get("/v1/agents/me", l.session_token); assert.equal(ag.status, 200); assert.deepEqual(ag.wallets, [], "an email principal is not a wallet");
  assert.equal((await post("/v1/advertisers/me/link-key", { api_key: "adv_x" }, l.session_token)).error, "wallet_required");
});

test("email advertiser: click-through ToS (current sha + accept_tos) creates a wallet-less self-serve advertiser; listing works", async () => {
  _resetRateLimits();
  const pubTok = (await post("/v1/auth/email/login", { role: "publisher", email: "ana@example.com", password: PW })).session_token;
  const tos0 = await currentTos("advertiser");
  assert.equal((await post("/v1/advertisers/signup", { tos_sha256: tos0.sha256, accept_tos: true }, pubTok)).error, "wrong_role", "a publisher session cannot create an advertiser");
  const tok = (await post("/v1/auth/email/login", { role: "advertiser", email: "ana@example.com", password: PW })).session_token;
  assert.equal((await get("/v1/advertisers/me", tok)).error, "advertiser_auth_required");
  const tos = await currentTos("advertiser");
  assert.equal((await post("/v1/advertisers/signup", { tos_sha256: tos.sha256 }, tok)).error, "tos_not_accepted");
  assert.equal((await post("/v1/advertisers/signup", { tos_sha256: "0x" + "ab".repeat(32), accept_tos: true }, tok)).error, "tos_stale");
  const ok = await post("/v1/advertisers/signup", { tos_sha256: tos.sha256, accept_tos: true, name: "Harbour View Hotel" }, tok);
  assert.equal(ok.status, 201); assert.match(ok.advertiser_id, /^adv:[0-9a-f]{20}$/); assert.equal(ok.wallet, null); assert.equal(ok.api_key, null); assert.ok(ok.roles.includes("advertiser"));
  const acc = (await pool.query("SELECT method, wallet, signature, account_id, message, tos_hash FROM advertiser_tos_acceptances WHERE advertiser_id=$1", [ok.advertiser_id])).rows[0];
  assert.equal(acc.method, "email_clickwrap"); assert.equal(acc.wallet, null); assert.equal(acc.signature, null); assert.match(acc.account_id, /^acc_/); assert.equal(acc.tos_hash, tos.sha256);
  assert.match(acc.message, /I accept the Botiny Advertiser Terms of Service v\d+/); assert.match(acc.message, /Ana@Example\.com/);
  const adv = (await pool.query("SELECT created_via, wallet, api_key_hash FROM advertisers WHERE advertiser_id=$1", [ok.advertiser_id])).rows[0];
  assert.deepEqual(adv, { created_via: "self_serve", wallet: null, api_key_hash: null });
  const again = await post("/v1/advertisers/signup", { tos_sha256: tos.sha256, accept_tos: true }, tok); assert.equal(again.status, 200); assert.equal(again.advertiser_id, ok.advertiser_id);
  const sess = await get("/v1/auth/session", tok); assert.equal(sess.advertiser_id, ok.advertiser_id); assert.equal(sess.advertiser_self_serve, true); assert.ok(sess.roles.includes("advertiser"));
  const me = await get("/v1/advertisers/me", tok); assert.equal(me.status, 200); assert.equal(me.advertiser_id, ok.advertiser_id);
  const tok2 = (await post("/v1/auth/email/login", { role: "advertiser", email: "ana@example.com", password: PW })).session_token;
  assert.deepEqual((await get("/v1/auth/session", tok2)).roles, ["advertiser"], "an advertiser sign-in carries only the advertiser role");
  assert.deepEqual((await get("/v1/auth/session", pubTok)).roles, ["agent_owner"], "signing up as advertiser does not add a role to the publisher session");
  assert.equal((await get("/v1/advertisers/me", pubTok)).error, "advertiser_auth_required", "the publisher session cannot open the advertiser account");
  _setListingChecker(async (_u, h) => ({ title: "Stub " + h, description: "A real website used by the email sign-up tests." }));
  const li = await post("/v1/advertisers/me/listings", { url: "https://harbour-view.example.org/", category: "travel" }, tok);
  assert.equal(li.status, 201, JSON.stringify(li)); assert.equal(li.provider_id, ok.advertiser_id);
  _setListingChecker(null);
  // the DB refuses a wallet-signature acceptance with no wallet signature (the signed-ToS rule is not silently dropped)
  await assert.rejects(pool.query("INSERT INTO advertiser_tos_acceptances(advertiser_id,wallet,tos_version,tos_hash,message,signature) VALUES ($1,NULL,1,'x','m',NULL)", [ok.advertiser_id]));
});

test("password reset: generic answer, single-use link, weak password lets you retry, all sessions revoked", async () => {
  _resetRateLimits();
  const old = (await post("/v1/auth/email/login", { role: "publisher", email: "ana@example.com", password: PW })).session_token;
  const n0 = mails.length;
  assert.equal((await post("/v1/auth/email/reset/request", { email: "nobody@example.com" })).status, 202); assert.equal(mails.length, n0, "no mail for unknown addresses");
  assert.equal((await post("/v1/auth/email/reset/request", { email: "ana@example.com" })).status, 202);
  const m = mails.at(-1)!; assert.equal(m.purpose, "reset"); assert.match(m.link!, /#reset=/);
  assert.equal((await post("/v1/auth/email/reset", { role: "publisher", token: tokenOf(m), password: "short" })).error, "weak_password");
  const NEW = "a brand new passphrase 42";
  const r = await post("/v1/auth/email/reset", { role: "publisher", token: tokenOf(m), password: NEW }); assert.equal(r.status, 200); assert.equal(r.reset, true);
  assert.equal((await post("/v1/auth/email/reset", { role: "publisher", token: tokenOf(m), password: NEW + "x" })).error, "token_invalid");
  assert.equal((await get("/v1/auth/session", old)).error, "no_session", "old sessions revoked");
  assert.equal((await post("/v1/auth/email/login", { role: "publisher", email: "ana@example.com", password: PW })).error, "bad_credentials");
  assert.equal((await post("/v1/auth/email/login", { role: "publisher", email: "ana@example.com", password: NEW })).status, 200);
});

test("login is rate limited per email", async () => {
  _resetRateLimits(); let last: any;
  for (let i = 0; i < 11; i++) last = await post("/v1/auth/email/login", { role: "publisher", email: "ana@example.com", password: "wrong password " + i });
  assert.equal(last.status, 429); assert.ok(last.headers.get("retry-after"));
});
