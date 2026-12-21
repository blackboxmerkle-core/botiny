// Self-serve advertiser sign-up: a wallet with a SIWE session creates its own advertiser account (no API key), accepts the
// advertiser ToS with a signed message, adds its own listing (URL checked: public host, robots.txt, live) and sets an optional
// spend cap. Everything after sign-up reuses the existing paths (advAuth session branch, createCampaign, x402 top-up).
import express from "express";
import { getAddress } from "viem";
import { verifyWalletSignature } from "./sigverify";
import { pool } from "./db";
import { sha256 } from "./canonical";
import { audit } from "./wallets";
import { clientIp } from "./bans";
import { currentTos, tosInfo } from "./tos";
import { insertListing } from "./listings";
import { CATEGORIES, CATEGORY_IDS, isCategory } from "./categories";
import { marketSeq, currentBid } from "./market";
import { rateLimit, requireSession, validateSuggestionUrl, advertiserOfWallet, isEmailPrincipal, EMAIL_PREFIX, type Session } from "./portal";
import { randomBytes } from "node:crypto";
import { safeFetch } from "../../crawler/src/safe-fetch";
import { assertPublicHost } from "../../crawler/src/suggest";
import { robotsAllowed, waitForHost, UA } from "../../crawler/src/http";

const q = async (sql: string, p: any[] = []) => (await pool.query(sql, p)).rows;
const err = (status: number, message: string, code?: string, field?: string) => Object.assign(new Error(message), { status, code, ...(field ? { field } : {}) });
const fail = (res: express.Response, e: any) => { if (e?.retryAfter) res.set("Retry-After", String(e.retryAfter)); res.locals.error = String(e?.message ?? e); res.status(e?.status ?? 500).json({ error: String(e?.message ?? e), ...(typeof e?.code === "string" ? { code: e.code } : {}), ...(e?.field ? { field: e.field } : {}), ...(e?.listing_id ? { listing_id: e.listing_id } : {}) }); };
const h = (fn: (req: express.Request, res: express.Response) => Promise<any>) => async (req: express.Request, res: express.Response) => { try { await fn(req, res); } catch (e) { fail(res, e); } };
const num = (name: string, d: number) => { const v = Number(process.env[name]); return Number.isFinite(v) && v > 0 ? v : d; };

/** Limits (env-tunable). Testnet defaults. */
export const limits = () => ({
  min_prepay_atomic: num("SELF_SERVE_MIN_TOPUP_ATOMIC", 10_000),          // 0.01 test USDC minimum per prepay for self-serve advertisers
  max_listings: num("SELF_SERVE_MAX_LISTINGS", 5),
  signup_per_ip_hour: num("SELF_SERVE_SIGNUP_IP", 10), signup_per_wallet_hour: num("SELF_SERVE_SIGNUP_WALLET", 5),
  listing_per_wallet_hour: num("SELF_SERVE_LISTING_WALLET", 3), listing_per_ip_day: num("SELF_SERVE_LISTING_IP", 20),
  topup_per_wallet_hour: num("SELF_SERVE_TOPUP_WALLET", 20), topup_per_ip_hour: num("SELF_SERVE_TOPUP_IP", 60),
  max_spend_cap_atomic: 1_000_000_000,
});
export const SIGNUP_WINDOW_MS = 10 * 60_000;
/** Legacy programmatic values for the internal listings.kind field. Advertisers do not choose a kind: their listings are kind "site"
 *  and are described by a category (src/categories.ts). The field stays because /v1/recommend results carry it. */
export const LISTING_KINDS = ["site", "service", "x402", "mcp", "agent", "devtool", "package"] as const;

