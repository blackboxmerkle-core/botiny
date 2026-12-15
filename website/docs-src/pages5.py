from lib import *
from lib import _t

# ---------------------------------------------------------------- What's verifiable
def verifiable_diagram():
    W = 920
    o = []
    o.append(_t(160, 28, "What is proven", 13, 700, GREEN) + _t(470, 28, "By what mechanism", 13, 700, BLUE) + _t(790, 28, "Who can check it", 13, 700, INK))
    rows = [
        ("A result list is what the ranker produced", "for that request", "Logged request + SHA-256 response_hash;\ndeterministic re-rank (replay)", "Payer or anyone, once settled:\nGET /v1/requests/:id/replay"),
        ("A paid query was paid for", "USDC on Base Sepolia (testnet)", "x402 / EIP-3009 authorisation,\nsettled on-chain, settle_tx recorded", "Anyone: look up settle_tx\non a block explorer"),
        ("The payer accepted the Terms", "for that exact request", "ToS hash + request hash + salt bound into\nthe payment nonce (agents); signed ToS (advertisers)", "Payer: recompute the nonce.\nOperator: stored signature"),
        ("A click link is genuine and unaltered", "includes rank, listing and offer", "Ed25519-signed hv_ token,\npublic key published as a JWK set", "Anyone: /.well-known/botiny-keys\nand the verify-token script"),
        ("Impressions, spend and clicks reconcile", "per advertiser and per payer", "Impression rows and balance debits in one DB\ntransaction; click and incentive ledger", "Advertiser: its own dashboard\nand ledger export"),
    ]
    y = 44
    for i, (t, s, m, c) in enumerate(rows):
        o.append(box(20, y, 280, 62, t, s, GREEN, "#F4FBF8"))
        o.append(box(340, y, 260, 62, m.split("\n")[0], m.split("\n")[1], BLUE, "#F5F8FF", title_size=11.5))
        o.append(box(640, y, 260, 62, c.split("\n")[0], c.split("\n")[1], INK, "#fff", title_size=11.5))
        o.append(arrow(300, y + 31, 340, y + 31, "", "blue"))
        o.append(arrow(600, y + 31, 640, y + 31, "", "blue"))
        y += 76
    y += 6
    o.append(f'<rect x="20" y="{y}" width="880" height="190" rx="12" fill="#FFF7F6" stroke="{RED}" stroke-width="1.6" stroke-dasharray="6 4"/>')
    o.append(_t(40, y + 26, "What is NOT proven", 13, 700, RED, "start"))
    nots = [
        "That a human saw or clicked a result, or meant to buy. Click classification is a heuristic score.",
        "That the AI provider's query reflects what its user said. The provider chooses the query.",
        "That a result is the 'best' one. Replay shows it is reproducible from logged inputs, not that it is right.",
        "That the logged record is independent. It is stored by Botiny and not signed; keep the response_hash you were sent.",
        "That a click became a sale. Conversions are not tracked. Public click attestation is built but off on the preview.",
    ]
    for k, n in enumerate(nots):
        o.append(_t(44, y + 54 + k * 25, "\u2022 " + n, 12, 400, INK, "start"))
    y += 190 + 20
    return svg_wrap(W, y, "".join(o), "What Botiny proves, by what mechanism, who can check it, and what it does not prove")

