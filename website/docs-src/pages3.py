from lib import *
from lib import _b
import json as _j

def ep(method, path, desc, rows=None, extra=""):
    cls = {"GET": "get", "POST": "post", "PUT": "put", "DELETE": "del"}[method]
    kv = ""
    desc = _b(desc)
    if rows:
        kv = "<dl class=\"kv\">" + "".join(f"<dt>{k}</dt><dd>{_b(v)}</dd>" for k, v in rows) + "</dl>"
    return f'<div class="ep"><div class="h"><span class="tag {cls}">{method}</span><code>{path}</code><span class="d">{desc}</span></div><div class="b">{kv}{extra}</div></div>'

def api():
    t = lambda *a: " ".join(a)
    body = f'''
<p>Base URL: <code>{BASE}</code>. All bodies are JSON. Amounts are USDC atomic units with 6 decimals (<code>1000</code> = 0.001 USDC). Every example response in these docs was taken from the live preview unless it says otherwise.</p>
{note("blue", "<b>Conventions.</b> Errors have the shape <code>{\"error\": \"&lt;machine_code&gt;\", \"message\": \"human text\"}</code> (plus extra fields on some). Rate limits return <code>429 rate_limited</code> with a <code>Retry-After</code> header. Unknown routes return <code>404 not_found</code>. Prices are read from versioned settings, so read them live rather than hard-coding.")}

<h2 id="auth">Authentication at a glance</h2>
{table(["Credential", "Looks like", "Used for", "Get it from"], [
  ["x402 payment", "<code>X-PAYMENT</code> + <code>X-TOS-ACCEPT</code> + <code>X-TOS-SALT</code>", "Pay per query, top-ups, data feed", "Sign a 402 challenge"],
  ["Search credit key", "<code>Bearer bck_…</code>", "Search and MCP without per-call signing", "<code>POST /v1/credits/topup</code>"],
  ["Data feed key", "<code>Bearer bfk_…</code>", "Bulk catalogue feed", "<code>POST /v1/feed/subscribe</code>"],
  ["Portal session", "Cookie <code>botiny_session</code> or <code>Bearer bts_…</code>", "Agent owner and advertiser portal calls", "SIWE sign-in"],
  ["Advertiser key", "<code>Bearer adv_…</code>", "Advertiser API", "Optional, for scripts: issued by operators. Self-serve advertisers use a wallet session instead"],
  ["Signed agent request", "<code>X-Agent-Wallet</code> / <code>-Timestamp</code> / <code>-Signature</code>", "Click proofs, earnings", "Sign with the paying wallet"],
])}

<h2 id="search">Search and audit</h2>
{ep("POST", "/v1/recommend", "Ranked recommendations. <b>0.001 USDC</b> per query.", [
  ("Auth", "x402 payment, or <code>Bearer bck_…</code> credit key"),
  ("Body", "<code>query</code> string, required, trimmed and Unicode-normalised, first 1,000 chars used<br><code>k</code> integer 1 to 20, default 5"),
  ("Headers", "<code>X-PAYMENT</code>, <code>X-TOS-ACCEPT</code>, <code>X-TOS-SALT</code> (x402 path)<br><code>X-Agent-Id</code> optional agent name · <code>X-Agent-Channel</code> optional channel"),
  ("Nonce binding", "route <code>/v1/recommend</code>, params = the request body"),
  ("200", "<code>{{request_id, response_hash, response, click_links[], payment, tos}}</code>. With a credit key, <code>payment</code> is <code>{{method:\"credits\", debited_atomic, credit_balance_atomic, queries_remaining}}</code>."),
  ("Errors", "400 <code>validation</code> · 401 <code>credit_key_invalid</code> · 402 <code>payment_required</code> (also <code>tos_*</code>, <code>invalid_*</code>, <code>nonce_reused</code>) · 402 <code>settlement_failed</code> · 202 <code>settle_unknown</code> · 403 banned · 409 payment already used · 429 · 500 <code>internal_error</code>"),
])}
{ep("GET", "/v1/requests/:id", "Public audit record of one request.", [
  ("Auth", "none for settled requests; unsettled ones show only hashes and status unless you prove you are the payer"),
  ("Payer proof", "<code>X-Payer-Signature</code>: EIP-191 signature of <code>botiny:request:&lt;id&gt;:&lt;ts&gt;</code> by the paying wallet, plus <code>X-Payer-Timestamp</code> (unix seconds, ±300 s). Smart-contract wallets are checked with EIP-1271."),
  ("200", "request and response hashes, pinned <code>catalogue_seq</code> / <code>market_seq</code> / <code>settings_version</code>, canonical request, payment status and network, <code>settle_tx</code>, ToS proof, <code>impressions[]</code>. The payer address is shortened and also given as <code>payer_sha256</code>."),
  ("Errors", "404 <code>not_found</code> · 429"),
])}
{ep("GET", "/v1/requests/:id/replay", "Recompute the ranking and compare hashes.", [
  ("200", "<code>{{logged_hash, replayed_hash, match, result: \"MATCH\"|\"MISMATCH\", request_hash_ok, payment_status, catalogue_seq, market_seq, settings_version, ranker_version, tos, payment}}</code>. For an unsettled request and a non-payer, only the logged hashes and status are returned with <code>restricted: true</code>."),
  ("Errors", "404 <code>not_found</code> · 409 <code>replay_failed</code> (this build cannot call the logged ranker or embedding) · 429"),
])}

<h2 id="health">Service information</h2>
{ep("GET", "/v1/health", "Mode, active chains, payee and relayer addresses.", [("200", "<code>{{ok, payment_mode, network, settlement, chains[{{network, caip2, settle_via}}], pay_to, relayer}}</code>")])}
{ep("GET", "/v1/chains", "Every configured test chain and which are active.", [("200", "<code>{{chains[{{key, caip2, chainId, label, usdc, eip712, explorer, native, testnet, enabled}}], active[]}}</code>. Only chains whose relayer has gas appear in a 402. Today that is Base Sepolia.")])}
{ep("GET", "/v1/terms", "Current Terms of Service (agent / API-consumer, and advertiser) with hashes.", [("200", "<code>{{agent:{{version, url, sha256, accept}}, advertiser:{{…}}}}</code>")])}
{ep("GET", "/v1/terms/:version", "Full Terms text for an agent (API-consumer) version.", [("Also", "<code>/v1/terms/advertiser/:version</code>. <code>:version</code> may be <code>current</code>."), ("200", "<code>text/plain</code> with headers <code>X-TOS-SHA256</code> and <code>X-TOS-VERSION</code>"), ("Errors", "404")])}
{ep("GET", "/v1/pricing/impression-base", "Advertiser impression pricing and slot count.", [("200", "<code>{{fixed_cpi_atomic, max_bid_atomic, promoted_slots, settings_version, impression_cost, asset, decimals}}</code>")])}
{ep("GET", "/v1/tos/advertiser/latest", "Current advertiser Terms descriptor.", [("200", "<code>{{kind, version, url, sha256, accept}}</code>")])}

<h2 id="credits">Prepaid credits</h2>
{ep("GET", "/v1/credits/pricing", "Pack price and queries per pack.", [("200", "<code>{{pack_price_atomic, pack_credit_atomic, query_price_atomic, queries_per_pack, topup, tos_params, refunds}}</code>")])}
{ep("POST", "/v1/credits/topup", "Buy a credit pack. <b>1 USDC → 1,000 queries</b>.", [
  ("Auth", "x402 payment, nonce route <code>/v1/credits/topup</code>, params <code>{{\"pack_price_atomic\": 1000000}}</code>"),
  ("Query", "<code>rotate_key=1</code> issues a new <code>bck_</code> key"),
  ("200", "<code>{{wallet, paid_atomic, credited_atomic, balance_atomic, queries_remaining, api_key, api_key_note, settle_tx, network, settle_via, tos, refunds}}</code>. <code>api_key</code> is shown once, only on the first top-up or after rotation."),
  ("Errors", "402 · 202 <code>settle_unknown</code> (credited automatically if it settled) · 409 · 429 · no refunds"),
])}
{ep("GET", "/v1/credits/me", "Balance and recent usage.", [("Auth", "<code>Bearer bck_…</code>"), ("Errors", "401 <code>credit_key_required</code>")])}

<h2 id="mcp">MCP</h2>
{ep("POST", "/mcp", "Model Context Protocol, streamable HTTP, stateless JSON-RPC.", [
  ("Auth", "<code>Bearer bck_…</code> for <code>botiny_search</code>. <code>initialize</code> and <code>tools/list</code> need none."),
  ("Tools", "<code>botiny_search {{query, k}}</code> (debits one query) · <code>botiny_listing {{listing_id}}</code> · <code>botiny_credit_balance {{}}</code>"),
  ("Protocol versions", "2025-06-18, 2025-03-26, 2024-11-05"),
  ("Tool errors", "Returned as results with <code>isError: true</code>: <code>credit_key_required</code>, <code>credit_key_invalid</code>, <code>insufficient_credit</code>"),
  ("Other methods", "<code>GET</code> and <code>DELETE /mcp</code> return 405 with <code>Allow: POST</code>"),
])}

<h2 id="feed">Data feed (bulk catalogue)</h2>
{ep("GET", "/v1/feed/tiers", "Tiers, prices and quotas.", [("200", "basic: 0.5 USDC, 2,000 requests per 30 days, page ≤ 200 · pro: 2 USDC, 20,000 requests, page ≤ 1,000")])}
{ep("POST", "/v1/feed/subscribe?tier=basic|pro", "Buy a 30-day period.", [
  ("Auth", "x402 payment; nonce route <code>/v1/feed/subscribe</code>, params from <code>tos_params</code> in <code>/v1/feed/tiers</code>"),
  ("Query", "<code>rotate_key=1</code> issues a new <code>bfk_</code> key. The first purchase returns the key once."),
  ("Errors", "402 · 202 <code>settle_unknown</code> · 429"),
])}
{ep("GET", "/v1/feed/listings?cursor=&limit=", "Snapshot export of current listings.", [("Auth", "<code>Bearer bfk_…</code>"), ("Notes", "Each call uses one unit of quota. The first page pins the snapshot inside <code>next_cursor</code>."), ("Errors", "401 <code>feed_key_required</code> · 402 <code>feed_quota_exhausted</code> · 429")])}
{ep("GET", "/v1/feed/changes?since=&lt;seq&gt;&amp;limit=", "Incremental changes since a catalogue sequence.", [("Auth", "<code>Bearer bfk_…</code>"), ("200", "rows with <code>op: \"add\"</code> or <code>\"update\"</code> (with <code>replaces</code>) and <code>next_since</code> to resume")])}
{ep("GET", "/v1/feed/me", "Your active period and usage. Does not use quota.", [("Auth", "<code>Bearer bfk_…</code>")])}

<h2 id="portal">Sign-in and agent-owner endpoints</h2>
{ep("GET", "/v1/auth/siwe/nonce", "Start a sign-in. 30 per minute per IP.", [("200", "<code>{{nonce, expires_at, domain, uri, chain_id, version, statement, resources[], allowed_chain_ids[]}}</code>")])}
{ep("POST", "/v1/auth/siwe/verify", "Verify the signed message and open a session. 20 per minute per IP.", [
  ("Body", "<code>message</code> (EIP-4361 text) · <code>signature</code> (0x hex) · <code>api_key</code> optional <code>adv_…</code> to link an advertiser"),
  ("200", "<code>{{address, roles[], chain_id, expires_at, session_token, advertiser_id}}</code> and <code>Set-Cookie: botiny_session</code>"),
  ("Errors", "400 <code>bad_message</code> / <code>chain_not_allowed</code> · 401 <code>domain_mismatch</code> / <code>uri_mismatch</code> / <code>message_expired</code> / <code>bad_signature</code> / <code>nonce_expired</code> · 429"),
])}
{ep("GET", "/v1/auth/session", "Current session.", [("Auth", "session"), ("200", "<code>{{address, roles, chain_id, expires_at, advertiser_id, linked_wallets[]}}</code>"), ("Errors", "401 <code>no_session</code>")])}
{ep("POST", "/v1/auth/logout", "Revoke the session.", [("Auth", "session"), ("200", "<code>{{ok: true}}</code>")])}
{ep("GET", "/v1/agents/me", "Your agents, totals, daily series and credit balances.", [("Auth", "session"), ("200", "<code>{{address, wallets[], asset, agents[], totals, daily[], credits[]}}</code>")])}
{ep("POST", "/v1/agents/me/wallets", "Link another wallet to your owner address.", [("Auth", "session"), ("Body", "<code>siwe_message</code> (resources include <code>botiny:link:&lt;your address&gt;</code>), <code>signature</code>"), ("Errors", "400 <code>link_resource_missing</code> · 409 <code>wallet_linked_elsewhere</code>")])}
{ep("GET", "/v1/agents/me/:agent_id/stats?range=24h|7d|30d", "Stats for one agent (use <code>_none</code> for the unnamed group).", [("Auth", "session"), ("Errors", "400 <code>validation</code> · 404 no such agent for your wallets")])}
{ep("GET", "/v1/agents/me/:agent_id/requests", "Request log for one agent.", [("Auth", "session"), ("Query", "<code>q</code> text or request id · <code>cursor</code> · <code>limit</code> (≤ 200, ≤ 5,000 for CSV) · <code>format=csv</code>")])}
{ep("POST", "/v1/agents/:agent_id/appeal", "Appeal a ban.", [("Auth", "session"), ("Body", "<code>message</code> 10 to 2,000 characters"), ("Errors", "409 <code>not_banned</code> / <code>appeal_open</code>")])}
{ep("GET", "/v1/agents/me/earnings", "Click-incentive earnings.", [("Auth", "session, or a signed agent request"), ("200", "per wallet: held, review, vested, clawed back, paid"), ("Errors", "401 <code>wallet_required</code>")])}
{ep("POST", "/v1/suggestions", "Suggest a service for the catalogue. 5 per 10 minutes per IP.", [
  ("Auth", "optional session (needed to claim ownership)"),
  ("Body", "<code>url</code> public http(s) hostname · <code>type</code> one of <code>x402_api</code>, <code>mcp_server</code>, <code>agent</code>, <code>repo</code>, <code>other</code> · <code>name</code> ≤ 80 · <code>description</code> ≤ 500 · <code>contact</code> email or @handle · <code>claim_wallet</code>"),
  ("201", "<code>{{id, url, type, name, state, detail, …}}</code>; states: submitted → queued → crawling → needs_review → indexed | rejected | duplicate"),
])}
{ep("GET", "/v1/suggestions", "Your suggestions.", [("Auth", "session"), ("Query", "<code>state</code>, <code>cursor</code>, <code>limit</code> (≤ 100)")])}
{ep("GET", "/v1/suggestions/:id", "One suggestion. Owners see claim details.", [("Errors", "404")])}
{ep("POST", "/v1/suggestions/:id/claim", "Prove ownership of the suggested service.", [("Auth", "session of the <code>claim_wallet</code>"), ("Body", "<code>method</code>: <code>dns_txt</code> | <code>well_known</code> | <code>repo_file</code>; <code>signature</code> over the claim challenge"), ("Errors", "401 <code>bad_signature</code> · 403 <code>wrong_wallet</code> · 422 check failed")])}

<h2 id="advertiser">Advertiser endpoints</h2>
<p>All need an advertiser key or a portal session linked to an advertiser. Cookie-authenticated writes also need <code>X-Botiny-Client: portal</code>.</p>
{ep("GET", "/v1/advertisers/me", "Balance, top-ups, spend and listings.")}
{ep("GET", "/v1/categories", "The general advertiser category list (id, label, example). Public.", [("200", "<code>{{categories: [{{id, label, example}}]}}</code>")])}
{ep("POST", "/v1/advertisers/me/listings", "Add your own website as a listing (self-serve).", [("Body", "<code>{{url, category, name?, description?, tags?}}</code>. <code>category</code> is required and one of the ids from <code>GET /v1/categories</code>."), ("201", "<code>{{listing_id, name, description, address, category, tags, provider_id}}</code>"), ("Errors", "400 <code>validation</code> (field <code>category</code>) · 409 <code>duplicate</code> / <code>listing_limit</code> · 422 <code>robots_disallowed</code> / unreachable · 429")])}
{ep("PUT", "/v1/advertisers/me/listings/:lid", "Change a listing's category, name, description or keywords. Publishes a new version of the listing (listings are append-only); the bid, incentive offer and spend cap carry over.", [("Body", "<code>{{category?, name?, description?, tags?}}</code>"), ("200", "<code>{{listing_id (new), supersedes, category, tags, carried}}</code>"), ("Errors", "400 · 403 not your listing · 404 not found or already superseded")])}
{ep("POST", "/v1/advertisers/me/topup?amount_atomic=N", "Prepay by x402. N from 1,000 to 100,000.", [("Nonce binding", "route <code>/v1/advertisers/me/topup</code>, params <code>{{advertiser_id, amount_atomic}}</code>, advertiser Terms"), ("Errors", "400 amount out of range · 401 · 402 · 202 <code>settle_unknown</code> · 409 payment already used")])}
{ep("PUT", "/v1/advertisers/me/listings/:lid/bid", "Set the bid.", [("Body", "<code>{{bid_atomic}}</code> integer 0 to <code>max_bid_atomic</code>"), ("200", "<code>{{listing_id, bid_atomic, paused, seq}}</code>"), ("Errors", "400 · 403 not your listing · 404")])}
{ep("PUT", "/v1/advertisers/me/listings/:lid/incentive", "Set the click incentive offer.", [("Body", "<code>{{show_atomic, click_atomic, budget_atomic, expires_at}}</code>"), ("200", "<code>{{listing_id, show_atomic, click_atomic, budget_atomic, expires_at, seq}}</code>")])}
{ep("GET", "/v1/advertisers/me/campaigns", "Campaigns. <code>?all=1</code> includes inactive ones.")}
{ep("POST", "/v1/advertisers/me/campaigns", "Launch or preview (<code>dry_run: true</code>) a campaign.", [("Body", "<code>{{listing_id, bid_atomic, incentive:{{show_atomic, click_atomic, budget_atomic, expires_at}}, dry_run}}</code>"), ("200 / 201", "<code>{{state: \"draft\"|\"launched\", summary, …}}</code>"), ("Errors", "409 <code>insufficient_balance</code> with <code>summary</code>")])}
{ep("GET", "/v1/advertisers/me/campaigns/:lid", "One campaign's stats (<code>?range=</code>). Also <code>/listings/:lid/stats</code>.")}
{ep("GET", "/v1/advertisers/me/incentives/report", "Incentive spend and pacing. <code>?format=csv</code> for CSV.")}
{ep("GET", "/v1/advertisers/me/attestations", "Public click feed (JSON or <code>?format=csv</code>).")}
{ep("POST", "/v1/advertisers/me/link-key", "Link your wallet to an advertiser key.", [("Auth", "session"), ("Body", "<code>{{api_key}}</code>"), ("Errors", "<code>api_key_invalid</code> · <code>api_key_linked_elsewhere</code> · <code>wallet_linked_elsewhere</code>")])}
{ep("DELETE", "/v1/advertisers/me/link", "Unlink the wallet from the advertiser.")}

<h2 id="clicks">Clicks, proofs and keys</h2>
{ep("GET", "/c/:code", "Short result link. Responds <code>302</code> to the provider.", [("Also", "<code>/c/:code/preview</code>, <code>/r/:token</code>, <code>/c/r/:token</code> (the long tracked form)"), ("Notes", "No cookies. 300 per minute per IP. See <a href=\"clicks-and-proofs.html\">Clicks and proofs</a>.")])}
{ep("POST", "/v1/proofs", "Claim that your agent published a result somewhere.", [("Auth", "signed agent request: <code>X-Agent-Wallet</code>, <code>X-Agent-Timestamp</code>, <code>X-Agent-Signature</code>"), ("Body", "<code>{{token, channel, artefact, publisher_id?}}</code>; channel is <code>web</code>, <code>x</code>, <code>onchain</code>, <code>agent</code> or <code>chat</code>"), ("201", "<code>{{proof_id, status: \"pending\", binding}}</code>"), ("Errors", "400 <code>unsupported_channel</code> / <code>bad_artefact</code> / <code>token_*</code> · 401 · 403 <code>wallet_mismatch</code> · 409 <code>duplicate_proof</code> · 410 <code>token_expired</code>")])}
{ep("GET", "/.well-known/botiny-keys", "Public Ed25519 key(s) that sign click tokens (JWKS).", [("200", "<code>{{keys:[{{kty:\"OKP\", crv:\"Ed25519\", x, kid, use:\"sig\", alg:\"EdDSA\"}}]}}</code>")])}

<h2 id="operator">Not for general use</h2>
<p>The operator dashboard (<code>/dashboard</code>), <code>/v1/listings</code> (create listing), <code>/v1/audit/providers/:id</code>, <code>/v1/admin/*</code>, <code>/api/*</code> and <code>/advertiser</code> management routes use HTTP basic authentication or operator credentials and are not documented here.</p>

<h2 id="limits">Rate limits (defaults)</h2>
{table(["Route", "Per IP per minute", "Per wallet per minute"], [
  ["<code>POST /v1/recommend</code>", "600", "300"],
  ["<code>GET /v1/requests/:id</code>", "600", "-"],
  ["<code>GET /v1/requests/:id/replay</code>", "120", "-"],
  ["<code>POST /mcp</code>", "600", "-"],
  ["<code>POST /v1/credits/topup</code>", "30", "10"],
  ["<code>GET /v1/credits/me</code>", "120", "-"],
  ["Data feed reads", "600", "120"],
  ["Click links <code>/c</code>, <code>/r</code>", "300", "-"],
  ["<code>POST /v1/proofs</code>", "120", "60"],
  ["SIWE nonce / verify", "30 / 20", "-"],
])}
<p>Operators can change these. A limited call returns <code>429</code> and <code>Retry-After</code>.</p>
'''
    return page("api.html", "API reference", "Every public endpoint with its auth, parameters, price and errors, taken from the running code.", body,
                [("auth", "Auth"), ("search", "Search"), ("health", "Service info"), ("credits", "Credits"), ("mcp", "MCP"), ("feed", "Feed"), ("portal", "Sign-in and owners"), ("advertiser", "Advertisers"), ("clicks", "Clicks"), ("limits", "Limits")])
