// BE-18: admin overview at /admin (mounted behind the same HTTP basic auth as /dashboard). Users and roles, calls, and a
// finance board, all read from the database (TESTNET USDC). No secrets, key material, password hashes, IPs or IP hashes are
// read; emails are masked and wallets shortened. The full operations console stays at /dashboard.
import express from "express";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { pool } from "./db";
import { LEDGER } from "./financials";
import { agentKeyRequired } from "./apikeys-store";

const q = async (sql: string, p: any[] = []) => (await pool.query(sql, p)).rows;
/** a***@example.com: first character of the local part + the domain. */
export const maskEmail = (e: string | null) => { if (!e) return null; const [l, d] = String(e).split("@"); return d ? (l.slice(0, 1) || "?") + "***@" + d : "***"; };
export const shortWallet = (w: string | null) => !w ? null : /^0x[0-9a-fA-F]{40}$/.test(w) ? w.slice(0, 6) + "…" + w.slice(-4) : String(w).slice(0, 10) + "…";
const who = (principal: string | null, email?: string | null) => !principal ? null : principal.startsWith("email:") ? (email ? maskEmail(email) : "email account") : shortWallet(principal);
const n = (v: any) => Number(v ?? 0);
const TODAY = `(at AT TIME ZONE 'Europe/London')::date = (now() AT TIME ZONE 'Europe/London')::date`;

