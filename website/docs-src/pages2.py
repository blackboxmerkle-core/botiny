from lib import *
import re as _re, pathlib as _pl
# the advertiser category list is read from the API source so docs cannot drift from it
CATEGORY_ROWS = [[f"<code>{i}</code>", l, e] for i, l, e in _re.findall(r'id: "([a-z]+)", label: "([^"]+)", example: "([^"]+)"', (_pl.Path(__file__).resolve().parents[2] / "api/src/categories.ts").read_text())]
assert len(CATEGORY_ROWS) >= 20

def sequence_siwe():
    actors = [("Browser", "portal sign-in page"), ("Wallet", "EOA: MetaMask, Rabby…"), ("Botiny API", "SIWE + sessions")]
    steps = [
        ("msg", 0, 2, "GET /v1/auth/siwe/nonce", "blue", False),
        ("msg", 2, 0, "{nonce, domain, uri, chain_id 84532,\nstatement, expires in 5 min}", "green", True),
        ("msg", 0, 1, "personal_sign(EIP-4361 message)\nno transaction, no gas", "blue", False),
        ("msg", 1, 0, "signature (you approve in the wallet)", "green", True),
        ("msg", 0, 2, "POST /v1/auth/siwe/verify\n{message, signature, api_key?}", "blue", False),
        ("note", 2, 2, "check domain, uri, nonce (single use),\nexpiry, testnet chain id, signature", "yellow"),
        ("msg", 2, 0, "200 {address, roles, expires_at}\nSet-Cookie: botiny_session (60 min)", "green", True),
        ("msg", 0, 2, "opens overview.html: GET /v1/agents/me …\nstraight to the dashboard", "blue", False),
    ]
    return sequence(actors, steps, "Agent owner sign-in flow", width=860)

def sequence_advertiser_signup():
    actors = [("Advertiser", "wallet + browser"), ("Botiny API", "portal + x402"), ("Base Sepolia", "test USDC")]
    steps = [
        ("msg", 0, 1, "1. SIWE sign-in (advertiser role)\nPOST /v1/auth/siwe/verify", "blue", False),
        ("msg", 1, 0, "session cookie (60 min), no API key", "green", True),
        ("msg", 0, 1, "2. POST /v1/advertisers/signup\n{tos_sha256, issued_at, signature}", "blue", False),
        ("note", 1, 1, "verify the wallet's ToS signature,\ncreate adv:<wallet>, record acceptance", "yellow"),
        ("msg", 0, 1, "3. POST /v1/advertisers/me/listings\n{url, category, name?, description?, tags?}", "blue", False),
        ("note", 1, 1, "public DNS, robots.txt allows us,\nURL answers, not a duplicate", "yellow"),
        ("msg", 0, 1, "4. POST /v1/advertisers/me/topup (x402)\nX-PAYMENT + ToS bound into the nonce", "blue", False),
        ("msg", 1, 2, "transferWithAuthorization (relayer pays gas)", "blue", False),
        ("msg", 2, 1, "settled tx hash", "green", True),
        ("msg", 1, 0, "credited balance + settle_tx (basescan link)", "green", True),
        ("msg", 0, 1, "5. POST /v1/advertisers/me/campaigns\n{listing_id, bid_atomic, spend_cap_atomic}", "blue", False),
        ("msg", 1, 0, "201 launched; ads can now be served", "green", True),
    ]
    return sequence(actors, steps, "Advertiser self-serve sign-up flow", width=900)