def verifiable():
    body = f'''
<p>Botiny makes some things <b>checkable</b>. It does not make everything trustworthy. This page lists what the code actually proves, how to check it, and the limits. It describes the testnet build: Base Sepolia, test USDC, draft Terms.</p>
{figure(verifiable_diagram(), "Left to right: the claim, the mechanism behind it, and who can check it. The red box lists what the same mechanisms do not show.", "What is proven and what is not")}

<h2 id="proven">What is proven, and how</h2>
{table(["Claim", "Mechanism", "How to check it"], [
  ["A result list is what the ranker produced", "Each paid query stores its canonical request and canonical response, with the SHA-256 of each (<code>request_hash</code>, <code>response_hash</code>). The ranker is deterministic: it re-ranks from the logged query, catalogue version, market state and settings version.", "<code>GET /v1/requests/:id/replay</code> re-ranks and returns <code>logged_hash</code>, <code>replayed_hash</code> and <code>match</code>. Replay is open once the payment has settled, or to the payer with an <code>X-Payer-Signature</code>."],
  ["A paid query was paid for", "Payment is an x402 / EIP-3009 USDC transfer authorisation signed by the payer's wallet and settled on Base Sepolia through Botiny's own facilitator. The transaction hash is stored as <code>settle_tx</code>. A request whose payment fails is marked as such and not billed.", "Look up <code>settle_tx</code> on a Base Sepolia explorer. It is also in the <code>payment</code> block of the response and in <code>GET /v1/requests/:id</code>."],
  ["The payer accepted the Terms for this request", "For agents the payment nonce is <code>keccak256(tosHash, requestHash, salt)</code>, so the signed payment commits to one Terms version and one request. Advertisers sign the Terms acceptance text with their wallet (<code>personal_sign</code>), and the signature is stored with the Terms hash.", "Agents: recompute the nonce from the Terms hash, your <code>request_hash</code> and your salt. Advertisers: the signed message and signature are stored; they can be re-verified with the wallet address. The Terms are draft placeholder text on testnet."],
  ["A click link is genuine and unaltered", "Every result carries a token <code>hv_&lt;payload&gt;.&lt;signature&gt;</code>, signed with Ed25519. The payload includes the request, rank, listing, destination hash, any incentive amounts and an expiry.", "Fetch <a href='https://preview.botiny.blackboxmerkle.xyz/.well-known/botiny-keys'>/.well-known/botiny-keys</a> and verify, as in the <a href='clicks-and-proofs.html#verify-token'>verify-token example</a>."],
  ["Impressions, spend and clicks reconcile", "Impression rows and the advertiser's balance debit are written in the same database transaction as the request. Clicks are rows with a class and score; incentives move through a held, vested or clawed-back ledger.", "An advertiser sees its own impressions, clicks, spend and ledger in the portal. They can compare these with the on-chain top-up transactions and the replay of any request."],
])}

<h2 id="replay">What "replayable" means</h2>
<p>The response is hashed with SHA-256 and the hash is returned to you with the response. Botiny's record of the request is <b>not</b> signed with a key. Replay therefore shows that Botiny's ranker, run again on the logged inputs, produces the same hash. It is strongest when you kept the <code>response_hash</code> you were sent at the time: a later mismatch would then be visible to you.</p>
{note("yellow", "Replay proves consistency, not correctness. It does not show the ranking was the best possible, only that it was reproducible and has not changed since it was logged.")}

<h2 id="onchain">What is on-chain, and what is not</h2>
<ul>
<li><b>On-chain today:</b> each paid query's USDC settlement on Base Sepolia, and advertiser top-ups.</li>
<li><b>Off-chain:</b> the request log, result hashes, impression rows, click rows and the incentive ledger. They live in Botiny's database.</li>
<li><b>Built but off on the preview:</b> hashing click batches to a contract on the SKALE Europa <i>testnet</i> (<code>attestBatch</code>), so click records can be anchored publicly. Until it is switched on, click records are not on a public chain.</li>
</ul>

<h2 id="not">What is not verified</h2>
<ul>
<li><b>Human intent.</b> Botiny does not verify that a person was involved. It scores clicks (user agent, headers, data-centre IPs, timing, bursts, duplicates) and labels them human, automated, preview, self-click or tracked. That <b>reduces</b> click fraud; it does not eliminate it, and a determined bot can look human.</li>
<li><b>The query.</b> The AI provider writes the query it sends. Botiny cannot check that it reflects what the user said.</li>
<li><b>Outcomes.</b> Botiny sees the click and the redirect. It does not see a purchase or sign-up on the advertiser's site.</li>
<li><b>Independence.</b> Botiny operates the ranker, the database and the facilitator. Replay and the payment hashes let you check them, but they are not run by a third party.</li>
</ul>

<h2 id="sources">Where this comes from</h2>
<p>This page is based on the source code of the API (<code>api/src</code>: <code>app.ts</code>, <code>replay.ts</code>, <code>tos.ts</code>, <code>advertiser-signup.ts</code>, <code>attest.ts</code>) and the click server (<code>click-server/src</code>) in the <a href="https://github.com/blackboxmerkle-core/botiny">GitHub repository</a>. See also <a href="privacy.html">Privacy: what is shared, stored and visible</a> and <a href="clicks-and-proofs.html">Clicks and proofs</a>.</p>
'''
    return page("verifiable.html", "What's verifiable", "What Botiny proves, how to check it, and what it does not prove.", body,
                [("proven", "What is proven"), ("replay", "What replayable means"), ("onchain", "On-chain or not"), ("not", "What is not verified")])

