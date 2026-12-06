// Live end-to-end check of the self-serve advertiser flow (testnet only) in a headless browser with an injected mock EIP-1193 wallet
// backed by a throwaway key. Reads E2E_WALLET_PRIVATE_KEY from KEY_FILE (0600); never prints it.
// Usage: BASE=https://preview… KEY_FILE=/path OUT=/workspace/botiny/shots npx tsx scripts/e2e-advertiser-signup.ts
import { chromium } from "playwright-core";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync } from "node:fs";
import { paidFetch } from "../src/payclient";
const BASE = (process.env.BASE ?? "https://preview.botiny.blackboxmerkle.xyz").replace(/\/$/, ""), OUT = process.env.OUT ?? ".";
const key = readFileSync(process.env.KEY_FILE!, "utf8").match(/E2E_WALLET_PRIVATE_KEY=(0x[0-9a-fA-F]{64})/)![1] as `0x${string}`;
const acct = privateKeyToAccount(key);
const URL_OK = process.env.LISTING_URL ?? "https://www.nationaltrust.org.uk/", URL_ROBOTS = process.env.ROBOTS_URL ?? "https://www.gutenberg.org/ebooks/search/";
const DESC = process.env.DESC ?? "National Trust: historic houses, gardens and coastline to visit across England, Wales and Northern Ireland";
const NAME = process.env.LISTING_NAME ?? "National Trust", TAGS = process.env.TAGS ?? "heritage, gardens, days out, travel", HOSTRE = new RegExp(process.env.HOST_RE ?? "nationaltrust\\.org\\.uk/?$");
const Q = process.env.QUERY ?? "National Trust places you love houses buildings gardens coast and countryside";
const CATEGORY = process.env.CATEGORY ?? "travel", PREFIX = process.env.PREFIX ?? "advertiser-signup";
const log = (...a: any[]) => console.log(...a);
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.exposeFunction("__sign", async (method: string, params: any[]) => {
    if (method === "personal_sign") { const hex = params[0] as string; return acct.signMessage({ message: Buffer.from(hex.slice(2), "hex").toString("utf8") }); }
    if (method === "eth_signTypedData_v4") { const t = JSON.parse(params[1]); const { EIP712Domain, ...types } = t.types; return acct.signTypedData({ domain: t.domain, types, primaryType: t.primaryType, message: t.message }); }
    throw new Error("unsupported " + method);
  });
  await ctx.addInitScript(`window.ethereum = { isMetaMask: true, request: async ({ method, params }) => {
    if (method === "eth_requestAccounts" || method === "eth_accounts") return ["${acct.address}"];
    if (method === "eth_chainId") return "0x14a34";
    if (method === "wallet_switchEthereumChain") return null;
    return window.__sign(method, params);
  } };`);
  const p = await ctx.newPage(); p.on("pageerror", e => log("PAGEERROR", e.message.slice(0, 200)));
  const shot = (n: string, full = false) => p.screenshot({ path: `${OUT}/${PREFIX}-${n}.png`, fullPage: full });
  if (process.env.ONLY_DASH === "1") {   // re-sign in and capture the dashboard pages only
    await p.goto(`${BASE}/portal/signin.html?as=advertiser&next=advertiser.html`, { waitUntil: "networkidle" }); await p.click("#connect"); await p.waitForURL(/advertiser\.html/, { timeout: 30000 });
    await p.waitForSelector("table"); await p.waitForTimeout(800); await shot("9-dashboard", true);
    await p.goto(`${BASE}/portal/campaigns.html`, { waitUntil: "networkidle" }); await p.waitForTimeout(800); await shot("10-campaigns", true); await b.close(); return;
  }
  if (process.env.CATEGORY_CHECK === "1") {   // existing account: show the category picker, change a listing's category in the UI, show it on every page
    await p.goto(`${BASE}/portal/signin.html?as=advertiser&next=advertiser-signup.html`, { waitUntil: "networkidle" }); await p.click("#connect"); await p.waitForURL(/advertiser-signup\.html/, { timeout: 30000 });
    await p.waitForSelector("#lf"); await p.waitForTimeout(500);
    log("category options:", await p.locator("#lcat option").allInnerTexts());
    await p.fill('#lf [name=url]', "https://www.example-bakery.co.uk/"); await p.fill('#lf [name=name]', "Riverside Bakery"); await p.selectOption("#lcat", "food"); await p.fill('#lf [name=tags]', "sourdough, cakes, local");
    await p.fill('#lf [name=description]', "Family bakery selling sourdough, cakes and pastries baked every morning"); await shot("1-signup-category-picker", true);
    await p.fill('#lf [name=url]', ""); await p.selectOption("#lcat", ""); await p.reload({ waitUntil: "networkidle" }); await p.waitForSelector("#lf");
    const row = p.locator(`.catsel`).first(); await row.selectOption(CATEGORY); await p.locator(".catsave").first().click();
    await p.waitForSelector("#lout .note.blue", { timeout: 30000 }); await shot("2-category-changed"); await p.waitForTimeout(1500); await p.waitForSelector("#lf"); await shot("3-listings-after", true);
    await p.goto(`${BASE}/portal/advertiser.html`, { waitUntil: "networkidle" }); await p.waitForSelector("table"); await p.waitForTimeout(800); await shot("4-dashboard", true);
    await p.goto(`${BASE}/portal/campaigns.html`, { waitUntil: "networkidle" }); await p.waitForTimeout(800); await shot("5-campaigns", true);
    await p.goto(`${BASE}/portal/campaign-new.html`, { waitUntil: "networkidle" }); await p.waitForSelector("#cf"); await shot("6-campaign-new", true);
    await b.close(); return;
  }
  await p.goto(`${BASE}/portal/advertiser-signup.html`, { waitUntil: "networkidle" }); await shot("1-signed-out");
  await p.click('a:has-text("Connect wallet")'); await p.waitForSelector("#connect"); await shot("2-signin");
  await p.click("#connect"); await p.waitForURL(/advertiser-signup\.html/, { timeout: 30000 });
  await p.waitForSelector("#mk, #lf"); if (await p.locator("#mk").count()) { await p.check("#atos"); await p.fill("#aname", "E2E Gutenberg test"); await shot("3-accept-terms");
  await p.click("#mk"); await p.waitForSelector("#lf", { timeout: 30000 }); log("account created"); } else log("account already exists");
  // real listing first (real robots.txt + fetch), then a real robots.txt refusal
  await p.fill('#lf [name=url]', URL_OK); await p.selectOption('#lf [name=category]', CATEGORY); await p.fill('#lf [name=name]', NAME); await p.fill('#lf [name=tags]', TAGS); await p.click("#la");
  await p.waitForSelector("#lout .note", { timeout: 40000 }).catch(() => {}); await p.waitForTimeout(1500);
  if (await p.locator("#lout .note.red").count()) { log("LISTING FAILED:", (await p.locator("#lout").innerText()).replace(/\s+/g, " ").slice(0, 300)); await shot("5-listing-failed"); process.exit(2); }
  log("listing:", (await p.locator("#lout").innerText()).replace(/\s+/g, " ").slice(0, 200)); await shot("5-listing-added");
  await p.reload({ waitUntil: "networkidle" }); await p.waitForSelector("#lf");
  await p.fill('#lf [name=url]', URL_ROBOTS); await p.selectOption('#lf [name=category]', CATEGORY); await p.fill('#lf [name=description]', DESC); await p.click("#la");
  await p.waitForSelector("#lout .note.red", { timeout: 40000 }); log("robots refusal:", (await p.locator("#lout").innerText()).replace(/\s+/g, " ").slice(0, 200)); await shot("4-robots-refused");
  // prepay via x402 from the throwaway wallet
  await p.goto(`${BASE}/portal/topup.html`, { waitUntil: "networkidle" }); await p.waitForSelector("#start");
  await p.fill("#amt", "0.02"); await p.check("#tos"); await p.click("#start");
  await p.waitForSelector("#sign, #pay button, #pay .btn", { timeout: 30000 }); await shot("6-topup-402");
  const btns = await p.locator("#pay button, #pay .btn").allInnerTexts(); log("pay buttons:", btns);
  await p.locator("#pay button, #pay .btn").first().click();
  await p.waitForSelector("#pay:has-text('Top-up confirmed')", { timeout: 120000 });
  const txHref = await p.locator("#pay a[href*='/tx/']").first().getAttribute("href"); log("topup tx:", txHref); await shot("7-topup-confirmed");
  // campaign
  await p.goto(`${BASE}/portal/campaign-new.html`, { waitUntil: "networkidle" }); await p.waitForSelector("#cf");
  await p.fill('#cf [name=bid]', "300"); await p.fill('#cf [name=cap]', "0.002"); await p.check('#cf [name=noinc]');
  p.on("dialog", d => d.accept()); await p.click("#go"); await p.waitForSelector("#cout .note.blue:has-text('Launched')", { timeout: 30000 }); await shot("8-campaign-launched");
  // paid search from the same wallet: the new campaign's ad appears
  const params = { query: Q, k: 5 };
  const r = await paidFetch(`${BASE}/v1/recommend`, "/v1/recommend", params, JSON.stringify(params), { account: acct, networks: ["base-sepolia"], maxAmount: 10_000n, headers: { "X-Agent-Id": "e2e-advertiser-signup" } });
  const body: any = await r.res.json(); const mine = body.response?.results?.find((x: any) => HOSTRE.test(x.address ?? x.url ?? ""));
  log("recommend status", r.res.status, "tx", body.payment?.settle_tx, "results", body.response?.results?.map((x: any) => `${x.sponsored ? "AD " : ""}${x.name}`));
  log("campaign ad shown:", !!mine, mine?.sponsored ? "sponsored" : "organic");
  await p.goto(`${BASE}/portal/advertiser.html`, { waitUntil: "networkidle" }); await p.waitForSelector("table"); await p.waitForTimeout(800); await shot("9-dashboard", true);
  await p.goto(`${BASE}/portal/campaigns.html`, { waitUntil: "networkidle" }); await p.waitForTimeout(800); await shot("10-campaigns", true);
  await b.close();
})().catch(e => { console.error("E2E FAIL", e.message.slice(0, 400)); process.exit(1); });
