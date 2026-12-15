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
  await ctx.addInitScript(({ address, connected }) => {
    let on = connected;
    const provider = { request: async ({ method, params }: any) => {
      if (method === "eth_accounts") return on ? [address] : [];
      if (method === "eth_requestAccounts") { on = true; return [address]; }
      if (method === "eth_chainId") return "0x14a34";
      if (method === "personal_sign") return (window as any).__botinyTestSign(params[0]);
      throw Object.assign(new Error("unsupported " + method), { code: 4200 });
    }, on() {}, removeListener() {} };
    const info = { uuid: "test-wallet-1", name: "Test Wallet", icon: "", rdns: "dev.botiny.testwallet" };
    const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
    window.addEventListener("eip6963:requestProvider", announce); announce();
  }, { address: acct.address, connected });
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

  // 2. first sign-in as Publisher: no wallet yet -> connect step -> sign -> dashboard with the wallet's data
  ({ ctx, page } = await mk(W1));
  await signIn(page, "ana@example.com", "publisher"); await page.waitForSelector("#connect-wallet [data-wallet-id]"); await shot(page, "03-connect-wallet");
  await page.click("#connect-wallet [data-wallet-id]"); await page.waitForURL(/overview\.html/, { timeout: 15000 }); await page.waitForSelector("[data-wallet-state]"); await page.waitForTimeout(600);
  await shot(page, "04-publisher-dashboard-connected"); await ctx.close();

  // 3. later sign-in, same wallet app (not yet exposing the account): the page asks it to connect, finds the stored wallet, opens the dashboard
  ({ ctx, page } = await mk(W1));
  await signIn(page, "ana@example.com", "publisher"); await page.waitForURL(/overview\.html/, { timeout: 15000 }); await page.waitForSelector("[data-wallet-state]"); await page.waitForTimeout(600);
  await page.goto(BASE + "/portal/agents.html"); await page.waitForSelector("[data-wallet-state]"); await page.waitForTimeout(600); await shot(page, "05-reconnect-agents"); await ctx.close();

  // 4. later sign-in with a DIFFERENT wallet connected: said plainly, stored wallet unchanged, dashboard still for the stored wallet
  ({ ctx, page } = await mk(W2, true));
  await signIn(page, "ana@example.com", "publisher"); await page.waitForSelector("[data-wallet-state=mismatch]"); await shot(page, "06-wrong-wallet-at-signin");
  await page.click("#go-dash"); await page.waitForURL(/overview\.html/); await page.waitForSelector("[data-wallet-state=mismatch]"); await page.waitForTimeout(600); await shot(page, "07-wrong-wallet-dashboard"); await ctx.close();

  // 5. browser without a wallet extension: dashboard from the stored wallet, labelled "not connected in this browser"
  ({ ctx, page } = await mk(null));
  await signIn(page, "ana@example.com", "publisher"); await page.waitForURL(/overview\.html/, { timeout: 15000 }); await page.waitForSelector("[data-wallet-state]"); await page.waitForTimeout(600); await shot(page, "08-no-extension-dashboard");

  // 6. same email signed in as Advertiser: advertiser sign-up, and the publisher pages say they are for the other role
  await page.evaluate(async () => { await fetch("/v1/auth/logout", { method: "POST", headers: { "X-Botiny-Client": "portal", authorization: "Bearer " + sessionStorage.getItem("botiny.bts") } }); sessionStorage.clear(); });
  await signIn(page, "ana@example.com", "advertiser"); await page.waitForURL(/advertiser-signup\.html/, { timeout: 15000 }); await page.waitForTimeout(900); await shot(page, "09-advertiser-signup");
  await page.goto(BASE + "/portal/agents.html"); await page.waitForTimeout(900); await shot(page, "10-advertiser-on-publisher-page"); await ctx.close();

  await browser.close(); await pool.end();
  console.log("shots written to " + OUT);
})().catch(async e => { console.error(String(e).slice(0, 400)); try { await (globalThis as any).__lastPage?.screenshot({ path: OUT + "/email-only-debug.png" }); console.error(await (globalThis as any).__lastPage?.evaluate(() => document.body.innerText.slice(0, 1500))); } catch { } process.exit(1); });
