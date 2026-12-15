// BE-18: the user's single API key, managed from the portal dashboard (a signed-in session only; a key cannot manage keys).
//   GET    /v1/me/api-key   -> the current key's metadata (never the key) + which role a new key would get
//   POST   /v1/me/api-key   -> issue / regenerate (replaces the old key at once); body { role?: "advertiser" | "publisher" }
//   DELETE /v1/me/api-key   -> revoke
// The key's role follows the role the user signed in as. Until sessions carry one chosen role (BE-17), a session holding
// both roles must say which one (body.role, or the portal page's context); a session holding one role gets that role.
import express from "express";
import { requireSession, advertiserOfWallet, rateLimit, type Session } from "./portal";
import { keyRolesOf, userKeyOf, issueUserKey, revokeUserKey, agentKeyRequired, type KeyRole } from "./apikeys-store";
import { audit } from "./wallets";

const err = (status: number, message: string, code: string) => Object.assign(new Error(message), { status, code });
const h = (fn: (req: express.Request, res: express.Response) => Promise<any>) => async (req: express.Request, res: express.Response) => {
  try { await fn(req, res); } catch (e: any) { if (e?.retryAfter) res.set("Retry-After", String(e.retryAfter)); res.locals.error = String(e?.message ?? e); res.status(e?.status ?? 500).json({ error: e?.code ?? "error", message: String(e?.message ?? e) }); }
};
export const ROLE_LABEL: Record<KeyRole, string> = { advertiser: "Advertiser", publisher: "Publisher" };
export const UNLOCKS: Record<KeyRole, string> = {
  advertiser: "Advertiser API: /v1/advertisers/me/* (account, listings, bids, campaigns, incentives, top-up). Send Authorization: Bearer <key>.",
  publisher: "Publisher API: /v1/agents/me/* (your agents, stats, requests, earnings, appeals) with Authorization: Bearer <key>; your agents send it as X-Botiny-Key on POST /v1/recommend and POST /mcp (payment is still x402 or a search-credit key).",
};
/** Which key role this session gets. A session's own chosen role (s.role / s.active_role, if a later sign-in adds one) wins. */
export function keyRoleFor(s: Session, requested: unknown): KeyRole {
  const allowed = keyRolesOf(s.roles);
  const chosen = (s as any).active_role ?? (s as any).role;
  if (chosen) { const c = keyRolesOf([String(chosen)])[0]; if (c && allowed.includes(c)) return c; }
  if (requested != null && requested !== "") {
    const r = String(requested) as KeyRole;
    if (r !== "advertiser" && r !== "publisher") throw err(400, "role must be advertiser or publisher", "validation");
    if (!allowed.includes(r)) throw err(403, `you are not signed in as ${ROLE_LABEL[r]}`, "role_required");
    return r;
  }
  if (allowed.length === 1) return allowed[0];
  if (!allowed.length) throw err(403, "sign in as an Advertiser or a Publisher to get an API key", "role_required");
  throw err(400, "choose the key's role: advertiser or publisher", "role_ambiguous");
}
const view = (k: any) => k ? { role: k.role, role_label: ROLE_LABEL[k.role as KeyRole], key_hint: k.key_hint, advertiser_id: k.advertiser_id,
  created_at: k.created_at, last_used_at: k.last_used_at, calls: Number(k.calls ?? 0), unlocks: UNLOCKS[k.role as KeyRole] } : null;

export function apiKeyRouter() {
  const r = express.Router();
  r.get("/v1/me/api-key", requireSession(), h(async (_req, res) => {
    const s: Session = res.locals.session;
    res.set("Cache-Control", "no-store").json({ key: view(await userKeyOf(s.address)), roles: keyRolesOf(s.roles), agent_key_required: agentKeyRequired(), one_key_per_user: true });
  }));
  r.post("/v1/me/api-key", requireSession(), h(async (req, res) => {
    const s: Session = res.locals.session;
    rateLimit("apikey:" + s.address, Number(process.env.RL_APIKEY_ISSUE ?? 10), 60 * 60_000);
    const role = keyRoleFor(s, req.body?.role);
    const adv = role === "advertiser" ? await advertiserOfWallet(s.address) : null;
    if (role === "advertiser" && !adv) throw err(403, "create your advertiser account first (Advertiser sign-up)", "advertiser_account_missing");
    const k = await issueUserKey(s.address, role, adv);
    await audit("portal:" + s.address, k.replaced ? "user_api_key_regenerate" : "user_api_key_issue", { role, key_hint: k.key_hint, advertiser_id: adv });
    res.set("Cache-Control", "no-store").status(201).json({ api_key: k.api_key, shown_once: true, replaced_previous: k.replaced,
      key: view({ ...k, calls: 0, last_used_at: null }), note: "Copy it now: Botiny stores only a hash and cannot show it again. Generating a new key replaces this one at once." });
  }));
  r.delete("/v1/me/api-key", requireSession(), h(async (_req, res) => {
    const s: Session = res.locals.session;
    const k = await revokeUserKey(s.address); if (!k) throw err(404, "you have no API key", "no_key");
    await audit("portal:" + s.address, "user_api_key_revoke", { role: k.role, key_hint: k.key_hint });
    res.json({ revoked: true, role: k.role, key_hint: k.key_hint });
  }));
  return r;
}
