// Email sign-up / sign-in for the portal: since BE-17 the ONLY way to sign in (wallet/SIWE sign-in is retired; see portal.ts).
// Email + password (scrypt, node:crypto), the address is proven by a single-use emailed link before the first sign-in, and
// "forgot password" uses the same mechanism. Every sign-in (login, verify link, reset link) must choose ONE role, advertiser or
// publisher ('agent_owner'), and the session carries only that role. A signed-in email account gets an ordinary portal session
// whose principal is 'email:<account_id>'; wallet-scoped data is read for the ONE wallet stored on the account
// (POST /v1/account/wallet, proven by a SIWE signature), never for whatever wallet a browser has connected.
//
// Delivery: RESEND_API_KEY + EMAIL_FROM sends through Resend's HTTPS API (no SDK). With no sender configured, email sign-up is
// OFF (503 email_disabled) unless EMAIL_TEST_MODE=1, which writes each link to the server log only, clearly labelled, and makes
// the portal say that no email is sent. Test mode is refused when a real sender is configured.
import express from "express";
import { randomBytes, scrypt as _scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { pool } from "./db";
import { sha256 } from "./canonical";
import { audit } from "./wallets";
import { clientIp } from "./bans";
import { rateLimit, cookieFor, SESSION_TTL_MS, EMAIL_PREFIX, signInRole, ROLE_LABEL } from "./portal";

const scrypt = promisify(_scrypt) as (pw: string, salt: Buffer, len: number, opts: any) => Promise<Buffer>;
const q = async (sql: string, p: any[] = []) => (await pool.query(sql, p)).rows;
const err = (status: number, message: string, code?: string, field?: string) => Object.assign(new Error(message), { status, code, ...(field ? { field } : {}) });
const fail = (res: express.Response, e: any) => { if (e?.retryAfter) res.set("Retry-After", String(e.retryAfter)); res.locals.error = String(e?.message ?? e); res.status(e?.status ?? 500).json({ error: String(e?.message ?? e), ...(typeof e?.code === "string" ? { code: e.code } : {}), ...(e?.field ? { field: e.field } : {}) }); };
const h = (fn: (req: express.Request, res: express.Response) => Promise<any>) => async (req: express.Request, res: express.Response) => { try { await fn(req, res); } catch (e) { fail(res, e); } };

export const VERIFY_TTL_MS = 24 * 3_600_000, RESET_TTL_MS = 30 * 60_000;
export const PASSWORD_MIN = 10, PASSWORD_MAX = 200;
const SCRYPT = { N: 16384, r: 8, p: 1, len: 32 };   // ~16 MiB per hash

// ---------- passwords ----------
export async function hashPassword(pw: string) {
  const salt = randomBytes(16), dk = await scrypt(pw.normalize("NFKC"), salt, SCRYPT.len, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024 });
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64url"), dk.toString("base64url")].join("$");
}
export async function verifyPassword(pw: string, stored: string) {
  const [alg, N, r, p, salt, hash] = String(stored).split("$");
  if (alg !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64url");
  const dk = await scrypt(pw.normalize("NFKC"), Buffer.from(salt, "base64url"), want.length, { N: +N, r: +r, p: +p, maxmem: 64 * 1024 * 1024 });
  return dk.length === want.length && timingSafeEqual(dk, want);
}
let dummyHash: Promise<string> | null = null;   // equalises timing for unknown emails
const dummy = () => (dummyHash ??= hashPassword(randomBytes(12).toString("hex")));

// ---------- validation ----------
export function normEmail(raw: unknown) {
  const e = typeof raw === "string" ? raw.trim() : "";
  if (!e || e.length > 254 || !/^[^\s@<>()",;:\\[\]]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])?)+$/.test(e))
    throw err(400, "enter a valid email address", "validation", "email");
  return { email: e, norm: e.toLowerCase() };
}
export function checkPassword(pw: unknown, emailNorm?: string) {
  if (typeof pw !== "string" || pw.length < PASSWORD_MIN) throw err(400, "password must be at least " + PASSWORD_MIN + " characters", "weak_password", "password");
  if (pw.length > PASSWORD_MAX) throw err(400, "password must be at most " + PASSWORD_MAX + " characters", "validation", "password");
  if (emailNorm && pw.toLowerCase() === emailNorm) throw err(400, "password must not be your email address", "weak_password", "password");
  if (new Set(pw).size < 4) throw err(400, "password is too simple", "weak_password", "password");
  return pw;
}

// ---------- delivery ----------
export type Mail = { to: string; subject: string; text: string; link?: string; purpose: string };
export type Mailer = (m: Mail) => Promise<void>;
export function emailMode(): "resend" | "test_log" | "disabled" {
  if (process.env.RESEND_API_KEY && process.env.EMAIL_FROM) return "resend";
  if (process.env.EMAIL_TEST_MODE === "1") return "test_log";
  return "disabled";
}
const resendMailer: Mailer = async (m) => {
  const r = await fetch("https://api.resend.com/emails", { method: "POST", signal: AbortSignal.timeout(10_000),
    headers: { authorization: "Bearer " + process.env.RESEND_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [m.to], subject: m.subject, text: m.text, ...(process.env.EMAIL_REPLY_TO ? { reply_to: process.env.EMAIL_REPLY_TO } : {}) }) });
  if (!r.ok) throw new Error("email provider HTTP " + r.status);
};
const testLogMailer: Mailer = async (m) => {
  // TEST MODE ONLY (no sender configured): the link goes to the server log, never to the browser or the API response.
  console.log("[EMAIL TEST MODE: not sent] " + m.purpose + " for " + m.to + " -> " + (m.link ?? "(no link)"));
};
let mailerOverride: Mailer | null = null;
export const _setMailer = (f: Mailer | null) => { mailerOverride = f; };
async function deliver(m: Mail) {
  const mode = emailMode();
  const f = mailerOverride ?? (mode === "resend" ? resendMailer : mode === "test_log" ? testLogMailer : null);
  if (!f) throw err(503, "email sign-up is not configured on this server", "email_disabled");
  try { await f(m); } catch (e: any) { console.error("email delivery failed (" + m.purpose + "): " + String(e?.message ?? e).slice(0, 200)); }   // never echo the token
}
function portalBase(req: express.Request) {
  const pub = process.env.PUBLIC_BASE_URL?.replace(/\/$/, "") || (req.protocol + "://" + req.get("host"));
  return pub + "/portal/signin.html";
}
// Token in the URL fragment: never sent to the server or proxies in the GET, so it does not land in access logs or Referer.
const linkFor = (req: express.Request, purpose: "verify" | "reset", token: string) => portalBase(req) + "#" + purpose + "=" + token;

/** Verify links carry the password hash chosen in THAT sign-up, and the verify step asks for that password again. So someone who
 *  signs up first with another person's address never gets in: the inbox owner's click applies the inbox owner's password, and a
 *  click on a link they didn't ask for fails without the password typed in that sign-up. Reset links: one live link per account. */
async function newToken(accountId: string, purpose: "verify" | "reset", pendingHash: string | null = null) {
  const token = randomBytes(32).toString("base64url");
  if (purpose === "reset") await q("UPDATE portal_email_tokens SET used_at=now() WHERE account_id=$1 AND purpose='reset' AND used_at IS NULL", [accountId]);
  await q("INSERT INTO portal_email_tokens(token_hash,account_id,purpose,expires_at,pending_password_hash) VALUES ($1,$2,$3,$4,$5)", [sha256(token), accountId, purpose, new Date(Date.now() + (purpose === "verify" ? VERIFY_TTL_MS : RESET_TTL_MS)), pendingHash]);
  if (Math.random() < 0.05) await q("DELETE FROM portal_email_tokens WHERE expires_at < now() - interval '7 days'");
  return token;
}
async function useToken(token: unknown, purpose: "verify" | "reset") {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) throw err(400, "link is invalid", "token_invalid");
  const r = (await q("UPDATE portal_email_tokens SET used_at=now() WHERE token_hash=$1 AND purpose=$2 AND used_at IS NULL AND expires_at > now() RETURNING account_id", [sha256(token), purpose]))[0];
  if (!r) throw err(400, "this link has expired or was already used; ask for a new one", "token_invalid");
  return r.account_id as string;
}
const sendVerify = async (req: express.Request, a: { account_id: string; email: string }, pendingHash: string) => {
  const token = await newToken(a.account_id, "verify", pendingHash), link = linkFor(req, "verify", token);
  if (emailMode() === "test_log" && !mailerOverride) (req as any).previewConfirm = { token, link };   // preview: no mail transport, so the browser confirms at once
  await deliver({ to: a.email, purpose: "verify", link, subject: "Confirm your Botiny email",
    text: "Confirm this email address to finish creating your Botiny account (testnet). Open the link and enter the password you chose:\n\n" + link + "\n\nThe link works once and expires in 24 hours. If you did not sign up, ignore this email: nothing happens without the password." });
};
const sendReset = async (req: express.Request, a: { account_id: string; email: string }) => {
  const link = linkFor(req, "reset", await newToken(a.account_id, "reset"));
  await deliver({ to: a.email, purpose: "reset", link, subject: "Reset your Botiny password",
    text: "Someone asked to reset the password of your Botiny account. To choose a new password, open:\n\n" + link + "\n\nThe link works once and expires in 30 minutes. If it wasn't you, ignore this email; your password is unchanged." });
};
const sendExists = async (a: { email: string }) => deliver({ to: a.email, purpose: "already_registered", subject: "You already have a Botiny account",
  text: "Someone tried to sign up to Botiny with this email address, which already has an account. Sign in, or use \"Forgot password\" on the sign-in page. If it wasn't you, ignore this email." });

// ---------- sessions ----------
/** One session = one chosen role ('advertiser' or 'agent_owner', shown as "Publisher"). An account may use both roles, but a
 *  session signed in as one role is refused by the other role's routes (requireSession(role) / sessionAdvertiser). */
async function startSession(req: express.Request, res: express.Response, accountId: string, role: "agent_owner" | "advertiser") {
  const acct = (await q("SELECT advertiser_id, wallet FROM portal_accounts WHERE account_id=$1", [accountId]))[0];
  const adv = acct?.advertiser_id ?? null, roles = [role];
  const token = "bts_" + randomBytes(32).toString("base64url"), exp = new Date(Date.now() + SESSION_TTL_MS);
  await q("INSERT INTO portal_sessions(token_hash,address,roles,chain_id,expires_at) VALUES ($1,$2,$3,$4,$5)", [sha256(token), EMAIL_PREFIX + accountId, roles, 84532, exp]);
  res.set("Set-Cookie", cookieFor(req, token, SESSION_TTL_MS)).set("Cache-Control", "no-store");
  await audit(EMAIL_PREFIX + accountId, "email_signin", { account_id: accountId, role });
  return { kind: "email", address: EMAIL_PREFIX + accountId, role, role_label: ROLE_LABEL[role], roles, wallet: acct?.wallet ?? null, expires_at: exp.toISOString(), session_token: token,
    advertiser_id: role === "advertiser" ? adv : null, ...(role === "advertiser" && !adv ? { advertiser_signup_required: true } : {}) };
}
/** Same-origin browser writes only: these routes set cookies, so require the portal's CSRF header like other cookie writes. */
const clientHeader: express.RequestHandler = (req, res, next) => req.get("X-Botiny-Client") ? next() : void res.status(403).json({ error: "X-Botiny-Client header required", code: "csrf" });
const GENERIC_SENT = { ok: true, message: "If that address can be used, we've sent an email with a link. Check your inbox (and spam)." };
/** Preview / test mode only (EMAIL_TEST_MODE=1 and no Resend or SMTP sender): no email can be delivered, so the sign-up answer carries the
 *  confirmation token and the sign-up form shows "Confirm account now (preview mode)". The confirm step still needs the password typed
 *  in that sign-up. With a real sender configured this never happens. */
const sentBody = (req: express.Request) => (req as any).previewConfirm ? { ...GENERIC_SENT, preview_mode: true,
  message: "Preview mode: no email is sent on this testnet server. Confirm your account right here.", preview_confirm: (req as any).previewConfirm } : GENERIC_SENT;

export function emailAuthRouter() {
  const r = express.Router();
  r.get("/v1/auth/email/config", (_req, res) => { const mode = emailMode();
    res.json({ enabled: mode !== "disabled", mode, test_mode: mode === "test_log", preview_confirm: mode === "test_log", password_min: PASSWORD_MIN,
      ...(mode === "test_log" ? { notice: "Preview mode: no email is sent. After creating an account you confirm it right here with one click." } : {}) }); });

  r.post("/v1/auth/email/signup", clientHeader, h(async (req, res) => {
    if (emailMode() === "disabled" && !mailerOverride) throw err(503, "email sign-up is not configured on this server", "email_disabled");
    const ip = clientIp(req), { email, norm } = normEmail(req.body?.email), pw = checkPassword(req.body?.password, norm);
    rateLimit("em-signup-ip:" + ip, Number(process.env.EMAIL_SIGNUP_IP ?? 10), 3_600_000); rateLimit("em-signup-e:" + norm, 3, 3_600_000);
    const existing = (await q("SELECT account_id, email, email_verified_at FROM portal_accounts WHERE email_norm=$1", [norm]))[0];
    const hash = await hashPassword(pw);   // hashed even for existing addresses so timing does not reveal them
    if (existing) {   // same answer as a new sign-up (no account enumeration); the inbox owner learns what happened
      if (existing.email_verified_at) await sendExists(existing); else await sendVerify(req, existing, hash);   // a new link bound to THIS password
      return res.status(202).json(sentBody(req));
    }
    const account_id = "acc_" + randomBytes(8).toString("hex");
    try { await q("INSERT INTO portal_accounts(account_id,email,email_norm,password_hash,signup_ip_hash) VALUES ($1,$2,$3,$4,$5)", [account_id, email, norm, hash, sha256("ip:" + ip).slice(0, 32)]); }
    catch (e: any) { if (e?.code === "23505") return res.status(202).json(GENERIC_SENT); throw e; }
    await audit("email:" + account_id, "email_signup", { account_id });
    await sendVerify(req, { account_id, email }, hash);
    res.status(202).json(sentBody(req));
  }));

  r.post("/v1/auth/email/verify", clientHeader, h(async (req, res) => {
    rateLimit("em-verify-ip:" + clientIp(req), 30, 600_000);
    const token = req.body?.token, role = signInRole(req.body?.role);
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) throw err(400, "link is invalid", "token_invalid");
    rateLimit("em-verify-t:" + sha256(token), 5, 600_000);
    const t = (await q("SELECT t.account_id, t.pending_password_hash, a.password_hash FROM portal_email_tokens t JOIN portal_accounts a USING (account_id) WHERE t.token_hash=$1 AND t.purpose='verify' AND t.used_at IS NULL AND t.expires_at > now()", [sha256(token)]))[0];
    if (!t) throw err(400, "this link has expired or was already used; sign up again to get a new one", "token_invalid");
    const pw = typeof req.body?.password === "string" ? req.body.password.slice(0, PASSWORD_MAX) : "";
    const bound = t.pending_password_hash ?? t.password_hash;
    if (!(await verifyPassword(pw, bound))) throw err(401, "that is not the password chosen when this link was requested", "password_mismatch", "password");
    const acc = await useToken(token, "verify");
    await q("UPDATE portal_accounts SET password_hash=$2, password_changed_at=now(), email_verified_at=COALESCE(email_verified_at, now()) WHERE account_id=$1", [acc, bound]);
    await q("UPDATE portal_email_tokens SET used_at=now() WHERE account_id=$1 AND purpose='verify' AND used_at IS NULL", [acc]);   // other pending sign-ups die
    await audit("email:" + acc, "email_verified", { account_id: acc });
    res.json({ verified: true, ...(await startSession(req, res, acc, role)) });
  }));

  // No separate "resend": signing up again with the same email and password sends a fresh link bound to that password.
  r.post("/v1/auth/email/login", clientHeader, h(async (req, res) => {
    const ip = clientIp(req), { norm } = normEmail(req.body?.email), role = signInRole(req.body?.role);
    rateLimit("em-login-ip:" + ip, Number(process.env.EMAIL_LOGIN_IP ?? 30), 600_000); rateLimit("em-login-e:" + norm, 10, 900_000);
    const pw = typeof req.body?.password === "string" ? req.body.password.slice(0, PASSWORD_MAX) : "";
    const a = (await q("SELECT account_id, password_hash, email_verified_at FROM portal_accounts WHERE email_norm=$1", [norm]))[0];
    const ok = await verifyPassword(pw, a?.password_hash ?? await dummy()) && !!a;
    if (!ok) throw err(401, "email or password is incorrect", "bad_credentials");
    if (!a.email_verified_at) throw err(403, "confirm your email first: use the link we sent (or ask for a new one)", "email_unverified");
    res.json(await startSession(req, res, a.account_id, role));
  }));

  r.post("/v1/auth/email/reset/request", clientHeader, h(async (req, res) => {
    const { norm } = normEmail(req.body?.email);
    rateLimit("em-reset-ip:" + clientIp(req), 10, 3_600_000); rateLimit("em-reset-e:" + norm, 3, 3_600_000);
    const a = (await q("SELECT account_id, email FROM portal_accounts WHERE email_norm=$1", [norm]))[0];
    if (a) await sendReset(req, a);
    res.status(202).json(GENERIC_SENT);
  }));

  r.post("/v1/auth/email/reset", clientHeader, h(async (req, res) => {
    rateLimit("em-reset2-ip:" + clientIp(req), 20, 600_000);
    if (typeof req.body?.password !== "string") throw err(400, "new password required", "validation", "password");
    const role = signInRole(req.body?.role);
    const acc = await useToken(req.body?.token, "reset");
    const a = (await q("SELECT email_norm FROM portal_accounts WHERE account_id=$1", [acc]))[0];
    let pw: string; try { pw = checkPassword(req.body.password, a.email_norm); } catch (e) { await q("UPDATE portal_email_tokens SET used_at=NULL WHERE token_hash=$1", [sha256(req.body.token)]); throw e; }   // let them retry the same link
    await q("UPDATE portal_accounts SET password_hash=$2, password_changed_at=now(), email_verified_at=COALESCE(email_verified_at, now()) WHERE account_id=$1", [acc, await hashPassword(pw)]);
    await q("UPDATE portal_sessions SET revoked_at=now() WHERE address=$1 AND revoked_at IS NULL", [EMAIL_PREFIX + acc]);   // sign out everywhere
    await audit("email:" + acc, "email_password_reset", { account_id: acc });
    res.json({ reset: true, ...(await startSession(req, res, acc, role)) });
  }));
  return r;
}