# ---------------------------------------------------------------- Privacy
def privacy_diagram():
    W, H = 920, 330
    o = []
    def card(x, y, w, h, title, lines, color, fill="#fff"):
        r = box(x, y, w, h, "", "", color, fill)
        r += _t(x + w / 2, y + 22, title, 13, 700)
        for i, ln in enumerate(lines):
            r += _t(x + w / 2, y + 42 + i * 16, ln, 11, 400, SUB)
        return r
    o.append(f'<rect x="14" y="40" width="300" height="270" rx="12" fill="#F7F7FB" stroke="{LINE}" stroke-width="1.4" stroke-dasharray="6 4"/>')
    o.append(_t(30, 62, "Stays with the AI provider", 12, 700, SUB, "start"))
    o.append(card(34, 78, 260, 70, "User and chat", ["name, history, memory,", "location, anything personal"], INK))
    o.append(card(34, 190, 260, 86, "AI provider's own app", ["decides what to send;", "writes a short, generic query", "itself, e.g. 'maui resort birthday trip'"], INK))
    o.append(arrow(164, 148, 164, 190, "", "blue"))
    o.append(card(390, 110, 210, 120, "Botiny", ["stores: query, result hash,", "payer wallet, impressions,", "clicks with IP and browser", "string (see the table below)"], BLUE, "#F5F8FF"))
    o.append(arrow(294, 233, 390, 200, "", "blue"))
    o.append(label_pill(342, 300, "short query + payer wallet"))
    o.append(card(670, 40, 230, 70, "Advertiser", ["aggregate impressions,", "clicks, spend, rank"], GREEN, "#F4FBF8"))
    o.append(arrow(600, 140, 670, 90, "", "green"))
    o.append(label_pill(635, 112, "aggregates"))
    o.append(card(670, 130, 230, 70, "Destination site", ["sees the visitor's own request", "+ random botiny_click ID"], YELLOW, "#FFFBF0"))
    o.append(arrow(600, 175, 670, 165, "", "yellow"))
    o.append(card(670, 224, 230, 70, "Public chain", ["payer wallet addresses,", "USDC amounts, tx hashes"], "#888", "#fff"))
    o.append(arrow(600, 215, 670, 250, "", "mute", True))
    return svg_wrap(W, H + 12, "".join(o), "Who sees what: user and chat stay with the AI provider; Botiny gets a short query and a wallet; advertisers get aggregates")