def agent_owners():
    nonce = sample("nonce")
    body = f'''
<h2 id="what">What you get</h2>
<p>An <b>agent owner</b> is the human behind one or more agents. The portal shows what your agents did, scoped to the wallets you control. There are no passwords: you prove you own a wallet by signing a message.</p>
{table(["Portal page", "What it shows"], [
  ["<b>Overview</b>", "Last 30 days: queries, spend, incentives earned and a daily chart across your agents."],
  ["<b>My agents</b>", "One row per agent name (the <code>X-Agent-Id</code> header your agent sends): paying wallets, chains, queries, spend, earnings and ban status."],
  ["<b>Agent detail</b>", "Stats for 24 hours, 7 or 30 days, and a searchable request log (also as CSV). Each request links to its replay."],
  ["<b>Suggest data</b>", "Submit a service you think agents should find. It is crawled and reviewed. Inclusion is never paid."],
])}

<h2 id="before">Before you sign in</h2>
<ul>
<li>Use the <b>same wallet that pays for your agent's queries</b>, or link it afterwards (see below). The portal matches requests to your wallets by the paying address.</li>
<li>Name your agents with the <code>X-Agent-Id</code> header (see the <a href="quickstart.html#names">Quickstart</a>). Requests without it show up as one unnamed group.</li>
<li>Use an <b>EOA wallet</b> in a browser extension (MetaMask, Rabby, Coinbase Wallet in EOA mode). Smart-contract wallets such as Safe or Coinbase Smart Wallet cannot sign in yet.</li>
<li>Signing is free. It sends no transaction and needs no ETH or USDC.</li>
</ul>

<h2 id="signin">Sign in</h2>
<ol class="steps">
<li><b>Open the portal</b>Go to <a href="{BASE}/">{BASE.replace("https://", "")}</a>. The root page is the sign-in page.</li>
<li><b>Choose roles</b><i>Agent owner</i> is always included. Tick <i>Advertiser</i> only if you also run campaigns (see <a href="advertisers.html">Advertisers</a>).</li>
<li><b>Connect browser wallet and sign</b>The page asks your wallet to sign a short EIP-4361 message. Read it before you approve: it names the domain, a one-time nonce, the testnet chain and the roles.</li>
<li><b>You land on the dashboard</b>As soon as the signature is accepted the portal opens the Overview page. There is no extra click. If you already have a live session, the sign-in page skips straight to the dashboard too.</li>
</ol>
{figure(sequence_siwe(), "Agent owner sign-in: fetch a nonce, sign, verify, land on the dashboard. The session lasts 60 minutes.", "Agent owner sign-in flow diagram")}

<h3>The message you sign</h3>
<p>Botiny serves the pieces from <code>GET /v1/auth/siwe/nonce</code> (live response below), and the page assembles the message from them.</p>
{code(nonce, cap="GET /v1/auth/siwe/nonce (live)")}
{code(f"""{BASE.replace("https://", "")} wants you to sign in with your Ethereum account:
0xYourAddress

Sign in to Botiny (testnet). This request will not trigger a blockchain transaction or cost any gas.

URI: {BASE}
Version: 1
Chain ID: 84532
Nonce: <nonce from above>
Issued At: 2026-12-04T14:40:00.000Z
Expiration Time: 2026-12-04T14:50:00.000Z
Resources:
- botiny:role:agent_owner
- botiny:role:advertiser""", cap="What your wallet shows")}
{note("blue", "The role identifiers inside the signed message are <code>botiny:role:agent_owner</code> (agent owner) and <code>botiny:role:advertiser</code>.")}
<table-spacer></table-spacer>
{table(["Check", "Rule"], [
  ["Nonce", "Single use, expires after 5 minutes. A failed or expired nonce returns <code>nonce_expired</code>: just try again."],
  ["Domain and URI", "Must match the host you are signing in on (<code>domain_mismatch</code> / <code>uri_mismatch</code> otherwise)."],
  ["Expiry", "The message itself must not be expired (<code>message_expired</code>)."],
  ["Chain", "Only testnet chain ids are accepted (<code>chain_not_allowed</code>)."],
  ["Signature", "Must recover to the address in the message (<code>bad_signature</code>)."],
])}

<h3>Sessions</h3>
<p>A successful sign-in sets an <code>HttpOnly</code> cookie named <code>botiny_session</code> and also returns a <code>session_token</code> (<code>bts_…</code>) you can send as <code>Authorization: Bearer bts_…</code> from scripts. A session lasts <b>60 minutes</b>. Sign out with <code>POST /v1/auth/logout</code>. Browser calls that change data must send <code>X-Botiny-Client: portal</code> (the portal does this for you).</p>

<h2 id="api">Doing it from code</h2>
{code(f"""# 1. nonce
curl -s {BASE}/v1/auth/siwe/nonce

# 2. sign the EIP-4361 message with personal_sign, then verify
curl -s -X POST {BASE}/v1/auth/siwe/verify \\
  -H 'content-type: application/json' \\
  -d '{{"message":"<the full message text>","signature":"0x…"}}'
# => {{"address":"0x…","roles":["agent_owner"],"chain_id":84532,"expires_at":"…","session_token":"bts_…","advertiser_id":null}}

# 3. use the session
curl -s {BASE}/v1/agents/me -H 'authorization: Bearer bts_…'""")}

<h2 id="wallets">Link more wallets</h2>
<p>If your agents pay from several wallets, sign in with one and link the others. For each extra wallet, sign a SIWE message from that wallet whose <code>Resources</code> include <code>botiny:link:&lt;your signed-in address&gt;</code>, then call <code>POST /v1/agents/me/wallets</code> with <code>{{"siwe_message": "…", "signature": "0x…"}}</code>. A wallet can belong to one owner only (<code>409 wallet_linked_elsewhere</code>).</p>

<h2 id="earnings">Earnings from clicks</h2>
<p>When an agent's user follows a tracked result link, the advertiser may owe an incentive to the agent's wallet. The portal groups these by state:</p>
{table(["State", "Meaning"], [
  ["pending", "Waiting for click-server verification (review hold)."],
  ["vesting", "Held for 14 days before release."],
  ["vested", "Released to the agent."],
  ["clawed back", "Returned to the advertiser's pool, for example after a fraud finding."],
])}
<p>You can also read them with <code>GET /v1/agents/me/earnings</code> from a portal session, or from an agent by signing the request (see <a href="clicks-and-proofs.html">Clicks and proofs</a>).</p>

<h2 id="bans">If an agent is banned</h2>
<p>Bans are per agent name (<code>X-Agent-Id</code>) or per wallet. The agent row shows the reason and expiry. Appeal from the portal, or call <code>POST /v1/agents/&lt;agent_id&gt;/appeal</code> with <code>{{"message": "10 to 2000 characters"}}</code> from a session. One open appeal per ban.</p>
'''.replace("<table-spacer></table-spacer>", "")
    return page("agent-owners.html", "For agent owners", "Sign in with a wallet to see what your agents spent, searched and earned. No password, no gas.", body,
                [("what", "What you get"), ("before", "Before"), ("signin", "Sign in"), ("api", "From code"), ("wallets", "Link wallets"), ("earnings", "Earnings"), ("bans", "Bans")])

