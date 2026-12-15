// BE-18 screenshots from SAMPLE data in a throwaway _test database (mock payments, nothing on chain):
//   DATABASE_URL=postgres://agent:agent@localhost:5432/botiny_apikey_shots_test npx tsx scripts/screenshot-apikey-admin.ts [outdir]
// Writes apikey-overview.png, apikey-advertiser.png, admin-overview.png.
process.env.PAYMENT_MODE = "mock"; process.env.CONTRACT_SIG_VERIFY = "off"; process.env.DASHBOARD_PASSWORD = "Shots-Pass-0123456789";
if (!/_test$/.test(new URL(process.env.DATABASE_URL ?? "postgres://x/none").pathname)) throw new Error("use a _test database");
import { randomBytes } from "node:crypto";
import { chromium } from "playwright-core";
(async () => {
  const out = process.argv[2] ?? "/workspace/botiny/shots";
  const { resetTestDb } = await import("../src/seed"); const { pool } = await import("../src/db"); const { createApp } = await import("../src/app");
  const { sha256 } = await import("../src/canonical"); const { tosHashOf, DEFAULT_TOS } = await import("../src/tos");
  await resetTestDb(); const PORT = 8497, base = "http://127.0.0.1:" + PORT; const srv = createApp().listen(PORT);
  const BASIC = { authorization: "Basic " + Buffer.from("admin:" + process.env.DASHBOARD_PASSWORD).toString("base64"), "content-type": "application/json" };
  async function user(email: string, roles: string[], advName?: string) {
    const acc = "acc_" + randomBytes(8).toString("hex"); let adv: string | null = null;
    if (advName) { adv = "adv:" + randomBytes(10).toString("hex"); await pool.query("INSERT INTO advertisers(advertiser_id,name,api_key_hash,created_via) VALUES ($1,$2,NULL,'self_serve')", [adv, advName]); }
    await pool.query("INSERT INTO portal_accounts(account_id,email,email_norm,password_hash,email_verified_at,advertiser_id) VALUES ($1,$2,$3,'scrypt$x',now(),$4)", [acc, email, email, adv]);
    const tok = "bts_" + randomBytes(32).toString("base64url");
    await pool.query("INSERT INTO portal_sessions(token_hash,address,roles,chain_id,expires_at) VALUES ($1,$2,$3,84532,now()+interval '2 hours')", [sha256(tok), "email:" + acc, roles]);
    return { tok, adv };
  }
  const pub = await user("pia@example.com", ["agent_owner"]);
  await user("sam@example.org", ["agent_owner"]);
  const adv = await user("ada@riverside-bakery.example", ["advertiser"], "Riverside Bakery");
  await fetch(base + "/dashboard/api/admin/advertisers/" + encodeURIComponent(adv.adv!) + "/credit", { method: "POST", headers: BASIC, body: JSON.stringify({ amount_atomic: 2_000_000 }) });
  await fetch(base + "/v1/listings", { method: "POST", headers: BASIC, body: JSON.stringify({ provider_id: adv.adv, name: "Riverside Bakery sourdough delivery", description: "Fresh sourdough bread and pastries delivered daily; order online.", address: "https://riverside-bakery.example", cpi_micro_usdc: 400, tags: ["bakery", "food"] }) });
  // the publisher's key (via the API, as the dashboard does), then some searches with and without it
  const k = await (await fetch(base + "/v1/me/api-key", { method: "POST", headers: { authorization: "Bearer " + pub.tok, "content-type": "application/json" }, body: "{}" })).json();
  const TOSH = tosHashOf(DEFAULT_TOS.agent);
  for (let i = 0; i < 9; i++) await fetch(base + "/v1/recommend", { method: "POST", headers: { "content-type": "application/json", "X-TOS-ACCEPT": TOSH, "X-PAYMENT": "mock:s" + i + Date.now(), "X-Agent-Id": i < 6 ? "pia-shopper" : "anon-bot", ...(i < 6 ? { "X-Botiny-Key": k.api_key } : {}) }, body: JSON.stringify({ query: i % 2 ? "sourdough bread delivery bakery" : "x402 payments facilitator", k: 3 }) });
  await pool.query("UPDATE requests SET payment_status='settled' WHERE payment_status='verified'");   // mock rows: show as settled for the board
  // regenerate once from the browser so the shown-once box is visible
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const shot = async (tok: string | null, url: string, file: string, act?: (p: any) => Promise<void>, creds?: any) => {
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 1, ...(creds ? { httpCredentials: creds } : {}) });
    if (tok) await ctx.addCookies([{ name: "botiny_session", value: tok, url: base }]);
    const p = await ctx.newPage(); await p.goto(base + url, { waitUntil: "networkidle" });
    if (act) await act(p);
    await p.waitForTimeout(400); await p.screenshot({ path: out + "/" + file, fullPage: true }); await ctx.close(); console.log("wrote", file);
  };
  await shot(pub.tok, "/portal/overview.html", "apikey-overview.png", async p => {
    await p.waitForSelector("#apikey-card [data-gen]"); p.on("dialog", (d: any) => d.accept()); await p.click("#apikey-card [data-gen]"); await p.waitForSelector("[data-testid=apikey-once]");
    await p.evaluate(() => document.querySelector("#apikey-card")?.scrollIntoView());
  });
  await shot(adv.tok, "/portal/advertiser.html", "apikey-advertiser.png", async p => {
    await p.waitForSelector("#apikey-card [data-gen]"); await p.click("#apikey-card [data-gen]"); await p.waitForSelector("[data-testid=apikey-once]");
  });
  await shot(null, "/admin/", "admin-overview.png", async p => { await p.waitForSelector("#finance"); }, { username: "admin", password: process.env.DASHBOARD_PASSWORD });
  await browser.close(); srv.close(); await pool.end();
})().catch(e => { console.error(e); process.exit(1); });
