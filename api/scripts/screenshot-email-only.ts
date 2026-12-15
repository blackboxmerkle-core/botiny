// BE-17 screenshots: email-only sign-in with a role choice, wallet connect + reconnect, and the role-scoped dashboards.
// Run against a LOCAL server on a throwaway database (PAYMENT_MODE=mock, EMAIL_TEST_MODE=1). Uses a fake EIP-1193 wallet
// injected into the page; the key is generated per run and never leaves this process. Testnet only, nothing is paid.
//   BASE=http://127.0.0.1:8499 DATABASE_URL=postgres://.../botiny_shots OUT=/workspace/botiny/shots npx tsx scripts/screenshot-email-only.ts
import { chromium, type Page, type BrowserContext } from "playwright-core";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { pool } from "../src/db";
import { hashPassword } from "../src/email-auth";
import { tosHashOf, DEFAULT_TOS } from "../src/tos";

const BASE = process.env.BASE ?? "http://127.0.0.1:8499", OUT = process.env.OUT ?? "/workspace/botiny/shots", PW = "correct horse battery 9";
const W1 = privateKeyToAccount(generatePrivateKey()), W2 = privateKeyToAccount(generatePrivateKey());
let n = 0;
async function account(email: string) {
  const id = "acc_" + Math.random().toString(16).slice(2, 10).padEnd(16, "0");
  await pool.query("INSERT INTO portal_accounts(account_id,email,email_norm,password_hash,email_verified_at) VALUES ($1,$2,$3,$4,now()) ON CONFLICT (email_norm) DO NOTHING", [id, email, email.toLowerCase(), await hashPassword(PW)]);
  return id;
}
async function paidQueries(payer: string, k: number) {
  for (let i = 0; i < k; i++) await fetch(BASE + "/v1/recommend", { method: "POST", headers: { "content-type": "application/json", "X-TOS-ACCEPT": tosHashOf(DEFAULT_TOS.agent),
    "X-PAYMENT": `mock:shot${Date.now()}${n++}:${payer}`, "X-Agent-Id": i % 3 ? "trip-planner" : "price-watcher" }, body: JSON.stringify({ query: "hotel booking API for travel agents", k: 5 }) });
}
/** A browser wallet in the page: EIP-6963 announce + window.ethereum. connected=false means eth_accounts is empty until eth_requestAccounts. */
async function withWallet(ctx: BrowserContext, acct: ReturnType<typeof privateKeyToAccount> | null, connected = false) {
  if (!acct) return;
  await ctx.exposeBinding("__botinyTestSign", async (_s, hex: string) => acct.signMessage({ message: { raw: hex as `0x${string}` } }));
  // Injected as a plain string: tsx/esbuild rewrites functions with a __name() helper that does not exist in the page,
  // which silently killed the earlier function-based init script (the page then correctly said "No wallet detected").
  await ctx.addInitScript(`(() => {
    let on = sessionStorage.getItem("__tw_on") === "1" || ${connected ? "true" : "false"}; const address = ${JSON.stringify(acct.address)};
    const provider = { request: async ({ method, params }) => {
      if (method === "eth_accounts") return on ? [address] : [];
      if (method === "eth_requestAccounts") { on = true; sessionStorage.setItem("__tw_on", "1"); return [address]; }   // a real wallet keeps the site permission across page loads
      if (method === "eth_chainId") return "0x14a34";
      if (method === "personal_sign") return window.__botinyTestSign(params[0]);
      throw Object.assign(new Error("unsupported " + method), { code: 4200 });
    }, on() {}, removeListener() {} };
    const info = { uuid: "test-wallet-1", name: "Test Wallet", icon: "", rdns: "dev.botiny.testwallet" };
    const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
    window.addEventListener("eip6963:requestProvider", announce); announce();
  })();`);
}
async function signIn(page: Page, email: string, role: "advertiser" | "publisher" | null) {
  await page.goto(BASE + "/portal/signin.html"); await page.waitForSelector("#em-form");
  if (role) await page.check(`input[name=role][value=${role}]`);
  await page.fill("#em-email", email); await page.fill("#em-pw", PW); await page.click("#em-form button[type=submit]");
}
const shot = (page: Page, name: string) => page.screenshot({ path: `${OUT}/email-only-${name}.png`, fullPage: true });

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const mk = async (acct: any, connected = false) => { const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } }); await withWallet(ctx, acct, connected); const page = await ctx.newPage(); (globalThis as any).__lastPage = page; page.on("console", m => { if (m.type() === "error") console.error("console:", m.text().slice(0, 300)); }); return { ctx, page }; };
  await account("ana@example.com"); await account("bo@example.com");
  await paidQueries(W1.address, 7);

  // 1. sign-in page, and the block when no role is chosen
  let { ctx, page } = await mk(null);
  await page.goto(BASE + "/portal/signin.html"); await page.waitForSelector("#em-form"); await shot(page, "01-signin");
  await signIn(page, "ana@example.com", null); await page.waitForSelector("#role-err"); await shot(page, "02-role-required"); await ctx.close();

  // 2. first sign-in as Publisher: no wallet yet -> connect step (03) -> sign -> dashboard with the stored wallet's data (04)
  ({ ctx, page } = await mk(W1));
  await signIn(page, "ana@example.com", "publisher"); await page.waitForSelector("#connect-wallet [data-wallet-id]"); await shot(page, "03-connect-wallet");
  await page.click("#connect-wallet [data-wallet-id]"); await page.waitForURL(/overview\.html/, { timeout: 15000 }); await page.waitForSelector("[data-wallet-state]"); await page.waitForTimeout(800);
  await shot(page, "04-dashboard-stored-wallet-data"); await ctx.close();

  // 3. later sign-in in a fresh browser whose wallet app has not exposed the account yet: the page asks it to connect, finds the stored wallet (05)
  ({ ctx, page } = await mk(W1));
  await signIn(page, "ana@example.com", "publisher"); await page.waitForURL(/overview\.html/, { timeout: 15000 }); await page.waitForSelector("[data-wallet-state=match]"); await page.waitForTimeout(800);
  await shot(page, "05-later-signin-wallet-reconnected"); await ctx.close();

  // 4. later sign-in with a DIFFERENT wallet connected (06): said plainly, stored wallet unchanged, dashboard still for the stored wallet
  ({ ctx, page } = await mk(W2, true));
  await signIn(page, "ana@example.com", "publisher"); await page.waitForSelector("[data-wallet-state=mismatch]"); await shot(page, "06a-wrong-wallet-at-signin");
  await page.click("#go-dash"); await page.waitForURL(/overview\.html/); await page.waitForSelector("[data-wallet-state=mismatch]"); await page.waitForTimeout(800); await shot(page, "06-wrong-wallet-dashboard"); await ctx.close();
  const stored = (await pool.query("SELECT wallet FROM portal_accounts WHERE email_norm='ana@example.com'")).rows[0].wallet;
  if (stored !== W1.address.toLowerCase()) throw new Error("stored wallet changed!");

  // 5. browser without a wallet extension: dashboard from the stored wallet, labelled "not connected in this browser" (07)
  ({ ctx, page } = await mk(null));
  await signIn(page, "ana@example.com", "publisher"); await page.waitForURL(/overview\.html/, { timeout: 15000 }); await page.waitForSelector("[data-wallet-state]"); await page.waitForTimeout(800); await shot(page, "07-no-extension-dashboard");

  // 6. same email as Advertiser (08): its own dashboard; the publisher pages say they are for the other role (08c)
  await pool.query("INSERT INTO advertisers(advertiser_id,name,api_key_hash,created_via) VALUES ('adv:shots00000000000001','Harbour View Hotel',NULL,'self_serve') ON CONFLICT DO NOTHING");
  await pool.query("UPDATE portal_accounts SET advertiser_id='adv:shots00000000000001' WHERE email_norm='ana@example.com'");
  await shot(page, "08a-publisher-dashboard");
  await page.evaluate(async () => { await fetch("/v1/auth/logout", { method: "POST", headers: { "X-Botiny-Client": "portal", authorization: "Bearer " + sessionStorage.getItem("botiny.bts") } }); sessionStorage.clear(); });
  await signIn(page, "ana@example.com", "advertiser"); await page.waitForURL(/advertiser\.html/, { timeout: 15000 }); await page.waitForTimeout(1200); await shot(page, "08b-advertiser-dashboard");
  await page.goto(BASE + "/portal/agents.html"); await page.waitForTimeout(1000); await shot(page, "08c-advertiser-on-publisher-page"); await ctx.close();

  await browser.close(); await pool.end();
  console.log("shots written to " + OUT);
})().catch(async e => { console.error(String(e).slice(0, 400)); try { await (globalThis as any).__lastPage?.screenshot({ path: OUT + "/email-only-debug.png" }); console.error(await (globalThis as any).__lastPage?.evaluate(() => document.body.innerText.slice(0, 1500))); } catch { } process.exit(1); });