/** The exact text the wallet signs (personal_sign) to accept the advertiser ToS. */
export function signupMessage(address: string, tos: { version: number; sha256: string }, issuedAt: string) {
  return `Botiny advertiser sign-up (testnet)\nI accept the Botiny Advertiser Terms of Service v${tos.version}.\nsha256: ${tos.sha256}\nwallet: ${address.toLowerCase()}\nissued-at: ${issuedAt}`;
}
/** The record of an email account's click-through acceptance (stored as the acceptance message; there is no wallet signature). */
export function emailSignupMessage(email: string, accountId: string, tos: { version: number; sha256: string }, issuedAt: string) {
  return `Botiny advertiser sign-up (testnet)\nI accept the Botiny Advertiser Terms of Service v${tos.version}.\nsha256: ${tos.sha256}\nemail account: ${accountId} <${email}>\naccepted-at: ${issuedAt}\nmethod: click-through (ticked box + button) in a verified email session`;
}
export async function signupInfo(base: string) {
  const t = await tosInfo("advertiser", base), L = limits();
  return { tos: t, message_template: signupMessage("<wallet>", { version: t.version, sha256: t.sha256 }, "<ISO time>"), message_valid_minutes: SIGNUP_WINDOW_MS / 60_000,
    min_prepay_atomic: L.min_prepay_atomic, max_prepay_atomic: 100_000, max_listings: L.max_listings, categories: CATEGORIES,
    email_flow: ["POST /v1/auth/email/signup", "POST /v1/auth/email/verify (token from the emailed link)", "POST /v1/advertisers/signup {tos_sha256, accept_tos: true}", "POST /v1/advertisers/me/listings", "POST /v1/advertisers/me/topup (x402, any wallet with test USDC)"],
    flow: ["POST /v1/auth/siwe/verify (roles incl. advertiser)", "POST /v1/advertisers/signup", "POST /v1/advertisers/me/listings", "POST /v1/advertisers/me/topup (x402)", "POST /v1/advertisers/me/campaigns"] };
}
const advIdOf = (address: string) => "adv:" + address.slice(2, 22);

export async function signupAdvertiser(s: Session, ip: string, b: any) {
  if (isEmailPrincipal(s.address)) return signupAdvertiserEmail(s, ip, b);
  const L = limits();
  rateLimit("adv-signup-ip:" + ip, L.signup_per_ip_hour, 3_600_000); rateLimit("adv-signup-w:" + s.address, L.signup_per_wallet_hour, 3_600_000);
  const existing = await advertiserOfWallet(s.address);
  if (existing) return { status: 200, body: { advertiser_id: existing, created: false, wallet: s.address } };
  const tos = await currentTos("advertiser");
  if (typeof b?.tos_sha256 !== "string" || b.tos_sha256.toLowerCase() !== tos.sha256) throw err(409, `accept the current advertiser ToS (v${tos.version}, sha256 ${tos.sha256})`, "tos_stale", "tos_sha256");
  const issued = String(b?.issued_at ?? ""), t = +new Date(issued);
  if (isNaN(t) || Math.abs(Date.now() - t) > SIGNUP_WINDOW_MS) throw err(400, "issued_at must be an ISO time within 10 minutes of now", "validation", "issued_at");
  const message = signupMessage(s.address, tos, issued);
  const sig = String(b?.signature ?? "");
  if (!/^0x[0-9a-fA-F]{130,16384}$/.test(sig)) throw err(400, "signature (personal_sign of the ToS acceptance message) required", "bad_signature", "signature");
  const ok = await verifyWalletSignature({ address: getAddress(s.address), message, signature: sig, chainId: s.chain_id });
  if (!ok) throw err(401, "signature does not match the signed-in wallet and the ToS acceptance message", "bad_signature", "signature");
  let name = typeof b?.name === "string" ? b.name.trim() : "";
  if (name.length > 60) throw err(400, "name <=60 chars", "validation", "name");
  if (!name) name = "Advertiser " + s.address.slice(0, 6) + "…" + s.address.slice(-4);
  let id = advIdOf(s.address);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    if ((await c.query("SELECT 1 FROM advertisers WHERE advertiser_id=$1", [id])).rowCount) id = "adv:" + s.address.slice(2);   // 80-bit prefix collision: use the full address
    await c.query("INSERT INTO advertisers(advertiser_id,name,api_key_hash,created_via,wallet,signup_ip_hash) VALUES ($1,$2,NULL,'self_serve',$3,$4)", [id, name, s.address, sha256("ip:" + ip).slice(0, 32)]);
    await c.query("INSERT INTO advertiser_wallets(address,advertiser_id) VALUES ($1,$2)", [s.address, id]);
    await c.query("INSERT INTO advertiser_tos_acceptances(advertiser_id,wallet,tos_version,tos_hash,message,signature) VALUES ($1,$2,$3,$4,$5,$6)", [id, s.address, tos.version, tos.sha256, message, sig]);
    await c.query("COMMIT");
  } catch (e: any) {
    await c.query("ROLLBACK").catch(() => {});
    if (e?.code === "23505") { const again = await advertiserOfWallet(s.address); if (again) return { status: 200, body: { advertiser_id: again, created: false, wallet: s.address } }; }
    throw e;
  } finally { c.release(); }
  await audit("wallet:" + s.address, "advertiser_self_signup", { advertiser_id: id, address: s.address, tos_version: tos.version, tos_hash: tos.sha256 });
  const roles = [...new Set([...s.roles, "advertiser"])];
  await q("UPDATE portal_sessions SET roles=$2 WHERE address=$1 AND revoked_at IS NULL", [s.address, roles]);
  return { status: 201, body: { advertiser_id: id, created: true, wallet: s.address, roles, tos: { version: tos.version, sha256: tos.sha256 }, api_key: null } };
}

