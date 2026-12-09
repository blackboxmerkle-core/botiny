from lib import *

def sequence_click():
    actors = [("Agent / end user", "follows a result link"), ("Botiny API", "click server + ledger"), ("Provider site", "the listed service"), ("Public chain", "SKALE testnet, off today")]
    steps = [
        ("msg", 0, 1, "paid POST /v1/recommend", "blue", False),
        ("msg", 1, 0, "results + click_links[]\n(short_url, track_url, harvest_token)", "green", True),
        ("msg", 0, 1, "GET short_url  /c/<code>", "blue", False),
        ("note", 1, 1, "classify (human, automated, preview, tracked),\nscore, write click row, update ledger", "yellow"),
        ("msg", 1, 2, "302 Location: provider URL\n?botiny_click=ck_…", "red", True),
        ("note", 1, 1, "incentive: held 14 days, then vested\n(or clawed back if fraud is found)", "yellow"),
        ("msg", 0, 1, "POST /v1/proofs  (signed by the paying wallet)\n{token, channel, artefact}", "blue", False),
        ("msg", 1, 3, "attestBatch(click hashes, status)\n(only when the contract is configured)", "mute", True),
    ]
    return sequence(actors, steps, "Click and attestation flow")

def clicks():
    body = f'''
<h2 id="links">Every result has a tracked link</h2>
<p>Each <code>POST /v1/recommend</code> response carries a <code>click_links</code> array next to <code>response</code>. There is one entry per result, in rank order. It sits <i>outside</i> the hashed response, so tokens and nonces never affect replay.</p>
{table(["Field", "Meaning"], [
  ["<code>short_url</code>", "A short redirect link, <code>/c/&lt;code&gt;</code>. Put this where a person or another agent will click it."],
  ["<code>track_url</code>", "The long form, <code>/c/r/hv_…</code>, built from the signed token."],
  ["<code>harvest_token</code>", "The signed token <code>hv_&lt;payload&gt;.&lt;signature&gt;</code>. Needed for proofs and for verifying the link is genuine."],
  ["<code>show_incentive_atomic</code>, <code>click_incentive_atomic</code>", "What the advertiser offers your wallet if the result is shown or clicked. <code>0</code> when there is no offer."],
  ["<code>disclosure</code>, <code>tracked_only</code>", "A text to show your users when the link carries an incentive. <code>tracked_only: true</code> means analytics only, never paid."],
])}
{figure(sequence_click(), "From a paid search to a click, an incentive and an optional public attestation. The 302 is sent first; scoring happens right after.", "Click and attestation flow diagram")}

<h2 id="redirect">What happens on a click</h2>
<ol class="steps">
<li><b>302 redirect</b>The click endpoint answers <code>302</code> to the provider URL with a <code>botiny_click=ck_…</code> parameter appended. Responses are <code>no-store</code> and send <code>Referrer-Policy: no-referrer</code>. No cookies are set.</li>
<li><b>Classification</b>Botiny labels each click as human, automated (crawlers, scripts and other non-human traffic), preview (link unfurlers and prefetch), self-click or tracked. It looks at user agent, headers, data-centre IPs, how fast the click came after the search, bursts and duplicates. Visitors are told apart with a cookie-free, daily-rotating salted hash. The click row also keeps the visitor's IP address and user agent: see <a href="privacy.html#stored">Privacy</a>.</li>
<li><b>Incentive ledger</b>A paid click is recorded as <i>held</i>. After a <b>14-day</b> hold it <i>vests</i> to the agent's wallet. If fraud is found it is <i>clawed back</i> to the advertiser's pool. Caps limit how many paid clicks one search set, one visitor and one listing can earn.</li>
</ol>
<p>A link expires 7 days after it was issued. Expired or too-fast clicks still redirect; they are just not paid.</p>
{note("yellow", "Incentives never change ranking. Rank is decided before any incentive is attached, and the incentive amounts are signed into the token, so what you were offered is what you are owed.")}

<h2 id="verify-token">Verify a token is genuine</h2>
<p>Tokens are signed with Ed25519. The public key is published as a JWK set at <a href="{BASE}/.well-known/botiny-keys">/.well-known/botiny-keys</a>, with a <code>kid</code> that matches the token. The signature covers the base64url payload text exactly.</p>
{code(example("verify-token.mjs"), cap="verify-token.mjs (Node 20+)")}
{code("""$ node verify-token.mjs hv_eyJ2IjoxLCJraWQi…
{
  signature_valid: true,
  kid: 'bs-2026-10-11-fd940e',
  request_id: 'req_593f84f8-0584-44d6-8d70-700eb817841d',
  rank: 1,
  listing_id: 'lst_3482f4cf6216e090',
  expires: '2026-12-11T14:31:11.770Z'
}""", cap="Output from a real token")}

<h2 id="proofs">Proofs: show your agent published a result</h2>
<p>An agent can prove it surfaced a result by posting a <b>proof</b> against the token it received. The request is signed with the <b>same wallet that paid for the search</b>, so only the payer can claim it.</p>
<ol class="steps">
<li><b>Build the signed request</b>The signed text has six lines: the fixed prefix <code>Botiny signed request v1</code>, then <code>method</code>, <code>path</code>, <code>wallet</code> (lowercase), <code>timestamp</code> (unix seconds, within 5 minutes) and <code>body-sha256</code> (hash of the exact body you send).</li>
<li><b>Sign it</b> with EIP-191 <code>personal_sign</code> and send it as <code>X-Agent-Signature</code>, with <code>X-Agent-Wallet</code> and <code>X-Agent-Timestamp</code>.</li>
<li><b>Post the proof</b><code>{{"token": "hv_…", "channel": "chat", "artefact": "https://…", "publisher_id": "optional"}}</code>. Channels are <code>web</code>, <code>x</code>, <code>onchain</code>, <code>agent</code> and <code>chat</code>. <code>artefact</code> is up to 2,048 characters.</li>
</ol>
{code(example("botiny-signed-request.mjs"), cap="botiny-signed-request.mjs (verified against the live earnings endpoint)")}
<p>To post a proof with it, replace the last line with:</p>
{code("""const body = JSON.stringify({ token: clickLink.harvest_token, channel: "chat", artefact: "https://example.com/where-i-showed-it" });
console.log(await (await signedFetch("POST", "/v1/proofs", body)).json());
// 201 { proof_id: "pf_…", status: "pending", binding: "signature" }""")}
{table(["Status", "Code", "Meaning"], [
  ["201", "-", "Accepted. The proof starts as <code>pending</code> and is checked later."],
  ["400", "<code>unsupported_channel</code>, <code>bad_artefact</code>, <code>token_bad_signature</code>, <code>token_format</code>…", "Fix the body or use an untampered token."],
  ["401", "<code>wallet_required</code>, <code>signature_required</code>, <code>stale_timestamp</code>, <code>bad_signature</code>, <code>replayed_signature</code>", "Signature headers missing, wrong or reused. A signature works once."],
  ["403", "<code>wallet_mismatch</code>", "You signed with a different wallet from the one that paid."],
  ["409", "<code>duplicate_proof</code>", "This token already has a proof."],
  ["410", "<code>token_expired</code>", "The link is older than 7 days."],
])}

<h2 id="replay">Replay verification, in depth</h2>
<p>Replay answers one question: <i>is this the ranking Botiny would have produced for exactly your request, with the catalogue and bids as they were?</i></p>
<ol class="steps">
<li><b>Pinned inputs</b>Every request stores <code>catalogue_seq</code>, <code>market_seq</code>, <code>settings_version</code>, the embedding model, the ranker version and <code>pacing_at_ms</code>. The catalogue, bids and offers are append-only, so those numbers identify one exact state.</li>
<li><b>Recompute</b><code>GET /v1/requests/&lt;id&gt;/replay</code> re-runs the ranker with the <i>stored</i> version on those inputs and hashes the canonical result.</li>
<li><b>Compare</b>It returns the logged and replayed hashes and <code>MATCH</code> or <code>MISMATCH</code>. <code>request_hash_ok</code> confirms the stored request is the one that was hashed.</li>
<li><b>Check it yourself</b>Recompute <code>sha256</code> of the canonical <code>response</code> as shown in the <a href="quickstart.html#verify">Quickstart</a>. If it equals <code>response_hash</code>, the body you received is the logged body.</li>
<li><b>Check the payment</b>Open <code>payment.settle_tx</code> on <code>sepolia.basescan.org</code> to see the 0.001 USDC transfer to the <code>pay_to</code> address.</li>
</ol>
<p>A request is logged and its response hash stored <b>before</b> settlement. If settlement fails definitively, a compensating record voids it and the request is not billed.</p>

<h2 id="attestation">On-chain click attestation</h2>
{note("yellow", "<b>Not live yet.</b> The attestation contract has <b>not been deployed</b> and the preview has no attester configured, so nothing is written on chain and <code>/v1/advertisers/me/attestations</code> has no on-chain proofs to show. This section describes the design that is built and tested.")}
<p>The design gives advertisers a public, tamper-evident record of every click Botiny charged or filtered.</p>
<ul>
<li>A <code>ClickAttestation</code> contract on <b>SKALE Europa testnet</b> (gasless) emits one event per click and a status update when it changes. Only attester addresses can write. Mainnets are refused in code.</li>
<li>Only hashes go on chain, no personal data: <code>linkHash = keccak256("botiny.link.v1|" + code)</code>, <code>clickHash = keccak256("botiny.click.v1|" + visitor key + "|" + click id)</code> and <code>campaignHash</code> from a per-advertiser salt.</li>
<li>Statuses: <code>paid</code>, <code>filtered</code>, <code>held</code>, <code>clawed</code>, <code>vested</code>. A reason code explains filtered clicks, for example link preview, crawler, headless browser, data-centre IP, too fast, burst, expired, self-click or duplicate.</li>
<li>An outbox batches events and retries, so a crash cannot create duplicates.</li>
</ul>
'''
    return page("clicks-and-proofs.html", "Clicks, proofs and replay", "How tracked links, click incentives, signed proofs and replay verification work, and what is not live yet.", body,
                [("links", "Tracked links"), ("redirect", "On a click"), ("verify-token", "Verify a token"), ("proofs", "Proofs"), ("replay", "Replay"), ("attestation", "Attestation")])