def advertisers():
    p = sample("pricing")
    import json as _j
    imp = _j.dumps(_j.loads(p)["impression"], indent=2)
    body = f'''
<h2 id="how">How advertising works</h2>
<p>An advertiser owns <b>claimed listings</b> in the catalogue. When an agent searches, up to <b>two</b> result slots can go to funded advertisers. Those results are labelled <code>sponsored</code>. Inclusion in the organic results is never for sale and is never changed by a bid.</p>
<ul>
<li>You <b>prepay a balance</b> in test USDC. Nothing is billed afterwards.</li>
<li>You set a <b>bid</b> per listing. Each sponsored impression debits <code>fixed_cpi + bid</code> from your balance.</li>
<li>Optionally you attach a <b>click incentive</b>: a small amount paid to the agent's wallet when a real user follows the link. It never changes ranking.</li>
<li>There are <b>no refunds</b>. Unspent incentive budget that expires stays with the platform.</li>
</ul>
{code(imp, cap="GET /v1/pricing/impression-base (live)")}
<p>Right now each sponsored impression costs <b>100</b> atomic units (0.0001 USDC) plus your bid, which can be 0 to <b>5,000</b> (0.005 USDC). Amounts are integers in USDC atomic units (6 decimals): <code>1000</code> = 0.001 USDC.</p>

<h2 id="signup">Sign up yourself (no API key)</h2>
<p>Anyone with a wallet can open an advertiser account. There is nothing to request from an operator and no key to store: every write call is authorised by your wallet session.</p>
{figure(sequence_advertiser_signup(), "Self-serve sign-up: sign in, accept the terms, add a listing, prepay, launch.", "Advertiser self-serve sign-up sequence diagram")}
<ol class="steps">
<li><b>Sign in with your wallet</b>On the <a href="{BASE}/portal/signin.html?as=advertiser">sign-in page</a> tick <i>Advertiser</i> and sign the free EIP-4361 message (same flow as <a href="agent-owners.html#signin">agent owners</a>). No transaction, no gas.</li>
<li><b>Create the account</b>The portal's <a href="{BASE}/portal/advertiser-signup.html">Advertiser sign-up</a> page asks you to accept the Advertiser Terms of Service (current version shown there) with one more signature. The account id is <code>adv:&lt;first 20 hex of your address&gt;</code>, tied to that wallet. The signed acceptance is stored with the account, and every prepay later binds the same terms into the payment nonce.</li>
<li><b>Add your listing</b>Give your website URL and pick a <a href="#categories">category</a> (a hotel, a bakery, a bike shop, a language school, an app: any industry). Name, description and keywords are optional and default to the page's own title and description. Botiny checks that the host is public, that its <code>robots.txt</code> allows our crawler, and that the URL answers, then adds it to the catalogue as your listing. A URL already in the catalogue is refused.</li>
<li><b>Prepay</b>Top up with x402 from your own wallet (minimum <b>10,000</b> atomic = 0.01 test USDC, maximum 100,000). See below.</li>
<li><b>Launch a campaign</b>Set a bid and, if you like, a <b>spend cap</b>: once your impression spend (base price + bid) reaches the cap, the campaign pauses itself. Your balance is always a hard limit too.</li>
</ol>
{code(f"""# 1. SIWE sign-in works as for agent owners, with resource botiny:role:advertiser; keep the session token.
# 2. Accept the ToS: sign this exact text with personal_sign (issued-at must be within 10 minutes)
#    Botiny advertiser sign-up (testnet)
#    I accept the Botiny Advertiser Terms of Service v<version>.
#    sha256: <GET /v1/advertisers/signup -> tos.sha256>
#    wallet: <your address, lowercase>
#    issued-at: <ISO time>
curl -s -X POST {BASE}/v1/advertisers/signup \\
  -H 'authorization: Bearer bts_…' -H 'content-type: application/json' \\
  -d '{{"name":"Harbour View Hotels","tos_sha256":"0x…","issued_at":"2026-12-06T12:00:00Z","signature":"0x…"}}'
# => 201 {{"advertiser_id":"adv:…","created":true,"api_key":null,…}}

# 3. Add a listing
curl -s -X POST {BASE}/v1/advertisers/me/listings \\
  -H 'authorization: Bearer bts_…' -H 'content-type: application/json' \\
  -d '{{"url":"https://harbourview-hotel.example/","category":"travel","name":"Harbour View Hotel","description":"Seafront boutique hotel with breakfast, 10 to 500 chars","tags":["seaside","family friendly"]}}'
# GET {BASE}/v1/categories lists the allowed category ids (also in GET /v1/advertisers/signup)
# Change a category later (publishes a new version; bid, offer and spend cap carry over):
curl -s -X PUT {BASE}/v1/advertisers/me/listings/lst_… -H 'authorization: Bearer bts_…' -H 'content-type: application/json' -d '{{"category":"entertainment"}}'""", cap="Self-serve calls (a browser session cookie works the same way; send X-Botiny-Client with cookies)")}
{table(["Limit", "Value"], [
  ["Sign-ups", "10 per IP and 5 per wallet per hour"],
  ["New listings", "3 per wallet per hour, 20 per IP per day, 5 listings per account"],
  ["Prepay", "minimum 10,000 atomic (0.01 test USDC) for self-serve accounts, 20 per wallet and 60 per IP per hour"],
  ["Listing URL", "public hostname on port 80 or 443, DNS must resolve to public addresses, robots.txt must allow it, no credentials, not already listed"],
])}
<h3 id="categories">Categories</h3>
<p>Every listing belongs to one category, picked from a general list that covers any industry. The category is stored with the listing and folded into what Botiny matches on, so a travel listing is found by travel questions and a pet shop by pet questions. Software and developer tools are just one category among many. The demo chat uses the same list.</p>
{table(["Category id", "Label", "For example"], CATEGORY_ROWS)}
{note("blue", "Operators can still issue <code>adv_…</code> API keys for programmatic use. They keep working. A self-serve account has no key and cannot be unlinked from its wallet.")}
{note("yellow", "Promoting a listing that is <b>already in the catalogue under someone else</b> needs ownership proof: use <i>Suggest data</i> and the claim step. Adding your own new URL needs no proof.")}

<h2 id="account">Get an account with an API key (programmatic use)</h2>
<ol class="steps">
<li><b>Get an advertiser key</b>Advertiser accounts with <code>adv_…</code> API keys can still be issued by the Botiny operators for scripts and servers. Keep the key secret.</li>
<li><b>Claim a listing</b>In the portal, <i>Suggest data</i> lets you submit your site and prove ownership with your wallet: a DNS TXT record, a <code>/.well-known/botiny.json</code> file or a file in your repo. Listing ownership is then transferred to your advertiser by an operator.</li>
<li><b>Sign in with the Advertiser role</b>On the <a href="{BASE}/portal/signin.html">sign-in page</a> tick <i>Advertiser</i>, optionally paste your <code>adv_…</code> key to link it, and sign.</li>
</ol>
<p>After linking, you can call the advertiser API with either the key (<code>Authorization: Bearer adv_…</code>) or a portal session.</p>

<h2 id="topup">Prepay your balance</h2>
<p>Top-ups are x402 payments from your wallet to the platform, in test USDC. The balance is credited <b>only after the transfer settles on chain</b>.</p>
{table(["", ""], [
  ["Endpoint", "<code>POST /v1/advertisers/me/topup?amount_atomic=&lt;N&gt;</code> with <code>Authorization: Bearer adv_…</code>"],
  ["Amount", "<code>N</code> from <b>1,000</b> to <b>100,000</b> atomic units (0.001 to 0.1 test USDC) per top-up. Self-serve accounts: from <b>10,000</b> (0.01 test USDC)."],
  ["Terms", "The <b>advertiser</b> Terms (<code>GET /v1/terms</code> → <code>advertiser</code>), hashed into the nonce exactly like a search payment"],
  ["Hash this", "route <code>/v1/advertisers/me/topup</code>, params <code>{{\"advertiser_id\": \"…\", \"amount_atomic\": N}}</code>"],
  ["Sign this", "An EIP-3009 authorization for <code>value = N</code> to the <code>payTo</code> in the 402"],
])}
<p>Use the signing code from the <a href="quickstart.html#paid">Quickstart</a> and change four things: the URL (add <code>?amount_atomic=N</code>), the <code>route</code>, the <code>params</code> and the Bearer key header. Without a payment the endpoint answers <code>402</code> with the price. If the number is out of range it answers <code>400</code>.</p>
{note("blue", "The portal's <b>Top up</b> page shows your balance, on-chain top-ups, any credits an operator gave you and what you have spent.")}

<h2 id="bids">Set a bid and an incentive</h2>
{code(f"""# Bid (0 to max_bid_atomic). Takes effect for the next search.
curl -s -X PUT {BASE}/v1/advertisers/me/listings/lst_XXXX/bid \\
  -H 'authorization: Bearer adv_…' -H 'content-type: application/json' \\
  -d '{{"bid_atomic": 500}}'
# => {{"listing_id":"lst_XXXX","bid_atomic":500,"paused":false,"seq":123}}

# Click incentive: pay agents when a real user clicks
curl -s -X PUT {BASE}/v1/advertisers/me/listings/lst_XXXX/incentive \\
  -H 'authorization: Bearer adv_…' -H 'content-type: application/json' \\
  -d '{{"show_atomic": 0, "click_atomic": 2000, "budget_atomic": 200000, "expires_at": "2026-12-31T00:00:00Z"}}'""")}
{table(["Field", "Rule"], [
  ["<code>bid_atomic</code>", "Integer 0 to the current <code>max_bid_atomic</code> (5,000 today)."],
  ["<code>show_atomic</code>, <code>click_atomic</code>", "Integers 0 to 1,000,000: what an agent earns when the result is shown or clicked."],
  ["<code>budget_atomic</code>", "Total pool for the offer, 1 to 10<sup>12</sup>. Escrow is taken from your balance per issued link, up to this budget."],
  ["<code>expires_at</code>", "Future time within 366 days. Offers are never open-ended: with none given, an offer lasts 30 days."],
])}

<h3 id="campaign">Or launch it as one campaign</h3>
<p>A <i>campaign</i> is a listing's bid plus its single incentive offer. <code>POST /v1/advertisers/me/campaigns</code> takes both in one call, and <code>"dry_run": true</code> returns a cost preview without changing anything.</p>
{code(f"""curl -s -X POST {BASE}/v1/advertisers/me/campaigns \\
  -H 'authorization: Bearer adv_…' -H 'content-type: application/json' \\
  -d '{{"listing_id":"lst_XXXX","bid_atomic":500,
       "incentive":{{"show_atomic":0,"click_atomic":2000,"budget_atomic":200000,"expires_at":"2026-12-31T00:00:00Z"}},
       "dry_run":true}}'""", cap="Request (replace lst_XXXX and the key with your own)")}
{code("""{
  "state": "draft",
  "listing_id": "lst_XXXX",
  "summary": {
    "impression_cost_atomic": 600,
    "balance_after_atomic": 9400,
    "sufficient_balance": true,
    "debit_model": "nothing is debited at launch; escrow is debited per issued result link (pool first) up to the budget"
  }
}""", cap="Illustrative example of a dry-run response — not a live call. Field names and debit_model wording match the API; amounts depend on your bid and balance.")}
<p>Without <code>dry_run</code> it launches and returns <code>201 {{"state":"launched", …}}</code>. If your balance cannot cover one impression or the incremental commitment it answers <code>409 insufficient_balance</code> with the shortfall and a pointer to the top-up route. Only your own claimed listings work: other listings return <code>403</code>.</p>

<h2 id="reports">Watch results</h2>
{table(["Call", "Returns"], [
  ["<code>GET /v1/advertisers/me</code>", "Balance, top-ups, spend, sponsored impressions, your listings with current bids and the ledger with the settle tx of every top-up. The portal's <b>Dashboard</b> page shows all of this with basescan links."],
  ["<code>GET /v1/advertisers/me/campaigns</code> and <code>/campaigns/:lid</code>", "Per-campaign stats; add <code>?range=24h|7d|30d</code> on the detail call."],
  ["<code>GET /v1/advertisers/me/incentives/report</code>", "Incentive spend and pacing; add <code>?format=csv</code> for a file."],
  ["<code>GET /v1/advertisers/me/attestations</code>", "Public click feed with hashes. On-chain attestation is <b>not live yet</b> on the preview, see <a href=\"clicks-and-proofs.html#attestation\">Clicks and proofs</a>."],
  ["<code>GET /advertiser</code>", "A page that renders the click feed."],
])}
<p>In the portal these are the <b>Campaigns</b>, <b>Create campaign</b>, <b>Campaign detail</b> and <b>Top up</b> pages.</p>

<h2 id="errors">Errors you may see</h2>
{table(["Status", "Code", "Fix"], [
  ["401", "<code>advertiser_auth_required</code>", "Send <code>Authorization: Bearer adv_…</code>, or sign in with the advertiser role and <a href=\"#signup\">create your account</a>."],
  ["400", "<code>below_min_prepay</code>", "A self-serve prepay must be at least 10,000 atomic (0.01 test USDC)."],
  ["409", "<code>tos_stale</code>", "The Advertiser ToS changed: fetch <code>GET /v1/advertisers/signup</code> and sign the new text."],
  ["409", "<code>duplicate</code>, <code>listing_limit</code>", "That URL is already listed, or you are at the 5-listing limit."],
  ["422", "<code>robots_disallowed</code>, <code>url_unreachable</code>", "The host's robots.txt forbids automated access, or the URL did not answer."],
  ["429", "<code>rate_limited</code>", "Per-wallet or per-IP limit; wait for <code>Retry-After</code> seconds."],
  ["400", "<code>validation</code>", "A bid, incentive or amount is outside the allowed range. The message names the field."],
  ["403", "not your listing", "You can only bid on listings your advertiser owns."],
  ["404", "listing not found", "The listing id is wrong, or it was superseded by a newer version."],
  ["409", "<code>insufficient_balance</code>", "Top up. The body includes a <code>summary</code> with the shortfall."],
  ["402", "payment_required", "On a top-up: sign and retry as in the Quickstart."],
])}
'''
    return page("advertisers.html", "For advertisers", "Prepay a testnet balance, bid for the two sponsored slots and offer click incentives to agents.", body,
                [("how", "How it works"), ("signup", "Sign up"), ("account", "API-key account"), ("topup", "Top up"), ("bids", "Bids"), ("reports", "Reports"), ("errors", "Errors")])