/** Email-account sign-up: same ToS check (current version + sha256 must be echoed back) plus an explicit accept_tos=true from a
 *  click-through; recorded in advertiser_tos_acceptances with method 'email_clickwrap'. The advertiser has no wallet; prepaying
 *  later uses any wallet holding test USDC, and that x402 payment carries the ToS-bound nonce signed by the paying wallet. */
async function signupAdvertiserEmail(s: Session, ip: string, b: any) {
  if (!s.roles.includes("advertiser")) throw err(403, "you are signed in as publisher; sign out and sign in as advertiser to create an advertiser account", "wrong_role");
  const L = limits(), accountId = s.address.slice(EMAIL_PREFIX.length);
  rateLimit("adv-signup-ip:" + ip, L.signup_per_ip_hour, 3_600_000); rateLimit("adv-signup-w:" + s.address, L.signup_per_wallet_hour, 3_600_000);
  const acct = (await q("SELECT account_id, email, email_verified_at, advertiser_id FROM portal_accounts WHERE account_id=$1", [accountId]))[0];
  if (!acct?.email_verified_at) throw err(403, "confirm your email first", "email_unverified");
  if (acct.advertiser_id) return { status: 200, body: { advertiser_id: acct.advertiser_id, created: false, email: acct.email } };
  const tos = await currentTos("advertiser");
  if (typeof b?.tos_sha256 !== "string" || b.tos_sha256.toLowerCase() !== tos.sha256) throw err(409, `accept the current advertiser ToS (v${tos.version}, sha256 ${tos.sha256})`, "tos_stale", "tos_sha256");
  if (b?.accept_tos !== true) throw err(400, "tick the box to accept the Advertiser Terms of Service", "tos_not_accepted", "accept_tos");
  let name = typeof b?.name === "string" ? b.name.trim() : "";
  if (name.length > 60) throw err(400, "name <=60 chars", "validation", "name");
  if (!name) name = "Advertiser " + String(acct.email).split("@")[0].slice(0, 40);
  const accepted = new Date().toISOString(), message = emailSignupMessage(acct.email, accountId, tos, accepted), ipHash = sha256("ip:" + ip).slice(0, 32);
  const id = "adv:" + randomBytes(10).toString("hex");
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const lock = (await c.query("SELECT advertiser_id FROM portal_accounts WHERE account_id=$1 FOR UPDATE", [accountId])).rows[0];
    if (lock?.advertiser_id) { await c.query("ROLLBACK"); return { status: 200, body: { advertiser_id: lock.advertiser_id, created: false, email: acct.email } }; }
    await c.query("INSERT INTO advertisers(advertiser_id,name,api_key_hash,created_via,wallet,signup_ip_hash) VALUES ($1,$2,NULL,'self_serve',NULL,$3)", [id, name, ipHash]);
    await c.query("UPDATE portal_accounts SET advertiser_id=$2 WHERE account_id=$1", [accountId, id]);
    await c.query("INSERT INTO advertiser_tos_acceptances(advertiser_id,wallet,tos_version,tos_hash,message,signature,method,account_id,ip_hash) VALUES ($1,NULL,$2,$3,$4,NULL,'email_clickwrap',$5,$6)", [id, tos.version, tos.sha256, message, accountId, ipHash]);
    await c.query("COMMIT");
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
  await audit(s.address, "advertiser_self_signup", { advertiser_id: id, account_id: accountId, method: "email_clickwrap", tos_version: tos.version, tos_hash: tos.sha256 });
  const roles = s.roles;   // email sessions hold one chosen role; signing up never adds a role to this or any other session
  return { status: 201, body: { advertiser_id: id, created: true, email: acct.email, wallet: null, roles, tos: { version: tos.version, sha256: tos.sha256, method: "email_clickwrap" }, api_key: null } };
}

