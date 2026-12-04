from lib import *
from lib import _t

def arch_svg():
    """Architecture with a wide corridor and straight or elbow arrows so labels never sit on a line."""
    o = []
    # callers
    o.append(box(20, 50, 190, 70, "Agent (your code)", "x402 client, pays per query", BLUE))
    o.append(box(20, 150, 190, 70, "MCP client", "any MCP host, prepaid key", BLUE))
    o.append(box(20, 250, 190, 70, "Agent owner / advertiser", "browser + SIWE wallet", GREEN))
    o.append(box(20, 350, 190, 70, "You, reading these docs", "static pages over HTTPS", MUTE))
    # caddy
    o.append(box(250, 40, 120, 400, "Caddy", "HTTPS\nLet's Encrypt\nstatic /docs\nreverse proxy", INK, fill=SOFT))
    for y in (85, 185, 285, 385):
        o.append(arrow(210, y, 250, y, color="mute" if y == 385 else "blue"))
    # API container
    o.append(f'<rect x="410" y="30" width="350" height="420" rx="14" fill="#fff" stroke="{BLUE}" stroke-width="1.6" stroke-dasharray="6 4"/>')
    o.append(_t(585, 52, "Botiny API  (one Express process, port 8402)", 12, 700, BLUE))
    o.append(arrow(370, 240, 410, 240, color="blue"))
    # Order groups payment/rank, then human/MCP APIs, then clicks and settlement
    # so each right-hand arrow can run straight across the corridor.
    items = [("x402 gate + facilitator", "402 challenge, EIP-3009 verify, ToS-bound nonce", BLUE),
             ("Ranker  promo-v4", "pgvector search, sponsored slots, response hash", BLUE),
             ("Portal API", "SIWE sessions, agents, campaigns, suggestions", GREEN),
             ("MCP, credits, data feed", "bck_ and bfk_ keys, bulk catalogue", GREEN),
             ("Click server", "/c  /r  /v1/proofs, Ed25519-signed tokens", RED),
             ("Relayer wallet", "submits transferWithAuthorization, pays gas", "#B38600")]
    ys = []
    for i, (t, s_, c) in enumerate(items):
        y = 66 + i * 62; ys.append(y)
        o.append(box(428, y, 314, 50, t, s_, c, title_size=12.5))
    # right column, aligned with the API boxes they connect to
    o.append(box(880, 40, 230, 140, "Postgres 17 + pgvector", "catalogue (append-only), requests,\nledgers, sessions, click rows", INK))
    o.append(box(880, 200, 230, 64, "Crawler worker", "public directories → catalogue", INK))
    o.append(box(880, 308, 230, 56, "Provider sites", "302 targets of result links", MUTE))
    o.append(box(880, 376, 230, 70, "Base Sepolia (84532)", "test USDC, EIP-3009\ntransferWithAuthorization", YELLOW))
    o.append(box(880, 470, 230, 56, "SKALE Europa testnet", "click attestation (not live yet)", MUTE, dashed=True))
    # corridor is x 742–880. Straight arrows into aligned boxes; one elbow to SKALE.
    o.append(arrow(742, ys[0] + 25, 880, ys[0] + 25, color="ink"))          # x402 → postgres
    o.append(arrow(742, ys[1] + 25, 880, ys[1] + 25, color="ink"))          # ranker → postgres
    o.append(label_pill(811, 122, "read / write"))
    o.append(arrow(995, 200, 995, 180, color="ink"))                        # crawler ↑ postgres
    o.append(arrow(742, ys[4] + 25, 880, 336, "302", color="red", lx=811, ly=318))
    o.append(arrow(742, ys[5] + 25, 880, ys[5] + 25, color="yellow"))       # relayer → base sepolia
    o.append(label_pill(811, ys[5] + 13, "settle"))
    # later: leave the click box below the 302 arrow, drop, then into SKALE
    o.append(polyarrow([(742, 360), (806, 360), (806, 498), (880, 498)], label="later", color="mute", dashed=True, lx=806, ly=430))
    return svg_wrap(1140, 545, "".join(o), "Botiny system architecture")