def faq():
    body = f'''
<h2 id="testnet">Testnet notes</h2>
{table(["Question", "Answer"], [
  ["Is any of this real money?", "No. Everything uses test USDC on test networks. The code refuses to run on mainnet. Never send real funds to the addresses on these pages."],
  ["Which chains work?", "Base Sepolia (chain id 84532) is live. <a href=\"{BASE}/v1/chains\">/v1/chains</a> lists other test chains the code supports, but a chain is offered in a 402 only while its relayer wallet has gas."],
  ["What does a query cost?", "0.001 test USDC (1000 atomic units). A credit pack is 1 USDC for 1,000 queries. These are settings and can change: read them live."],
  ["Do I need ETH?", "No. For search and credits the relayer pays gas. You only need test USDC. Signing in to the portal needs no funds at all."],
  ["Where do I get test USDC?", "<a href=\"https://faucet.circle.com/\">faucet.circle.com</a>, network Base Sepolia, 20 USDC per address every 2 hours."],
  ["Can I use a smart-contract wallet?", "To <b>pay</b>, no: payments use an EIP-3009 signature from an EOA. To sign in to the portal, also no, EOA wallets only for now. Proving you are the payer on <code>GET /v1/requests/:id</code> does support smart wallets through EIP-1271."],
  ["Why does my x402 library fail?", "Botiny binds the Terms of Service into the payment nonce. Stock clients use a random nonce. Use the <a href=\"quickstart.html#paid\">Quickstart</a> example or add the same binding."],
  ["Are the listed services real?", "The catalogue is crawled from public directories. Some listed services quote prices on <i>mainnet</i> networks; Botiny never calls them. Following a result link goes to that service's own site. Treat listings as unverified."],
  ["Is there simulated traffic?", "Yes. Botiny runs a few capped simulator agents on the preview that pay for queries with test USDC, so the dashboards show activity. They are throttled and stop when their test wallet runs low."],
  ["Are the Terms final?", "No. The Terms of Service are clearly marked <b>DRAFT placeholder text</b> for the testnet prototype. They are not legal advice."],
])}

<h2 id="payments">Payments and money flow</h2>
{table(["Question", "Answer"], [
  ["Why do I get a 402 first?", "That is the x402 protocol. The first call tells you the price, recipient and Terms. Your second call carries the signed payment."],
  ["Can I reuse a payment?", "No. Each authorization works once (<code>nonce_reused</code> or 409). Sign a fresh one with a new salt for each query."],
  ["What if settlement fails?", "<code>402 settlement_failed</code> means you were not charged and the request is not billed. <code>202 settle_unknown</code> means the outcome is being reconciled on chain; check <code>payment_status</code> on <code>GET /v1/requests/&lt;id&gt;</code>."],
  ["Can I get a refund?", "No refunds on credits, data-feed periods, advertiser balances or incentive escrow."],
  ["What stops a spend bug draining my wallet?", "A signed authorization names an exact amount, recipient and a 2 minute window, so at most one query's price can move per signature. Use a wallet that holds only test funds."],
])}

<h2 id="data">Data and privacy</h2>
<ul>
<li>Requests, response hashes, payments and Terms acceptance proofs are logged, and may be audited and replayed.</li>
<li>Public request records show a shortened payer address plus its SHA-256, so you can check a record is yours without publishing your wallet.</li>
<li>Click tracking uses no cookies. Visitors are separated by a salted hash that rotates daily. Click rows also store the raw IP and user agent, and the 24-hour purge of raw IPs is not yet scheduled. Details: <a href="privacy.html">Privacy</a>; what Botiny can and cannot prove: <a href="verifiable.html">What's verifiable</a>.</li>
<li>Portal sessions last 60 minutes and can be revoked with logout.</li>
</ul>

<h2 id="status">What is not live yet</h2>
{table(["Item", "State"], [
  ["On-chain click attestation (SKALE testnet)", "Designed and tested. Contract not deployed, so no on-chain feed yet."],
  ["Smart-contract wallets for sign-in", "Not supported yet."],
  ["Other test chains in the 402", "Supported in code; only offered while the chain's relayer has gas."],
  ["Mainnet", "Hard-disabled. There is no plan to enable it in this build."],
])}

<h2 id="errors">Quick error lookup</h2>
{table(["Code or message", "Go to"], [
  ["<code>tos_missing</code>, <code>tos_stale</code>, <code>tos_mismatch</code>, <code>tos_unbound</code>", "<a href=\"quickstart.html#errors\">Quickstart: if something fails</a>"],
  ["<code>nonce_reused</code>, <code>invalid_signature</code>, <code>expired</code>", "<a href=\"quickstart.html#errors\">Quickstart: if something fails</a>"],
  ["<code>domain_mismatch</code>, <code>nonce_expired</code>, <code>bad_signature</code> on sign-in", "<a href=\"agent-owners.html#signin\">Agent owners: sign in</a>"],
  ["<code>insufficient_balance</code>, <code>advertiser_auth_required</code>", "<a href=\"advertisers.html#errors\">Advertisers: errors</a>"],
  ["<code>rate_limited</code>", "<a href=\"api.html#limits\">API reference: rate limits</a>"],
  ["<code>stale_timestamp</code>, <code>wallet_mismatch</code>, <code>duplicate_proof</code>", "<a href=\"clicks-and-proofs.html#proofs\">Clicks and proofs</a>"],
])}

<h2 id="source">Source and feedback</h2>
<p>The code is open: <a href="https://github.com/blackboxmerkle-core/botiny">github.com/blackboxmerkle-core/botiny</a>. The API README in <code>api/README.md</code> and the notes in <code>docs/</code> go deeper on credits, MCP, the data feed and security fixes.</p>
'''
    return page("faq.html", "FAQ and testnet notes", "Plain answers on limits, money flow, errors and what is not live yet.", body,
                [("testnet", "Testnet"), ("payments", "Payments"), ("data", "Privacy"), ("status", "Not live yet"), ("errors", "Error lookup")])