export async function overview() {
  // ---------- users & roles ----------
  // A user is an email account, or a wallet that has signed in to the portal. Role: Advertiser when the user owns an
  // advertiser account, otherwise Publisher (internal portal role 'agent_owner').
  const users = await q(`WITH u AS (
      SELECT 'email:' || a.account_id AS principal, 'email' AS kind, a.email, a.email_verified_at IS NOT NULL AS verified, a.advertiser_id, a.created_at FROM portal_accounts a
      UNION ALL
      SELECT s.address, 'wallet', NULL, true, max(w.advertiser_id), min(s.created_at) FROM portal_sessions s LEFT JOIN advertiser_wallets w ON w.address = s.address
       WHERE s.address LIKE '0x%' GROUP BY s.address)
    SELECT u.principal, u.kind, u.email, u.verified, u.advertiser_id, u.created_at, CASE WHEN u.advertiser_id IS NOT NULL THEN 'advertiser' ELSE 'publisher' END AS record_role,
           (SELECT CASE WHEN array_length(ps.roles,1) = 1 THEN CASE ps.roles[1] WHEN 'advertiser' THEN 'advertiser' WHEN 'agent_owner' THEN 'publisher' END END FROM portal_sessions ps WHERE ps.address = u.principal ORDER BY ps.created_at DESC LIMIT 1) AS signin_role,
           k.role AS key_role, k.last_used_at AS key_last_used, k.calls::int AS key_calls,
           (SELECT max(ps.created_at) FROM portal_sessions ps WHERE ps.address = u.principal) AS last_sign_in,
           (SELECT count(*)::int FROM requests r WHERE r.publisher_principal = u.principal) AS attributed_calls
      FROM u LEFT JOIN user_api_keys k ON k.principal = u.principal ORDER BY u.created_at DESC`);
  // Role = the role chosen at the user's latest sign-in (BE-17 sessions carry exactly one role); users with no single-role sign-in yet
  // fall back to their records (owns an advertiser account => Advertiser, otherwise Publisher).
  for (const u of users) { u.role = u.signin_role ?? u.record_role; u.role_source = u.signin_role ? "sign-in" : "records"; }
  const count = (f: (u: any) => boolean) => users.filter(f).length;
  const wk = Date.now() - 7 * 86400_000;
  const advertisers = await q(`SELECT coalesce(created_via,'api_key') AS key, count(*)::int AS n FROM advertisers GROUP BY 1 ORDER BY 2 DESC`);
  const agents = (await q(`SELECT count(DISTINCT agent_id)::int AS agent_ids, count(DISTINCT lower(payer))::int AS payer_wallets FROM requests`))[0];
  const keys = await q(`SELECT role AS key, count(*)::int AS n, coalesce(sum(calls),0)::int AS calls FROM user_api_keys WHERE principal NOT LIKE 'service:%' GROUP BY 1 ORDER BY 1`);
  const services = (await q(`SELECT principal, calls::int AS calls, last_used_at, created_at FROM user_api_keys WHERE principal LIKE 'service:%' ORDER BY principal`)).map(s => ({ service: s.principal.slice(8), uses: s.calls, last_used: s.last_used_at, since: s.created_at }));
  const userBlock = {
    total: users.length, new_7d: count(u => new Date(u.created_at).getTime() > wk),
    by_role: { advertiser: count(u => u.role === "advertiser"), publisher: count(u => u.role === "publisher") },
    by_record: { advertiser_account: count(u => u.record_role === "advertiser"), no_advertiser_account: count(u => u.record_role === "publisher") }, role_from_records: count(u => u.role_source === "records"),
    by_sign_in: { email: count(u => u.kind === "email"), email_unverified: count(u => u.kind === "email" && !u.verified), wallet: count(u => u.kind === "wallet") },
    api_keys: keys, service_publishers: services, advertiser_accounts: advertisers, agents_seen: agents,
    recent: users.slice(0, 50).map(u => ({ user: who(u.principal, u.email), kind: u.kind, verified: u.verified, role: u.role, role_source: u.role_source, advertiser_id: u.advertiser_id,
      api_key: u.key_role ?? null, key_calls: u.key_calls ?? 0, key_last_used: u.key_last_used, attributed_calls: u.attributed_calls, created_at: u.created_at, last_sign_in: u.last_sign_in })),
  };

  // ---------- calls ----------
  const rq = (await q(`SELECT count(*)::int total,
      count(*) FILTER (WHERE (received_at AT TIME ZONE 'Europe/London')::date = (now() AT TIME ZONE 'Europe/London')::date)::int today,
      count(*) FILTER (WHERE received_at > now() - interval '7 days')::int d7, count(*) FILTER (WHERE received_at > now() - interval '30 days')::int d30,
      count(*) FILTER (WHERE payment_method='per_query')::int per_query, count(*) FILTER (WHERE payment_method='credits')::int credits,
      count(*) FILTER (WHERE payment_status='settled')::int settled, count(*) FILTER (WHERE payment_status IN ('verified','settle_unknown'))::int pending,
      count(*) FILTER (WHERE payment_status='settle_failed')::int failed, count(*) FILTER (WHERE payment_mode='mock')::int mock,
      count(*) FILTER (WHERE publisher_principal IS NOT NULL)::int with_publisher_key, count(*) FILTER (WHERE agent_id='demo-chat')::int demo_chat
    FROM requests`))[0];
  const daily = await q(`SELECT to_char(d, 'YYYY-MM-DD') AS day, coalesce(c.n,0)::int AS searches FROM generate_series((now() AT TIME ZONE 'Europe/London')::date - 13, (now() AT TIME ZONE 'Europe/London')::date, interval '1 day') d
      LEFT JOIN (SELECT (received_at AT TIME ZONE 'Europe/London')::date AS day, count(*) n FROM requests WHERE received_at > now() - interval '15 days' GROUP BY 1) c ON c.day = d::date ORDER BY 1`);
  const topAgents = await q(`SELECT coalesce(agent_id,'(none)') AS agent, count(*)::int AS searches, count(*) FILTER (WHERE received_at > now() - interval '7 days')::int AS d7, max(received_at) AS last_seen
      FROM requests GROUP BY 1 ORDER BY 2 DESC LIMIT 10`);
  const topPublishers = (await q(`SELECT r.publisher_principal AS p, a.email, count(*)::int AS searches FROM requests r LEFT JOIN portal_accounts a ON 'email:' || a.account_id = r.publisher_principal
      WHERE r.publisher_principal IS NOT NULL GROUP BY 1,2 ORDER BY 3 DESC LIMIT 10`)).map(x => ({ publisher: who(x.p, x.email), searches: x.searches }));
  const api = (await q(`SELECT count(*) FILTER (WHERE at > now() - interval '24 hours')::int h24, count(*)::int d7,
      count(*) FILTER (WHERE status >= 400 AND status < 500)::int e4xx, count(*) FILTER (WHERE status >= 500)::int e5xx FROM api_log WHERE at > now() - interval '7 days'`))[0];
  const routes = await q(`SELECT method || ' ' || route AS route, count(*)::int AS calls, count(*) FILTER (WHERE status >= 400)::int AS errors, round(avg(ms))::int AS avg_ms
      FROM api_log WHERE at > now() - interval '7 days' GROUP BY 1 ORDER BY 2 DESC LIMIT 12`);
  const callBlock = { searches: rq, daily, top_agents: topAgents, top_publishers: topPublishers, api_7d: { ...api, top_routes: routes }, agent_key_required: agentKeyRequired() };

  // ---------- finance (USDC atomic, 6 dp; TESTNET) ----------
  const L = await q(`SELECT type, status, mode, count(*)::int AS n, coalesce(sum(amount_atomic),0)::text AS atomic,
      coalesce(sum(amount_atomic) FILTER (WHERE at > now() - interval '7 days'),0)::text AS atomic_7d,
      coalesce(sum(amount_atomic) FILTER (WHERE ${TODAY}),0)::text AS atomic_today FROM (${LEDGER}) x GROUP BY 1,2,3`);
  const sum = (f: (r: any) => boolean, k: "atomic" | "atomic_7d" | "atomic_today" = "atomic") => L.filter(f).reduce((a, r) => a + n(r[k]), 0);
  const cnt = (f: (r: any) => boolean) => L.filter(f).reduce((a, r) => a + r.n, 0);
  const isQ = (r: any) => r.type === "agent_query_payment";
  const win = (k: "atomic" | "atomic_7d" | "atomic_today") => {
    const query_settled = sum(r => isQ(r) && r.status === "settled", k), ad_spend = sum(r => r.type === "advertiser_impression_charge", k);
    return { query_fees_settled: query_settled, query_fees_pending: sum(r => isQ(r) && r.status !== "settled" && r.status !== "settle_failed", k), query_fees_failed: sum(r => isQ(r) && r.status === "settle_failed", k),
      advertiser_spend: ad_spend, agent_credit_topups: sum(r => r.type === "agent_credit_topup", k), data_feed_sales: sum(r => r.type === "data_feed_purchase", k),
      advertiser_topups_onchain: sum(r => r.type === "advertiser_topup" && r.mode === "x402", k), advertiser_topups_mock: sum(r => r.type === "advertiser_topup" && r.mode !== "x402", k),
      admin_test_credits: sum(r => r.type === "advertiser_admin_credit" || r.type === "agent_credit_admin", k),
      total_revenue: query_settled + ad_spend };
  };
  const adv = await q(`SELECT b.advertiser_id, a.name, coalesce(sum(b.delta_atomic),0)::text AS balance,
      coalesce(-sum(b.delta_atomic) FILTER (WHERE b.kind='impression_debit'),0)::text AS spend,
      coalesce(sum(b.delta_atomic) FILTER (WHERE b.kind='topup_x402'),0)::text AS topped_up FROM balance_ledger b LEFT JOIN advertisers a USING (advertiser_id)
      GROUP BY 1,2 ORDER BY 4 DESC, 3 DESC LIMIT 10`);
  const advTot = (await q(`SELECT coalesce(sum(delta_atomic),0)::text AS t, count(DISTINCT advertiser_id)::int AS n FROM balance_ledger`))[0];
  const cred = (await q(`SELECT coalesce(sum(delta_atomic),0)::text AS t, count(*)::int AS n FROM (SELECT wallet, sum(delta_atomic) delta_atomic FROM search_credit_ledger GROUP BY 1) w WHERE delta_atomic > 0`))[0];
  const pool_ = await q(`SELECT kind AS key, count(*)::int AS n, coalesce(sum(amount_atomic),0)::text AS atomic FROM incentive_pool_ledger GROUP BY 1 ORDER BY 1`);
  // publisher/agent click incentives: per-entry state from the click-server ledger (held = 14-day holdback, review, vested, clawed back, paid)
  let earnings: any = { totals: null, top_wallets: [] as any[], error: null as string | null };
  try {
    const { pgEngine } = await import("./clicks");
    const { balances } = await import(pathToFileURL(join(__dirname, "..", "..", "click-server", "src", "ledger.js")).href);
    const e = await pgEngine(pool);
    earnings.totals = await balances(e.store, null);
    const top = await q(`SELECT agent_wallet FROM incentive_ledger WHERE kind IN ('accrue_held','review_hold') GROUP BY 1 ORDER BY sum(delta_atomic) DESC LIMIT 10`);
    for (const t of top) earnings.top_wallets.push({ wallet: shortWallet(t.agent_wallet), ...(await balances(e.store, t.agent_wallet)) });
  } catch (err: any) { earnings.error = "click ledger unavailable: " + String(err?.message ?? err).slice(0, 120); }
  const financeBlock = {
    network: "EVM TESTNETS ONLY (Base Sepolia etc.): test USDC, no real funds", units: "USDC atomic (6 decimals)",
    all: win("atomic"), d7: win("atomic_7d"), today: win("atomic_today"),
    counts: { paid_queries: cnt(isQ), charged_impressions: cnt(r => r.type === "advertiser_impression_charge"), advertiser_topups: cnt(r => r.type === "advertiser_topup") },
    balances: { advertiser_prepaid_outstanding: n(advTot.t), advertisers_with_ledger: advTot.n, agent_search_credit_outstanding: n(cred.t), credit_wallets_with_balance: cred.n },
    advertisers: adv.map(a => ({ advertiser_id: a.advertiser_id, name: a.name, balance: n(a.balance), spend: n(a.spend), topped_up_onchain: n(a.topped_up) })),
    incentive_pool: pool_, publisher_earnings: earnings,
    notes: {
      total_revenue: "Settled agent query fees + advertiser impression charges (the same definition as the /dashboard finance tab).",
      advertiser_spend: "Impression charges debited from advertisers' prepaid balances (no chain transaction per impression).",
      balances: "Outstanding = money received (or test-credited) and not yet consumed: owed to advertisers / agents until used.",
      admin_test_credits: "Manual test credits: spendable balance, but no funds moved.",
      publisher_earnings: "Click incentives owed to agent wallets (publishers): held = 14-day holdback, review = under click review.",
    },
  };
  return { generated_at: new Date().toISOString(), testnet: true, users: userBlock, calls: callBlock, finance: financeBlock };
}

export function adminOverviewRouter() {
  const r = express.Router();
  r.get("/", (req, res) => req.originalUrl.split("?")[0].endsWith("/") ? res.sendFile(join(__dirname, "..", "public", "admin.html")) : res.redirect(301, "/admin/"));
  r.get("/api/overview", async (_req, res, next) => { try { res.json(await overview()); } catch (e) { next(e); } });
  return r;
}