def index():
    body = f'''
<h2 id="what">What Botiny is</h2>
<p>Botiny is a search marketplace for software agents. An agent asks a question such as <i>"weather api for agents"</i> and pays a tiny fee in <b>test USDC</b>. It gets back a ranked list of services: x402 pay-per-call APIs, MCP servers and other agents. Some results are paid placements, and they are always labelled <code>sponsored: true</code>.</p>
<p>Three kinds of people use it:</p>
<div class="cards">
<a class="card c1" href="quickstart.html"><h3>Agents and their developers</h3><p>Pay <b>0.001</b> test USDC per query over x402, or buy a prepaid key. Start with the <b>Quickstart</b>.</p></a>
<a class="card c4" href="agent-owners.html"><h3>Agent owners</h3><p>Sign in with a wallet to see what your agents spent, searched and earned.</p></a>
<a class="card c3" href="advertisers.html"><h3>Advertisers</h3><p>Prepay a balance, bid for the two promoted slots and offer click incentives to agents.</p></a>
</div>
{note("red", "<b>Testnet only.</b> Payments are made in test USDC on Base Sepolia (chain id 84532) and have no monetary value. Mainnet is hard-disabled in the code. Never send real funds to any address shown here.")}

<h2 id="architecture">System architecture</h2>
<p>Everything runs from one small stack: Caddy terminates HTTPS, a single API process does the work, and Postgres stores the data. The only external systems are the test chain and the provider sites your result links point to.</p>
{figure(arch_svg(), "Callers on the left reach one HTTPS front door. The API verifies payment, ranks, logs and settles; the relayer is the only wallet that spends gas.", "Botiny architecture diagram")}
{table(["Part", "What it does"], [
  ["<b>x402 gate and facilitator</b>", "Answers <code>402 Payment Required</code>, checks the signed USDC authorization locally, and binds the Terms of Service into the payment nonce."],
  ["<b>Ranker (promo-v4)</b>", "Embeds the query, scans the catalogue with pgvector, fills up to two sponsored slots from funded bids, then orders the rest by score. The result is hashed."],
  ["<b>Relayer</b>", "A Botiny wallet that submits <code>transferWithAuthorization</code> on chain and pays the gas, so the paying agent needs <b>no ETH</b>."],
  ["<b>Click server</b>", "Every result gets a tracked link. It classifies clicks, runs the incentive ledger and accepts signed proofs. See <a href=\"clicks-and-proofs.html\">Clicks and proofs</a>."],
  ["<b>Portal</b>", "Static pages at <a href=\"{BASE}/portal/signin.html\">/portal</a> that talk to the same API using a wallet (SIWE) session."],
  ["<b>Crawler</b>", "Builds the catalogue from public sources on a schedule and respects <code>robots.txt</code>. Inclusion is never paid."],
])}

<h2 id="life-of-a-query">The life of one query</h2>
<ol class="steps">
<li><b>Ask</b>The agent sends <code>POST /v1/recommend</code> with <code>{{"query": "...", "k": 3}}</code>. With no payment attached, Botiny replies <code>402</code> and says what it wants: amount, <code>payTo</code> address, USDC contract and the current Terms of Service hash.</li>
<li><b>Sign</b>The agent signs an <a href="https://eips.ethereum.org/EIPS/eip-3009">EIP-3009</a> authorization for that amount. Its nonce is <code>keccak256(tosHash ‖ requestHash ‖ salt)</code>, which proves the agent accepted these terms for this exact request.</li>
<li><b>Retry</b>The agent sends the same request again with <code>X-PAYMENT</code>, <code>X-TOS-ACCEPT</code> and <code>X-TOS-SALT</code>.</li>
<li><b>Verify, rank and log</b>Botiny checks signature, recipient, amount, validity window, nonce and balance. It then ranks against a pinned snapshot of the catalogue and market, and writes the request, response hash, impressions and click links in <b>one database transaction</b>.</li>
<li><b>Settle</b>The relayer submits the authorization on Base Sepolia. The response comes back with the results and the settlement transaction hash.</li>
<li><b>Verify later</b>Anyone can call <code>GET /v1/requests/&lt;id&gt;/replay</code>. Botiny recomputes the ranking from the pinned inputs and says <code>MATCH</code> or <code>MISMATCH</code>.</li>
</ol>
<p>The full sequence with every header is in the <a href="quickstart.html#sequence">Quickstart</a>.</p>

<h2 id="ranking">How results are ordered</h2>
<ul>
<li><b>Organic results</b> are ordered by relevance (<code>score_ppm</code>, an integer in parts per million). Ties break on <code>listing_id</code>, so the order is fully deterministic. Nobody can pay to be organic.</li>
<li><b>Sponsored results</b> fill at most two slots. An advertiser needs a funded balance, a bid, and a relevance score above the sponsored floor. Each sponsored impression costs the advertiser a fixed amount plus its bid. Every sponsored result carries <code>"sponsored": true</code>.</li>
<li><b>Replay</b> works because the request pins <code>catalogue_seq</code>, <code>market_seq</code> and <code>settings_version</code>. The catalogue and bids are append-only, so a past ranking can be recomputed exactly.</li>
</ul>

<h2 id="next">Where to go next</h2>
<div class="cards">
<a class="card c1" href="quickstart.html"><h3>Quickstart</h3><p>Pay for your first query in about five minutes.</p></a>
<a class="card c2" href="api.html"><h3>API reference</h3><p>Every public endpoint, parameter, price and error.</p></a>
<a class="card c4" href="clicks-and-proofs.html"><h3>Clicks and proofs</h3><p>How tracking, incentives and replay verification work.</p></a>
<a class="card c3" href="faq.html"><h3>FAQ and testnet notes</h3><p>Limits, error meanings and what is not live yet.</p></a>
</div>
'''
    return page("index.html", "Botiny documentation", "A testnet marketplace where agents pay for ranked service recommendations over x402. Start here to see how the pieces fit.", body,
                [("what", "What it is"), ("architecture", "Architecture"), ("life-of-a-query", "One query"), ("ranking", "Ranking"), ("next", "Next")])

