// One API key per portal user (BE-18): storage, lookup and the agent-call guard. No portal imports (portal.ts uses this).
// Roles: "advertiser" (portal role 'advertiser') and "publisher" (portal role 'agent_owner', shown to users as Publisher).
import type express from "express";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { pool } from "./db";
import { sha256 } from "./canonical";

export type KeyRole = "advertiser" | "publisher";
export const KEY_PREFIX: Record<KeyRole, string> = { advertiser: "bk_adv_", publisher: "bk_pub_" };
export const USER_KEY_RE = /^bk_(adv|pub)_[0-9a-f]{48}$/;
/** Portal session roles -> key roles. 'agent_owner' is the internal name of the Publisher role ('publisher' accepted too). */
export const keyRolesOf = (roles: string[]): KeyRole[] => [...new Set(roles.flatMap(r => r === "agent_owner" || r === "publisher" ? ["publisher" as const] : r === "advertiser" ? ["advertiser" as const] : []))];
export const roleOfKey = (k: string): KeyRole | null => k.startsWith(KEY_PREFIX.advertiser) ? "advertiser" : k.startsWith(KEY_PREFIX.publisher) ? "publisher" : null;
const hintOf = (k: string) => k.slice(0, 11) + "…" + k.slice(-4);

/** A user key from X-Botiny-Key, or Authorization: Bearer bk_adv_/bk_pub_ (other bearer kinds, e.g. bck_/bts_/adv_, are ignored). */
export function userKeyFrom(req: express.Request): string | null {
  const x = req.get("X-Botiny-Key"); if (x) return x.trim();
  const m = /^Bearer (bk_(?:adv|pub)_\S*)$/.exec(req.get("authorization") ?? "");
  return m ? m[1] : null;
}
export interface UserKey { principal: string; role: KeyRole; advertiser_id: string | null }
/** Resolve a key (counts the use). null for malformed, unknown, replaced or revoked keys. */
export async function lookupUserKey(key: string | null | undefined): Promise<UserKey | null> {
  if (!key || !USER_KEY_RE.test(key)) return null;
  const r = (await pool.query("UPDATE user_api_keys SET last_used_at=now(), calls=calls+1 WHERE key_hash=$1 RETURNING principal, role, advertiser_id", [sha256(key)])).rows[0];
  return r ?? null;
}
export async function userKeyOf(principal: string) {
  const r = (await pool.query("SELECT role, key_hint, advertiser_id, created_at, last_used_at, calls::int AS calls, generation FROM user_api_keys WHERE principal=$1", [principal])).rows[0];
  return r ?? null;
}
/** Issue (or replace) the principal's single key. The plaintext is returned once and never stored. */
export async function issueUserKey(principal: string, role: KeyRole, advertiser_id: string | null) {
  const api_key = KEY_PREFIX[role] + randomBytes(24).toString("hex");
  const r = (await pool.query(`INSERT INTO user_api_keys(principal, role, key_hash, key_hint, advertiser_id) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (principal) DO UPDATE SET role=EXCLUDED.role, key_hash=EXCLUDED.key_hash, key_hint=EXCLUDED.key_hint, advertiser_id=EXCLUDED.advertiser_id,
        created_at=now(), last_used_at=NULL, calls=0, generation=user_api_keys.generation+1
      RETURNING role, key_hint, advertiser_id, created_at, generation`, [principal, role, sha256(api_key), hintOf(api_key), role === "advertiser" ? advertiser_id : null])).rows[0];
  return { api_key, ...r, replaced: r.generation > 1 };
}
export async function revokeUserKey(principal: string) {
  return (await pool.query("DELETE FROM user_api_keys WHERE principal=$1 RETURNING role, key_hint", [principal])).rows[0] ?? null;
}

/** Agent search calls (POST /v1/recommend, POST /mcp) REQUIRE a publisher API key. AGENT_KEY_REQUIRED=0 switches the requirement off
 *  (local development and the legacy unit tests only; never set it on a deployed server). */
export const agentKeyRequired = () => process.env.AGENT_KEY_REQUIRED !== "0";
/** Agent-call guard: a valid publisher key (X-Botiny-Key or Authorization: Bearer bk_pub_...) is mandatory and attributes the search to
 *  that publisher (res.locals.publisher). A missing, malformed, unknown/revoked or advertiser key is refused here, BEFORE the x402
 *  payment gate, so a refused call never takes a payment. There is no loopback exemption: the demo chat and sim agents send keys. */
/** In-process attribution for the portal test agents (src/workbench.ts): the API calls its own /v1/recommend over loopback and
 *  names the signed-in owner. The token is random per process, never logged or sent anywhere else, so outside callers cannot use it. */
const INTERNAL_TOKEN = randomBytes(32).toString("hex");
export const internalAttribution = (principal: string) => ({ "X-Botiny-Internal": INTERNAL_TOKEN, "X-Botiny-On-Behalf": principal });
function internalPrincipal(req: express.Request): string | null {
  const t = req.get("X-Botiny-Internal"), p = req.get("X-Botiny-On-Behalf");
  if (!t || !p || t.length !== INTERNAL_TOKEN.length) return null;
  const ip = req.socket?.remoteAddress ?? "";
  if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip)) return null;
  return timingSafeEqual(Buffer.from(t), Buffer.from(INTERNAL_TOKEN)) && /^(email:acc_[0-9a-f]{16}|0x[0-9a-f]{40}|service:[a-z0-9-]{1,40})$/.test(p) ? p : null;
}
export function agentKeyGuard(): express.RequestHandler {
  return async (req, res, next) => {
    try {
      const ip = internalPrincipal(req);
      if (ip) { res.locals.publisher = ip; (req as any).botinyPublisher = ip; return next(); }
      const k = userKeyFrom(req);
      if (k) {
        if (roleOfKey(k) === "advertiser") { res.locals.error = "advertiser key on agent call"; return void res.status(403).json({ error: "publisher_key_required", message: "agents must use a publisher API key (bk_pub_...); this is an advertiser key" }); }
        const u = await lookupUserKey(k);
        if (!u || u.role !== "publisher") { res.locals.error = "publisher key invalid"; return void res.status(401).json({ error: "publisher_key_invalid", message: "unknown, replaced or revoked publisher API key" }); }
        res.locals.publisher = u.principal; (req as any).botinyPublisher = u.principal;
        return next();
      }
      if (agentKeyRequired()) { res.locals.error = "publisher key required";
        return void res.status(401).json({ error: "publisher_key_required", message: "agent calls need the publisher's API key: send X-Botiny-Key: bk_pub_... (generate it in the portal dashboard). Payment (x402 or a search-credit key) is still required as well." }); }
      next();
    } catch (e) { next(e); }
  };
}