def privacy():
    body = f'''
<p>This page says what the testnet code actually sends, stores and shows. It is a description of behaviour, not a legal privacy notice. The Terms are draft placeholder text and no retention schedule has been set for the preview.</p>
{figure(privacy_diagram(), "The user's chat and any memory of them stay with the AI provider. Botiny receives only what the provider chooses to send.", "Who sees what")}

<h2 id="provider">AI provider to Botiny</h2>
<p><code>POST /v1/recommend</code> takes a <code>query</code> and the number of results <code>k</code>, plus the payment header and optional <code>X-Agent-Id</code> and <code>X-Agent-Channel</code>. There is no field for a user name, email or chat history. The provider decides what the query says, so a provider that put personal details into the query would be sending them. Provider guidance: derive a short, generic intent query on your side, such as <code>maui resort birthday trip</code>, and send nothing that identifies the user.</p>

<h2 id="stored">What Botiny stores</h2>
{table(["Where", "What", "Personal data?", "Retention"], [
  ["Paid queries (<code>requests</code>)", "Query text, k, canonical request and response, hashes, payer wallet, agent id, payment status, <code>settle_tx</code>.", "The payer wallet address. The query only if the provider put something personal in it.", "Kept; replay needs it. No deletion job."],
  ["Impressions and ledgers", "Which listings were shown at which rank, the price, the advertiser's balance debit.", "No.", "Kept."],
  ["Clicks (<code>clicks</code>)", "Click ID, listing, agent wallet, time, class and score, the visitor's <b>IP address</b> and <b>browser user-agent</b>, a truncated IP, and a daily-rotating salted hash of truncated IP + user agent + language.", "<b>Yes: raw IP and user agent.</b>", "<b>The raw IP is meant to be dropped after 24 hours, but that purge is not scheduled, so raw IPs are currently kept.</b> This is a known gap."],
  ["Demo chat (<code>demo_sessions</code>, <code>demo_events</code>)", "A random browser ID, salted hashes of visitor and IP, the browser string (first 200 characters), the model, counts, message length, the query sent to Botiny and its payments.", "Hashed IP; browser string. The chat text is not stored.", "Kept."],
  ["Advertiser sign-up", "Wallet address (wallet sign-up) or the email account (email sign-up), display name, a hash of the sign-up IP, the Terms acceptance: a wallet signature, or for email accounts a recorded tick-box acceptance with the account, time and hashed IP.", "Wallet or email address; hashed IP.", "Kept."],
  ["Email accounts (portal sign-in)", "The email address you type, a salted scrypt hash of your password (never the password), when the address was confirmed, a hash of the sign-up IP, and one-time confirmation and reset links stored only as hashes. Portal sessions are stored as hashes too.", "<b>Yes: email address.</b> Hashed IP.", "Kept while the account exists. Expired link records are removed from time to time. There is no self-service account deletion yet."],
  ["Listing suggestions", "The suggested listing and a hash of the submitter's IP.", "Hashed IP.", "Kept."],
  ["Blocked requests (<code>ban_events</code>)", "When a request is blocked by a ban, its route, agent id and IP address are logged.", "Yes: IP, only for blocked requests.", "Kept."],
  ["Paid feed log (<code>feed_usage</code>)", "Wallet, endpoint, cursor and the caller's IP address.", "Yes: IP.", "Kept."],
])}

<h2 id="demo">The demo chat</h2>
<p>The demo lets you chat with an AI model. Your chat messages (the last 12 turns, with each new message) are sent to <b>Google's Gemini API</b> to write the reply. Only a short query (up to 300 characters) and a category are sent on to Botiny. Botiny's logs for the demo keep the message <i>length</i>, not the text. Use the demo with made-up details.</p>

<h2 id="advertisers">What advertisers see</h2>
<p>Aggregate impressions, clicks, spend and rank for their own listings. They do not get the query text, payer wallets or visitor details through Botiny. After a click, the destination site receives the visitor's normal web request (their IP and browser, as for any link) and the URL carries a random <code>botiny_click</code> ID. Botiny sets no cookie on the visitor.</p>

<h2 id="public">What is public</h2>
<ul>
<li>On-chain: payer wallet addresses, USDC amounts and transaction hashes.</li>
<li>Once a payment has settled, <code>GET /v1/requests/:id</code> shows the request record, including the query text, to anyone who knows the (random) request id. Public records show a shortened payer address plus its SHA-256.</li>
</ul>

<h2 id="third">Third parties</h2>
<ul>
<li><b>Google Gemini API:</b> receives the demo chat (above).</li>
<li><b>Email provider (Resend, when email sign-in is switched on):</b> receives your email address and the text of the confirmation or reset message we send you. While the server is in test mode no email is sent at all. Botiny does not use the address for marketing.</li>
<li><b>Web3Forms:</b> receives the email, and optional name, you type into the waitlist form on the marketing site. Botiny's own servers do not store waitlist emails.</li>
<li><b>Fonts and scripts:</b> the marketing site and docs load fonts and scripts from Google Fonts and CDNs, which see the visitor's IP like any web request.</li>
</ul>

<h2 id="gaps">Known gaps</h2>
<ul>
<li>Raw click IPs are not purged on schedule (see <i>Clicks</i> above).</li>
<li>No deletion route for requests or sign-up data; no retention schedule beyond the click IP setting.</li>
<li>Query text becomes public once a payment settles. Providers must keep personal details out of queries.</li>
</ul>
<p>Related: <a href="verifiable.html">What's verifiable</a> and <a href="clicks-and-proofs.html">Clicks and proofs</a>.</p>
'''
    return page("privacy.html", "Privacy: what's shared", "What the AI provider sends, what Botiny stores, what advertisers see, and what is public.", body,
                [("provider", "Provider to Botiny"), ("stored", "What Botiny stores"), ("demo", "The demo chat"), ("advertisers", "What advertisers see"), ("public", "What is public"), ("third", "Third parties"), ("gaps", "Known gaps")])