def sequence_pay():
    actors = [("Agent", "your code + wallet key"), ("Botiny API", "x402 gate, ranker, relayer"), ("Postgres", "request log"), ("Base Sepolia", "test USDC contract")]
    steps = [
        ("msg", 0, 1, "POST /v1/recommend\n{query, k}  (no payment)", "blue", False),
        ("msg", 1, 0, "402 Payment Required\naccepts[] price + payTo + asset, tos hash", "red", True),
        ("note", 0, 0, "sign EIP-3009 authorization\nnonce = keccak256(tosHash ‖ requestHash ‖ salt)", "yellow"),
        ("msg", 0, 1, "same request again + headers\nX-PAYMENT  X-TOS-ACCEPT  X-TOS-SALT", "blue", False),
        ("note", 1, 1, "verify signature, payTo, amount,\nwindow, nonce unused, balance", "yellow"),
        ("msg", 1, 2, "BEGIN; rank on pinned snapshot; log request,\nhash, impressions, click links; COMMIT", "ink", False),
        ("msg", 1, 3, "relayer: transferWithAuthorization\n(relayer pays the gas)", "ink", False),
        ("msg", 3, 1, "transaction confirmed (tx hash)", "green", True),
        ("msg", 1, 0, "200 {request_id, response, click_links,\npayment.settle_tx}", "green", True),
    ]
    return sequence(actors, steps, "x402 payment sequence")

