// Headless screenshots of the live demo chat (/demo/) and its operator dashboard (/demo/admin).
// Usage: DEMO_URL=https://… [DASHBOARD_USER=… DASHBOARD_PASSWORD=…] OUT=dir npx tsx scripts/screenshot-demo.ts
// Sends one real chat message (=> one real testnet query), clicks the first result, then captures the console.
import { chromium } from "playwright-core";
const base = (process.env.DEMO_URL ?? "https://preview.botiny.blackboxmerkle.xyz").replace(/\/$/, ""), out = process.env.OUT ?? ".";
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.goto(base + "/demo/", { waitUntil: "networkidle" });
  await p.click(`#models button[data-id="${process.env.MODEL ?? "gemini-3.5-flash-lite"}"]`);
  const send = async (msg: string) => {
    await p.fill("#t", msg);
    await p.click("#send");
    await p.waitForSelector(".tool .card.ad, hr.nomatch", { timeout: 120_000 });
    await p.waitForFunction(() => !document.querySelector("#send")?.hasAttribute("disabled"), { timeout: 30_000 }).catch(() => {});
  };
  if (process.env.AD_STATES === "1") {
    await p.setViewportSize({ width: 1440, height: 1100 });
    await send("Plan a 3-day holiday in Lisbon for me");
    await p.waitForSelector(".tool .card.ad", { timeout: 30_000 });
    await p.waitForSelector(".tool .card:not(.ad)", { timeout: 15_000 }).catch(() => {});
    await p.evaluate(() => {
      document.querySelectorAll(".msg.a").forEach(m => {
        const tool = m.querySelector(".tool");
        const who = m.querySelector(".who");
        if (!tool || !who) return;
        let n: ChildNode | null = who.nextSibling;
        while (n && n !== tool) { const next = n.nextSibling; if ((n as HTMLElement).style) (n as HTMLElement).style.display = "none"; else if (n.nodeType === 3) n.textContent = ""; n = next; }
      });
    });
    const ad = p.locator(".tool .card.ad").first();
    await ad.scrollIntoViewIfNeeded();
    await ad.hover();
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${out}/${process.env.OUT_FILE ?? "demo-ad-states.png"}`, fullPage: false });
  } else {

    await p.fill("#t", process.env.MSG ?? "I need a pay-per-call API my agent can use to find tools and MCP servers. Any suggestions?");
    await p.click("#send");
    const noMatch = process.env.NO_MATCH === "1";
    await p.waitForSelector(noMatch ? "hr.nomatch" : ".tool .cards", { timeout: 120_000 });
    if (!noMatch) {
      const card = p.locator(".tool .card").first();
      const [tab] = await Promise.all([ctx.waitForEvent("page", { timeout: 20_000 }).catch(() => null), card.click()]);
      if (tab) { await tab.waitForLoadState("domcontentloaded", { timeout: 20_000 }).catch(() => {}); console.log("clicked ->", tab.url().slice(0, 80)); await tab.close(); }
    }
    await p.locator(noMatch ? "hr.nomatch" : ".tool").first().scrollIntoViewIfNeeded();
    await p.waitForTimeout(noMatch ? 2500 : 9000);
    await p.screenshot({ path: `${out}/${process.env.OUT_FILE ?? "demo-chat.png"}`, fullPage: false });
  }
  console.log("console", await p.locator(".kpis").innerText());
  if (process.env.DASHBOARD_PASSWORD) {
    const a = await b.newContext({ viewport: { width: 1440, height: 1300 }, httpCredentials: { username: process.env.DASHBOARD_USER || "admin", password: process.env.DASHBOARD_PASSWORD } });
    const ap = await a.newPage();
    await ap.goto(base + "/demo/admin", { waitUntil: "networkidle" });
    await ap.waitForSelector("#aud .kpi", { timeout: 30_000 }); await ap.waitForTimeout(4000);
    await ap.screenshot({ path: `${out}/demo-admin.png`, fullPage: true });
    console.log("admin", (await ap.locator("#aud").innerText()).replace(/\s+/g, " ").slice(0, 200));
  }
  await b.close();
})().catch(e => { console.error(e?.message ?? e); process.exit(1); });