const metaOf = (html: string) => {
  const t = /<title[^>]*>([\s\S]{1,300}?)<\/title>/i.exec(html)?.[1];
  const d = /<meta[^>]+name=["']description["'][^>]*content=["']([^"']{1,500})["']/i.exec(html)?.[1] ?? /<meta[^>]+content=["']([^"']{1,500})["'][^>]*name=["']description["']/i.exec(html)?.[1];
  const dec = (x?: string) => x?.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
  return { title: dec(t), description: dec(d) };
};
type Checker = (url: string, host: string, kind: string) => Promise<{ title?: string; description?: string }>;
/** Network checks for a new own listing: DNS must resolve to public addresses only, robots.txt must allow us, the URL must answer. */
async function defaultCheck(url: string, host: string, kind: string) {
  try { await assertPublicHost(host); } catch (e: any) { throw err(400, `url host rejected: ${e.message}`, "validation", "url"); }
  if (!(await robotsAllowed(url))) throw err(422, "robots.txt at that host disallows automated access to this URL; listing refused", "robots_disallowed", "url");
  await waitForHost(host);
  let r;
  try { r = await safeFetch(url, { headers: { "user-agent": UA, accept: "text/html,application/json;q=0.9,*/*;q=0.5" }, timeoutMs: 8000, maxBytes: 200_000, truncate: true, maxRedirects: 3 }); }
  catch (e: any) { throw err(422, `url did not answer: ${String(e?.message ?? e).slice(0, 120)}`, "url_unreachable", "url"); }
  const apiish = kind === "x402" || kind === "mcp" || kind === "agent";
  if (!(r.ok || (apiish && [401, 402, 405].includes(r.status)))) throw err(422, `url answered HTTP ${r.status}`, "url_unreachable", "url");
  return /html/i.test(r.headers["content-type"] ?? "") ? metaOf(r.text()) : {};
}
let checker: Checker = defaultCheck;
export const _setListingChecker = (f: Checker | null) => { checker = f ?? defaultCheck; };

export async function addOwnListing(adv: string, wallet: string, ip: string, b: any) {
  const L = limits();
  const { url, norm, host } = validateSuggestionUrl(b?.url);
  if (!isCategory(b?.category)) throw err(400, `category required: one of ${CATEGORY_IDS.join(", ")}`, "validation", "category");
  const category: string = b.category;
  const kind = b?.kind == null || b.kind === "" ? "site" : String(b.kind);
  if (!(LISTING_KINDS as readonly string[]).includes(kind)) throw err(400, `kind must be one of ${LISTING_KINDS.join("|")}`, "validation", "kind");
  const tags0 = b?.tags == null ? [] : b.tags;
  if (!Array.isArray(tags0) || tags0.length > 8 || tags0.some((x: any) => typeof x !== "string" || !/^[\w .+#-]{1,32}$/.test(x))) throw err(400, "tags: up to 8 short words", "validation", "tags");
  const tags: string[] = [category, ...tags0.map((x: string) => x.trim().toLowerCase()).filter((x: string) => x !== category)];   // the category is also a tag, like the demo catalogue
  if (b?.name != null && (typeof b.name !== "string" || b.name.length > 120)) throw err(400, "name <=120 chars", "validation", "name");
  if (b?.description != null && (typeof b.description !== "string" || b.description.length > 500)) throw err(400, "description <=500 chars", "validation", "description");
  const have = Number((await q("SELECT count(*)::int n FROM listings l WHERE provider_id=$1 AND NOT EXISTS (SELECT 1 FROM listings n WHERE n.supersedes=l.listing_id)", [adv]))[0].n);
  if (have >= L.max_listings) throw err(409, `self-serve advertisers can list up to ${L.max_listings} URLs`, "listing_limit");
  const dup = (await q(`SELECT l.listing_id, l.provider_id FROM listings l WHERE rtrim(l.address,'/') IN ($1,$2) AND NOT EXISTS (SELECT 1 FROM listings n WHERE n.supersedes=l.listing_id) ORDER BY seq LIMIT 1`, [norm, url.replace(/\/$/, "")]))[0]
    ?? (await q(`SELECT i.published_listing_id listing_id, NULL provider_id FROM crawl_item_keys k JOIN crawl_items i USING (item_id) WHERE k.key=$1 AND i.published_listing_id IS NOT NULL LIMIT 1`, ["url:" + norm]))[0];
  if (dup) throw Object.assign(err(409, dup.provider_id === adv ? "this URL is already one of your listings" : "this URL is already in the catalogue under another listing; claim ownership with a suggestion to promote it", "duplicate", "url"), { listing_id: dup.listing_id });
  rateLimit("adv-listing-w:" + wallet, L.listing_per_wallet_hour, 3_600_000); rateLimit("adv-listing-ip:" + ip, L.listing_per_ip_day, 86_400_000);   // charged only for requests that reach the network check
  const meta = await checker(url, host, kind);
  const name = (b?.name?.trim() || meta.title || host).slice(0, 120);
  const description = (b?.description?.trim() || meta.description || "").slice(0, 500);
  if (description.length < 10) throw err(400, "description (10-500 chars) required: the page has no meta description to use", "validation", "description");
  const out = await insertListing({ provider_id: adv, name, description, address: url, kind, category, tags, source_url: url, licence_class: "advertiser-submitted" });
  await audit("advertiser:" + adv, "advertiser_listing_add", { advertiser_id: adv, listing_id: out.listing_id, url, category });
  return { listing_id: out.listing_id, name, description, address: url, category, tags, provider_id: adv, robots: "allowed", fetched: true };
}

/** Edit an own listing's category / name / description / tags. Listings are append-only, so this publishes a new version that
 *  supersedes the old one (new embedding, so relevance follows the new category) and carries the live bid, incentive offer and
 *  spend cap over to it. The URL cannot be changed (add a new listing instead). Stats restart on the new listing id. */
export async function editOwnListing(adv: string, lid: string, b: any) {
  const { withMarketLock } = await import("./market");
  if (b?.category !== undefined && !isCategory(b.category)) throw err(400, `category must be one of ${CATEGORY_IDS.join(", ")}`, "validation", "category");
  if (b?.name != null && (typeof b.name !== "string" || !b.name.trim() || b.name.length > 120)) throw err(400, "name <=120 chars", "validation", "name");
  if (b?.description != null && (typeof b.description !== "string" || b.description.trim().length < 10 || b.description.length > 500)) throw err(400, "description 10-500 chars", "validation", "description");
  if (b?.tags != null && (!Array.isArray(b.tags) || b.tags.length > 8 || b.tags.some((x: any) => typeof x !== "string" || !/^[\w .+#-]{1,32}$/.test(x)))) throw err(400, "tags: up to 8 short words", "validation", "tags");
  return withMarketLock(async c => {
    const cur = (await c.query("SELECT * FROM listings l WHERE listing_id=$1 AND NOT EXISTS (SELECT 1 FROM listings n WHERE n.supersedes=l.listing_id)", [lid])).rows[0];
    if (!cur) throw err(404, "listing not found (or already superseded)");
    if (cur.provider_id !== adv) throw err(403, "not your listing");
    const category: string | null = b?.category ?? cur.category;
    if (!category) throw err(400, "category required", "validation", "category");
    const rest = (b?.tags ?? cur.tags as string[]).map((x: string) => String(x).trim().toLowerCase()).filter((x: string) => x && x !== category && x !== cur.category);
    const tags = [category, ...rest];
    const out = await insertListing({ provider_id: adv, name: b?.name?.trim() ?? cur.name, description: b?.description?.trim() ?? cur.description, address: cur.address, kind: cur.kind,
      tags, source_url: cur.source_url, cpi_micro_usdc: Number(cur.cpi_micro_usdc), licence_class: cur.licence_class, category, supersedes: lid }, c);
    const bid = (await c.query("SELECT bid_atomic, paused FROM listing_bid_events WHERE listing_id=$1 ORDER BY seq DESC LIMIT 1", [lid])).rows[0];
    if (bid) await c.query("INSERT INTO listing_bid_events(listing_id,bid_atomic,paused,set_by) VALUES ($1,$2,$3,'listing_edit')", [out.listing_id, bid.bid_atomic, bid.paused]);
    const off = (await c.query("SELECT show_atomic, click_atomic, budget_atomic, expires_at FROM incentive_offers WHERE listing_id=$1 ORDER BY seq DESC LIMIT 1", [lid])).rows[0];
    if (off) await c.query("INSERT INTO incentive_offers(listing_id,show_atomic,click_atomic,budget_atomic,expires_at,set_by) VALUES ($1,$2,$3,$4,$5,'listing_edit')", [out.listing_id, off.show_atomic, off.click_atomic, off.budget_atomic, off.expires_at]);
    await c.query("UPDATE campaign_caps SET listing_id=$2 WHERE listing_id=$1", [lid, out.listing_id]);
    await audit("advertiser:" + adv, "advertiser_listing_edit", { advertiser_id: adv, from: lid, to: out.listing_id, category });
    return { listing_id: out.listing_id, supersedes: lid, name: b?.name?.trim() ?? cur.name, category, tags, carried: { bid: !!bid, incentive: !!off } };
  });
}

/** Optional total spend cap on impression debits for a campaign. since_seq pins the start so a re-set starts a fresh window. */
export async function setSpendCap(adv: string, lid: string, cap: number | null) {
  if (cap === null) { await q("DELETE FROM campaign_caps WHERE listing_id=$1 AND advertiser_id=$2", [lid, adv]); return null; }
  if (!Number.isSafeInteger(cap) || cap <= 0 || cap > limits().max_spend_cap_atomic) throw err(400, `spend_cap_atomic must be an integer 1..${limits().max_spend_cap_atomic}`, "validation", "spend_cap_atomic");
  const seq = await marketSeq(pool);
  await q(`INSERT INTO campaign_caps(listing_id,advertiser_id,spend_cap_atomic,since_seq) VALUES ($1,$2,$3,$4)
    ON CONFLICT (listing_id) DO UPDATE SET spend_cap_atomic=$3, since_seq=$4, set_at=now(), reached_at=NULL`, [lid, adv, cap, seq]);
  return cap;
}
/** Called inside the search transaction (market lock held) after impression debits: pause campaigns whose cap is reached.
 *  Uses the same append-only listing_bid_events path as a manual pause, so ranking/replay see it as an ordinary market event. */
export async function enforceSpendCaps(c: { query: any }, listingIds: string[]) {
  const ids = [...new Set(listingIds)]; if (!ids.length) return;
  const caps = (await c.query("SELECT listing_id, spend_cap_atomic::text cap, since_seq FROM campaign_caps WHERE listing_id = ANY($1) AND reached_at IS NULL", [ids])).rows;
  for (const k of caps) {
    const spent = Number((await c.query("SELECT COALESCE(-SUM(delta_atomic),0)::text s FROM balance_ledger WHERE listing_id=$1 AND kind='impression_debit' AND seq > $2", [k.listing_id, k.since_seq])).rows[0].s);
    if (spent < Number(k.cap)) continue;
    const cur = await currentBid(c, k.listing_id);
    if (!cur.paused) await c.query("INSERT INTO listing_bid_events(listing_id,bid_atomic,paused,set_by) VALUES ($1,$2,true,'spend_cap')", [k.listing_id, cur.bid_atomic]);
    await c.query("UPDATE campaign_caps SET reached_at=now() WHERE listing_id=$1", [k.listing_id]);
  }
}
export async function capsFor(adv: string) {
  const r = await q("SELECT listing_id, spend_cap_atomic::text cap, reached_at, since_seq FROM campaign_caps WHERE advertiser_id=$1", [adv]);
  const out: Record<string, { spend_cap_atomic: number; reached_at: string | null; spent_atomic: number }> = {};
  for (const k of r) out[k.listing_id] = { spend_cap_atomic: Number(k.cap), reached_at: k.reached_at, spent_atomic: Number((await q("SELECT COALESCE(-SUM(delta_atomic),0)::text s FROM balance_ledger WHERE listing_id=$1 AND kind='impression_debit' AND seq > $2", [k.listing_id, k.since_seq]))[0].s) };
  return out;
}
/** Self-serve top-up gate: minimum prepay and per-wallet / per-IP rate limits. Called by the top-up route. */
export async function topupGuard(adv: string, ip: string, amount: number) {
  const a = (await q("SELECT created_via, wallet FROM advertisers WHERE advertiser_id=$1", [adv]))[0];
  if (!a || a.created_via !== "self_serve") return;
  const L = limits();
  if (amount < L.min_prepay_atomic) throw err(400, `minimum prepay for self-serve advertisers is ${L.min_prepay_atomic} atomic (${L.min_prepay_atomic / 1e6} test USDC)`, "below_min_prepay", "amount_atomic");
  rateLimit("adv-topup-w:" + (a.wallet ?? adv), L.topup_per_wallet_hour, 3_600_000); rateLimit("adv-topup-ip:" + ip, L.topup_per_ip_hour, 3_600_000);
}

export function advertiserSignupRouter(advAuth: express.RequestHandler) {
  const r = express.Router();
  const pub = (req: express.Request) => process.env.PUBLIC_BASE_URL?.replace(/\/$/, "") ?? `${req.protocol}://${req.get("host")}`;
  r.get("/v1/advertisers/signup", h(async (req, res) => { res.json(await signupInfo(pub(req))); }));
  r.post("/v1/advertisers/signup", requireSession(), h(async (req, res) => {
    const out = await signupAdvertiser(res.locals.session, clientIp(req), req.body);
    if (out.status === 201 && (out.body as any)?.advertiser_id) {   // preview: one-time testnet starter credit (STARTER_CREDIT_ATOMIC; off by default)
      const sc = await (await import("./workbench")).grantStarterCredit((out.body as any).advertiser_id).catch((e: any) => { console.error("starter credit", e?.message ?? e); return null; });
      if (sc) (out.body as any).starter_credit = sc;
    }
    res.status(out.status).json(out.body);
  }));
  r.post("/v1/advertisers/me/listings", advAuth, h(async (req, res) => {
    const s = await q("SELECT created_via, wallet FROM advertisers WHERE advertiser_id=$1", [res.locals.adv]);
    const out = await addOwnListing(res.locals.adv, s[0]?.wallet ?? res.locals.adv, clientIp(req), req.body);
    res.status(201).json(out);
  }));
  r.put("/v1/advertisers/me/listings/:lid", advAuth, h(async (req, res) => { res.json(await editOwnListing(res.locals.adv, String(req.params.lid), req.body)); }));
  r.get("/v1/categories", h(async (_req, res) => { res.json({ categories: CATEGORIES }); }));
  r.get("/v1/advertisers/me/limits", advAuth, h(async (_req, res) => { const L = limits(); res.json({ min_prepay_atomic: L.min_prepay_atomic, max_listings: L.max_listings }); }));
  return r;
}