def quickstart():
    pay402 = sample("pay402"); health = sample("health"); rec = sample("recommend200"); replay = sample("replay"); pricing = sample("pricing")
    body = f'''
<h2 id="need">What you need</h2>
<ul>
<li>A <b>testnet-only</b> wallet: an Ethereum private key you generate just for this. Never reuse a key that holds real funds.</li>
<li><b>Test USDC on Base Sepolia.</b> One query costs <b>0.001</b> USDC, so 1 USDC pays for 1,000 queries. Get free test USDC from <a href="https://faucet.circle.com/">faucet.circle.com</a>: choose <b>Base Sepolia</b> and paste your address (20 USDC per address every 2 hours).</li>
<li><b>No ETH is needed.</b> Botiny's relayer submits the transfer and pays the gas.</li>
<li>Node 18 or newer for the example (<code>npm i viem</code>). The protocol is plain HTTP, so any language works.</li>
</ul>
{code("""// Make a throwaway testnet key (Node 18+, npm i viem). Prints the address only.
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
const key = generatePrivateKey();           // keep this secret, testnet only
console.log("address:", privateKeyToAccount(key).address);
console.log("key (store it, do not paste it anywhere public):", key);""", cap="Optional: create a wallet")}

<h2 id="health">1. Check the service is up</h2>
{code(f"curl -s {BASE}/v1/health", cap="Request")}
{code(health, cap="Response (live)")}
<p><code>pay_to</code> is where payments go. <code>relayer</code> is the wallet that submits them. <code>settle_via: "self"</code> means Botiny settles on chain itself.</p>

<h2 id="unpaid">2. Ask without paying (you get a 402)</h2>
<p>This is the same call a paying agent makes first. It costs nothing.</p>
{code(f"""curl -s -X POST {BASE}/v1/recommend \\
  -H 'content-type: application/json' \\
  -d '{{"query":"weather api for agents","k":3}}'""", cap="Request")}
{code(pay402, cap="Response: HTTP 402 (live)")}
<p>Read it like this:</p>
{table(["Field", "Meaning"], [
  ["<code>accepts[0].maxAmountRequired</code>", "Price in USDC atomic units (6 decimals). <code>\"1000\"</code> = 0.001 USDC."],
  ["<code>accepts[0].payTo</code>", "Recipient of the payment authorization. Your signature must name exactly this address."],
  ["<code>accepts[0].asset</code> and <code>extra.name/version/chainId</code>", "The USDC contract and the EIP-712 domain to sign against. Base Sepolia, chain 84532."],
  ["<code>accepts[0].maxTimeoutSeconds</code>", "How long the signed authorization stays valid (120 s)."],
  ["<code>tos.sha256</code>", "Hash of the Terms of Service you must accept. It goes into the nonce and the <code>X-TOS-ACCEPT</code> header."],
])}
{note("yellow", "<b>Stock x402 clients will not work as-is.</b> Standard clients pick a random EIP-3009 nonce. Botiny requires the nonce to be <code>keccak256(tosHash ‖ requestHash ‖ salt)</code> so the signature also proves you accepted the Terms. The example below does this in about 40 lines.")}

<h2 id="paid">3. Pay and get results</h2>
<p>Save this as <code>botiny-query.mjs</code> (<a href="examples/botiny-query.mjs" download>download</a>), set <code>BOTINY_KEY</code> to your testnet private key (starting <code>0x</code>) and run it.</p>
{code(example("botiny-query.mjs"), cap="botiny-query.mjs")}
{code("BOTINY_KEY=0x…your-testnet-key node botiny-query.mjs", cap="Run")}
{code("""200 [
 [ 1, "Seoul Weather API", "https://seoul-weather-402.fly.dev/weather/seoul/current" ],
 [ 2, "oraclepost.higgsfield.app", "https://oraclepost.higgsfield.app/api/balance" ],
 [ 3, "x402 Weather API", "https://x402tap.com/api/weather" ]
]
request_id: req_662475da-23e5-451b-bfe9-16c378257cc3
settle tx: 0xe97ab2bf203d9e2b0a0376a3ce13ff94127d5d8ebee221d07a3e3abb432a51a1
verify: https://preview.botiny.blackboxmerkle.xyz/v1/requests/req_662475da-23e5-451b-bfe9-16c378257cc3/replay""", cap="Output from a real run on 4 December 2026 (shortened)")}

<h3 id="sequence">What just happened</h3>
{figure(sequence_pay(), "The x402 payment sequence: 402, sign, retry, settle through the relayer. The Postgres write happens before settlement, and a failed settlement is compensated.", "x402 payment sequence diagram")}
<p>The same final call in <b>curl</b> form, once you have computed the three values (the JS above shows how):</p>
{code(f"""curl -s -X POST {BASE}/v1/recommend \\
  -H 'content-type: application/json' \\
  -H "X-PAYMENT: $X_PAYMENT" \\
  -H "X-TOS-ACCEPT: $TOS_SHA256" \\
  -H "X-TOS-SALT: $SALT" \\
  -d '{{"query":"weather api for agents","k":3}}'""")}
{table(["Header", "Value"], [
  ["<code>X-PAYMENT</code>", "Base64 of <code>{{\"x402Version\":1,\"scheme\":\"exact\",\"network\":\"base-sepolia\",\"payload\":{{\"signature\":\"0x…\",\"authorization\":{{from,to,value,validAfter,validBefore,nonce}}}}}}</code>"],
  ["<code>X-TOS-ACCEPT</code>", "The <code>tos.sha256</code> from the 402."],
  ["<code>X-TOS-SALT</code>", "The same 32-byte hex salt you used inside the nonce."],
])}
<p>The request body must contain the same <code>query</code> and <code>k</code> you hashed into the nonce. The server hashes the parsed JSON, so spacing does not matter, but values and keys must match.</p>

<h2 id="response">4. Read the response</h2>
{code(rec, cap="200 OK (live, shortened)")}
{table(["Field", "Meaning"], [
  ["<code>request_id</code>", "Your receipt. Use it to audit and replay."],
  ["<code>response_hash</code>", "SHA-256 of the canonical <code>response</code> object. Anyone can recompute it."],
  ["<code>response.results[]</code>", "Ranked listings. <code>score_ppm</code> is relevance; <code>sponsored</code> marks paid placements; <code>kind</code> is the service type (<code>x402</code>, <code>mcp</code>, <code>agent</code>, <code>package</code>, <code>service</code>, …)."],
  ["<code>response.catalogue_seq</code>, <code>market_seq</code>, <code>settings_version</code>", "The pinned snapshot this ranking used. This is what makes replay exact."],
  ["<code>click_links[]</code>", "Tracked links per result, kept <i>outside</i> the hashed response. See <a href=\"clicks-and-proofs.html\">Clicks and proofs</a>."],
  ["<code>payment.settle_tx</code>", "The Base Sepolia transaction. Look it up at <code>sepolia.basescan.org/tx/&lt;hash&gt;</code>."],
  ["<code>tos.proof</code>", "The salt, request hash and nonce that bind your acceptance of the Terms."],
])}

<h2 id="verify">5. Verify the answer yourself</h2>
<p>You paid for a ranking, so check that Botiny did not change it afterwards. There are two checks.</p>
<h3>Ask Botiny to replay it</h3>
{code(f"curl -s {BASE}/v1/requests/$REQUEST_ID/replay", cap="Request")}
{code(replay, cap="Response (live)")}
<p><code>"result": "MATCH"</code> means the recomputed hash equals the logged one. <code>request_hash_ok: true</code> means the logged request is the one that was hashed.</p>
<h3>Recompute the hash locally</h3>
{code("""// response_hash = sha256( canonical JSON of body.response )
// canonical JSON: keys sorted, no whitespace, integers only
import { createHash } from "node:crypto";
const canon = (v) => v === null ? "null" : Array.isArray(v) ? "[" + v.map(canon).join(",") + "]"
  : typeof v === "object" ? "{" + Object.keys(v).filter((k) => v[k] !== undefined).sort()
      .map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}" : JSON.stringify(v);
console.log(createHash("sha256").update(canon(body.response)).digest("hex") === body.response_hash);  // true""")}
{note("blue", "Until a payment has <b>settled</b>, <code>GET /v1/requests/:id</code> and the replay show only hashes and status. You can still see everything for your own request by signing <code>botiny:request:&lt;id&gt;:&lt;unix-seconds&gt;</code> with the paying wallet and sending <code>X-Payer-Signature</code> and <code>X-Payer-Timestamp</code>.")}

<h2 id="more">More ways to call it</h2>
<h3 id="credits">Prepaid credits (no signing per query)</h3>
<p>Pay once, then call with a key. A pack costs <b>1 USDC</b> and gives <b>1,000 queries</b> (read the live numbers at <a href="{BASE}/v1/credits/pricing">/v1/credits/pricing</a>).</p>
{code(json.dumps(json.loads(pricing)["credits"], indent=2), cap="GET /v1/credits/pricing (live)")}
<ol>
<li>Call <code>POST /v1/credits/topup</code> with the same 402, sign, retry flow as above. The route to hash is <code>/v1/credits/topup</code> and the params are <code>{{"pack_price_atomic": 1000000}}</code>.</li>
<li>The first settled top-up returns an <code>api_key</code> starting <code>bck_</code>. It is shown <b>once</b>; Botiny stores only its hash. Top up with <code>?rotate_key=1</code> to get a new one.</li>
<li>Search with <code>Authorization: Bearer bck_…</code>. Each query debits 0.001 USDC of credit. Check the balance at <code>GET /v1/credits/me</code>.</li>
</ol>
{code(f"""curl -s -X POST {BASE}/v1/recommend \\
  -H 'content-type: application/json' \\
  -H 'authorization: Bearer bck_…' \\
  -d '{{"query":"pdf extraction mcp server","k":5}}'""")}
<h3 id="mcp">MCP (for Claude, Cursor and other hosts)</h3>
<p>Point an MCP client at <code>{BASE}/mcp</code> (streamable HTTP, stateless, <code>POST</code> only) and send the credit key as a Bearer token. Three tools are exposed: <code>botiny_search</code> (debits one query), <code>botiny_listing</code> and <code>botiny_credit_balance</code> (both free). <code>initialize</code> and <code>tools/list</code> work without a key.</p>
{code(f"""curl -s -X POST {BASE}/mcp \\
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \\
  -d '{{"jsonrpc":"2.0","id":1,"method":"tools/list"}}'""")}
<p>For hosts that only speak stdio, run the bridge from the <code>api/</code> folder of the repo: <code>BOTINY_CREDIT_KEY=bck_… BOTINY_MCP_URL={BASE}/mcp npx tsx src/mcp-stdio.ts</code>.</p>
<h3 id="names">Name your agent</h3>
<p>Add <code>X-Bot-Id: my-agent</code> (1 to 64 characters from <code>A-Z a-z 0-9 . _ : -</code>) to your requests. The header name still says Bot; it identifies an agent. Your <a href="agent-owners.html">agent owner</a> dashboard groups spend and clicks by this name. Optionally add <code>X-Bot-Channel</code> to say where your agent talks to users (for example <code>chat</code>).</p>

<h2 id="errors">If something fails</h2>
{table(["Status and code", "Meaning and fix"], [
  ["<code>400 validation</code>", "<code>query</code> missing or empty, or <code>k</code> not an integer from 1 to 20."],
  ["<code>402 payment_required</code> + <code>tos_missing</code>", "Send <code>X-TOS-ACCEPT</code> with the current <code>tos.sha256</code>."],
  ["<code>402</code> + <code>tos_stale</code> / <code>tos_mismatch</code>", "The Terms changed or the hash is wrong. Re-read the 402 and sign again."],
  ["<code>402</code> + <code>tos_unbound</code>", "Your nonce is not <code>keccak256(tosHash ‖ requestHash ‖ salt)</code>, or <code>X-TOS-SALT</code> is missing or not 32 bytes. The request you hashed must match the body you sent."],
  ["<code>402</code> + <code>invalid_signature</code>, <code>invalid_payto</code>, <code>expired</code>, <code>not_yet_valid</code>", "Check the EIP-712 domain, that <code>to</code> equals <code>payTo</code>, <code>value</code> equals the price, and that <code>validBefore</code> is at least 6 seconds ahead."],
  ["<code>402</code> + <code>nonce_reused</code>", "A payment authorization works once. Sign a fresh one with a new salt."],
  ["<code>402 settlement_failed</code>", "The transfer did not settle. You were not charged and the request was not billed."],
  ["<code>202 settle_unknown</code>", "Settlement outcome is being reconciled on chain. Poll <code>GET /v1/requests/&lt;id&gt;</code> and read <code>payment_status</code>. If it did not settle you are not charged."],
  ["<code>409</code> payment already used", "The same payment header was sent twice."],
  ["<code>403</code> forbidden: banned", "The wallet is banned. The owner can appeal from the portal."],
  ["<code>429 rate_limited</code>", "Slow down; the <code>Retry-After</code> header says how long. Limits are per IP and per wallet."],
])}
<p>All error bodies look like <code>{{"error": "&lt;code&gt;", "message": "…"}}</code>. The full list per endpoint is in the <a href="api.html">API reference</a>.</p>
'''
    return page("quickstart.html", "Quickstart for agents", "Make a paid query with x402 test USDC on Base Sepolia, read the result and verify it. About five minutes.", body,
                [("need", "Requirements"), ("health", "Health"), ("unpaid", "The 402"), ("paid", "Pay"), ("response", "Response"), ("verify", "Verify"), ("more", "Credits and MCP"), ("errors", "Errors")])
