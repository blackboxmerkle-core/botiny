import "./helpers/testdb";
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
process.env.DASHBOARD_PASSWORD = "Test-Pass-0123456789";
process.env.GEMINI_API_KEY = "test-key";
delete process.env.DEMO_PAYER_PRIVATE_KEY;
import { createApp } from "../src/app";
import { pool } from "../src/db";
import { resetTestDb } from "../src/seed";

const AUTH = { authorization: "Basic " + Buffer.from("admin:Test-Pass-0123456789").toString("base64") };
const JH = { "content-type": "application/json" };
let base = "", server: any;
const realFetch = globalThis.fetch;
let geminiCalls: any[] = [], geminiReply: (body: any) => any = () => ({ candidates: [{ content: { role: "model", parts: [{ text: "hello from the stub" }] } }] });
before(async () => {
  await resetTestDb();
  await pool.query("TRUNCATE demo_events, demo_sessions, demo_settings");
  globalThis.fetch = (async (u: any, o: any) => {
    if (String(u).startsWith("https://generativelanguage.googleapis.com/")) { const b = JSON.parse(o.body); geminiCalls.push({ url: String(u), body: b }); return new Response(JSON.stringify(geminiReply(b)), { status: 200 }); }
    return realFetch(u, o);
  }) as any;
  server = createApp().listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { globalThis.fetch = realFetch; server.close(); await pool.end(); });
const post = (p: string, b: any, h: any = {}) => realFetch(base + p, { method: "POST", headers: { ...JH, ...h }, body: JSON.stringify(b) });

test("demo page and config are public; admin needs operator auth", async () => {
  assert.equal((await realFetch(base + "/demo/")).status, 200);
  const c = await (await realFetch(base + "/demo/api/config")).json();
  assert.equal(c.models.length, 3); assert.equal(c.paused, false); assert.equal(c.provider.agent_id, "demo-chat");
  assert.equal((await realFetch(base + "/demo/admin")).status, 401);
  assert.equal((await realFetch(base + "/demo/admin/api/stats")).status, 401);
  assert.equal((await realFetch(base + "/demo/admin", { headers: AUTH })).status, 200);
});

const chat = async (body: any) => {   // POST /demo/api/chat streams NDJSON; limits before the stream starts are plain JSON
  const r = await post("/demo/api/chat", body); const t = await r.text();
  if (!(r.headers.get("content-type") ?? "").includes("ndjson")) { const j = JSON.parse(t); return { status: r.status, ...j, stages: [] as string[] }; }
  const lines = t.trim().split("\n").map(l => JSON.parse(l));
  return { status: r.status, stages: lines.filter(l => l.type === "stage").map(l => l.stage), ...lines.find(l => l.type === "result" || l.type === "error") };
};
const isIntent = (b: any) => /turn a chat turn into a search for Botiny/.test(JSON.stringify(b));

test("pipeline: answer first, then a derived intent query, then the Botiny call; one flow, no tools", async () => {
  geminiCalls = [];
  geminiReply = b => ({ candidates: [{ content: { role: "model", parts: [{ text: isIntent(b) ? '```json\n{"query": "browser automation MCP server for coding agents"}\n```' : "Use a headless browser MCP server." }] } }] });
  const s = await (await post("/demo/api/session", { visitor_id: "p1" })).json();
  const r = await chat({ session_id: s.session_id, model: "gemini-3.1-flash-lite", message: "Which MCP server can automate a browser?" });
  assert.equal(r.status, 200); assert.equal(r.reply, "Use a headless browser MCP server.");
  assert.deepEqual(r.stages, ["thinking", "matching"]);
  assert.equal(geminiCalls.length, 2, "one answer call + one intent call");
  assert.ok(geminiCalls.every(c => !c.body.tools), "no tool declarations are sent any more");
  assert.ok(geminiCalls[0].body.systemInstruction); assert.ok(isIntent(geminiCalls[1].body));
  assert.match(JSON.stringify(geminiCalls[1].body), /Use a headless browser MCP server/, "the intent call sees the answer");
  assert.match(r.botiny.query, /software/); assert.match(r.botiny.query, /browser/); assert.match(r.botiny.query, /mcp/i); assert.equal(r.botiny.query.split(" ")[0], "software"); assert.equal(r.botiny.intent_source, "model");
  assert.equal(r.botiny.paid, false, "no demo payer configured in tests: the call fails gracefully but the answer is still returned");
  const con = await (await realFetch(base + "/demo/api/console?session=" + s.session_id)).json();
  assert.equal(con.calls.length, 1); assert.equal(con.calls[0].query, r.botiny.query); assert.match(con.calls[0].query, /browser/); assert.equal(con.calls[0].intent_source, "model");
});

test("pipeline: keyword fallback when the intent call is unusable; Gemma gets instructions in the first turn", async () => {
  geminiCalls = [];
  geminiReply = b => ({ candidates: [{ content: { role: "model", parts: [{ text: isIntent(b) ? "sorry, no json here" : "Playwright and Puppeteer drive browsers for scraping." }] } }] });
  const s = await (await post("/demo/api/session", { visitor_id: "p2" })).json();
  const r = await chat({ session_id: s.session_id, model: "gemma-4-26b-a4b-it", message: "Recommend tools for browser scraping automation" });
  assert.equal(r.botiny.intent_source, "keywords"); assert.match(r.botiny.query, /browser|scraping|automation/);
  assert.equal(geminiCalls[0].body.systemInstruction, undefined); assert.match(geminiCalls[0].body.contents[0].parts[0].text, /\[Instructions\]/);
  assert.ok(isIntent(geminiCalls[1].body) && geminiCalls[1].body.systemInstruction === undefined, "Gemma: intent prompt is in the user turn");
});

test("small talk skips the paid query and says so in the console", async () => {
  geminiCalls = [];
  geminiReply = () => ({ candidates: [{ content: { role: "model", parts: [{ text: "Hello! How can I help?" }] } }] });
  const s = await (await post("/demo/api/session", { visitor_id: "p3" })).json();
  for (const m of ["hi", "thanks!", "what is up"]) {
    const r = await chat({ session_id: s.session_id, model: "gemini-3.5-flash-lite", message: m });
    if (m === "what is up") continue;   // 3 words and not a greeting: gets a query
    assert.equal(r.botiny.skipped, "small talk"); assert.deepEqual(r.stages, ["thinking"]);
  }
  const con = await (await realFetch(base + "/demo/api/console?session=" + s.session_id)).json();
  assert.equal(con.calls.filter((c: any) => c.skipped).length, 2); assert.equal(con.calls.find((c: any) => c.skipped).skip_reason, "small talk");
  assert.equal(con.totals.skipped, 2);
});

test("caps, pause and model switch-off return plain limit messages", async () => {
  geminiCalls = [];
  geminiReply = b => ({ candidates: [{ content: { role: "model", parts: [{ text: isIntent(b) ? '{"query":"x402 payment tools"}' : "answer" }] } }] });
  const s = await (await post("/demo/api/session", { visitor_id: "p4" })).json();
  // payment cap: the answer is still returned, without matches
  assert.equal((await post("/demo/admin/api/settings", { session_payment_cap: 0 }, { ...AUTH, "X-Botiny-Client": "t" })).status, 200);
  await new Promise(ok => setTimeout(ok, 5100));
  const lim = await chat({ session_id: s.session_id, model: "gemini-3.1-flash-lite", message: "which x402 payment tools exist" });
  assert.equal(lim.reply, "answer"); assert.match(lim.botiny.limited, /session payment limit/); assert.deepEqual(lim.botiny.results, []);
  assert.equal((await post("/demo/admin/api/settings", { session_payment_cap: 10, models: { "gemma-4-26b-a4b-it": false }, session_message_cap: 3 }, { ...AUTH, "X-Botiny-Client": "t" })).status, 200);
  await new Promise(ok => setTimeout(ok, 5100));
  const off = await chat({ session_id: s.session_id, model: "gemma-4-26b-a4b-it", message: "hello there friend" });
  assert.equal(off.status, 429); assert.equal(off.error, "demo_limit");
  const cap = await chat({ session_id: s.session_id, model: "gemini-3.1-flash-lite", message: "one more question please" });   // 2nd message
  assert.equal(cap.status, 200);
  const cap3 = await chat({ session_id: s.session_id, model: "gemini-3.1-flash-lite", message: "and a third question" });
  const cap4 = await chat({ session_id: s.session_id, model: "gemini-3.1-flash-lite", message: "and a fourth question" });
  assert.ok([cap3, cap4].some(x => x.status === 429 && /3-message demo limit/.test(x.message)));
  await post("/demo/admin/api/settings", { paused: true }, { ...AUTH, "X-Botiny-Client": "t" });
  await new Promise(ok => setTimeout(ok, 5100));
  const s2 = await (await post("/demo/api/session", { visitor_id: "p5" })).json();
  const p = await chat({ session_id: s2.session_id, model: "gemini-3.1-flash-lite", message: "hello there friend" });
  assert.equal(p.status, 429); assert.match(p.message, /paused/);
  const st = await (await realFetch(base + "/demo/admin/api/stats", { headers: AUTH })).json();
  assert.ok(st.audience.all_time.visitors >= 5); assert.ok(st.usage.botiny_calls >= 3); assert.ok(st.usage.skipped_calls >= 2); assert.ok(st.usage.limit_hits >= 3);
  const raw = (await pool.query("SELECT ip_hash FROM demo_sessions LIMIT 1")).rows[0].ip_hash;
  assert.ok(!/127\.0\.0\.1/.test(raw) && raw.length === 32, "IPs are stored hashed");
});

test("topic-aware intent: the category hint prefixes the query; the user's message is in the intent input", async () => {
  await post("/demo/admin/api/settings", { paused: false, session_message_cap: 30, models: { "gemma-4-26b-a4b-it": true } }, { ...AUTH, "X-Botiny-Client": "t" });
  await new Promise(ok => setTimeout(ok, 5100));
  geminiCalls = [];
  geminiReply = b => ({ candidates: [{ content: { role: "model", parts: [{ text: isIntent(b) ? 'Thinking: {"category": "<one of ...>", "query": "..."}\n{"category": "travel", "query": "Lisbon holiday trip hotels"}' : "Day 1: Alfama and Belém..." }] } }] });
  const s = await (await post("/demo/api/session", { visitor_id: "t1" })).json();
  const r = await chat({ session_id: s.session_id, model: "gemma-4-26b-a4b-it", message: "Plan a 3 day holiday in Lisbon for me" });
  assert.equal(r.botiny.query, "travel plan day holiday lisbon trip hotels"); assert.equal(r.botiny.category, "travel"); assert.equal(r.botiny.intent_source, "model");
  assert.match(JSON.stringify(geminiCalls[1].body), /Plan a 3 day holiday in Lisbon/);
  const con = await (await realFetch(base + "/demo/api/console?session=" + s.session_id)).json();
  assert.equal(con.calls[0].category, "travel");
});

test("relevance gate: weak or unrelated results are dropped; max 1 ad + 3 organic", async () => {
  const { relevant, guessCategory, keywordQuery } = await import("../src/demo");
  const R = (name: string, description: string, sponsored: boolean, score_ppm: number) => ({ name, description, sponsored, score_ppm });
  const out = relevant("travel Lisbon holiday hotels", [
    R("Demo Travel Co. city break holidays", "City breaks in Lisbon and Porto with hotels", true, 380_000),
    R("Showcase developer workflow MCP", "GitHub issues and pull requests", true, 300_000),            // ad, no shared topic word
    R("Demo Kitchen Co. meal plans", "high protein food", false, 230_000),                              // hash collision
    R("Lisbon hotel guide", "hotels in Lisbon", false, 150_000),                                        // shares words, below floor
    R("Lisbon walking tours", "holiday tours in Lisbon", false, 260_000),
  ]);
  assert.deepEqual(out.shown.map(x => x.name), ["Demo Travel Co. city break holidays", "Lisbon walking tours"]); assert.equal(out.hidden, 3);
  // "trip" alone is not enough: a ski-forecast MCP must not appear on a Lisbon holiday query
  const ski = relevant("travel Lisbon 3 day holiday trip itinerary hotels flights", [
    R("eu.skimetric/skimetric", "Snow forecasts, lift status, season history, costs and AI ski trip planning for Europe (MCP server)", false, 280_000),
    R("travel.forgemesh.io", "Fare Pulse — cheapest live fares from a major US hub, cached snapshot.", false, 260_000),
    R("Demo Travel Co. tours and things to do", "Travel guides and walking tours, day trips and things to do on holiday in Lisbon", false, 260_000),
  ]);
  assert.deepEqual(ski.shown.map(x => x.name), ["Demo Travel Co. tours and things to do"]); assert.equal(ski.hidden, 2);
  assert.equal(relevant("shopping student laptop", [R("Showcase x402 tools API", "search tools, APIs and MCP servers", true, 260_000)]).shown.length, 0, "no ad beats an irrelevant ad");
  assert.equal(guessCategory("I want to learn Spanish"), "education"); assert.equal(guessCategory("cheap protein meal plan"), "food"); assert.equal(guessCategory("hello there"), null);
  assert.match(keywordQuery("What laptop should a student buy", ""), /laptop/);
});

test("demo HTML is no-cache with versioned assets and a build footer; no fictional landing pages; payment line behind a flag", async () => {
  const r = await realFetch(base + "/demo/"); const t = await r.text();
  assert.match(r.headers.get("cache-control") ?? "", /no-cache/);
  assert.match(t, /assets\/demo\.js\?v=[A-Za-z0-9]+"/); assert.match(t, /assets\/demo\.css\?v=[A-Za-z0-9]+"/); assert.doesNotMatch(t, /__BUILD_COMMIT__/);
  const v = await (await realFetch(base + "/demo/version")).json(); assert.ok(t.includes(`build <a class="mono" href="https://github.com/blackboxmerkle-core/botiny/commit/${v.commit}"`));
  assert.match((await realFetch(base + `/demo/assets/demo.js?v=${v.commit}`)).headers.get("cache-control") ?? "", /immutable/);
  assert.match((await realFetch(base + "/demo/assets/demo.js")).headers.get("cache-control") ?? "", /no-cache/);
  assert.equal((await realFetch(base + "/demo/landing/travel-city-breaks")).status, 404, "fictional landing pages are no longer served");
  const cfg = await (await realFetch(base + "/demo/api/config")).json(); assert.equal(cfg.show_tx_meta, false, "payment line is off unless DEMO_SHOW_TX_META is set");
  const js = await (await realFetch(base + `/demo/assets/demo.js?v=${v.commit}`)).text();
  assert.match(js, /aria-label="No matching results on Botiny"/);
  assert.doesNotMatch(js, /No close matches on Botiny/);
  assert.doesNotMatch(js, /off-topic/i); assert.doesNotMatch(js, /results hidden/i);
  assert.match(js, /class="ad-label">Ad</); assert.doesNotMatch(js, /Demo ad \(testnet\)/); assert.match(js, />Sponsored</); assert.doesNotMatch(js, /click earns/);
  assert.match(js, /class="pill mute">\$\{esc\(r\.kind\)\}/); assert.match(js, /cfg\?\.show_tx_meta/);
  assert.doesNotMatch(t, /fictional|demo listing|Demo ad/i); assert.match(t, /paid placements are marked .Ad/);
  assert.doesNotMatch(t, /off-topic/i);

  const css = await (await realFetch(base + `/demo/assets/demo.css?v=${v.commit}`)).text();
  assert.match(css, /hr\.nomatch/); assert.match(css, /#86efac/); assert.match(css, /#15803d/); assert.match(css, /#e5e7eb/); assert.match(css, /#9ca3af/);
  assert.match(css, /bottom:\s*6px/); assert.match(css, /:focus-visible/); assert.match(css, /\.pill\.mute/); assert.doesNotMatch(css, /\.clicked|#4ade80/);
  assert.match(js, /isAd/); assert.doesNotMatch(js, /classList\.add\("clicked"\)/);
  assert.match(js, /<details class="ev"/); assert.match(js, /<summary class="t">/);
  assert.match(js, /reset \? i === 0 : wasOpen\.has\(key\)/); assert.match(js, /dataset\.newest/);
  assert.match(css, /text-overflow:\s*ellipsis/); assert.match(css, /\.ev \.t:focus-visible/);

});

test("demo categories are the general advertiser category list (not developer-only), and category words do not hide topic words like 'gaming'", async () => {
  const { CATEGORY_IDS } = await import("../src/categories"); const { DEMO_CATEGORIES } = await import("../src/demo-real-catalog"); const { topicWords } = await import("../src/demo");
  assert.deepEqual([...DEMO_CATEGORIES], CATEGORY_IDS);
  for (const c of ["travel", "food", "pets", "fashion", "automotive", "property", "careers", "local", "business", "family", "sports", "gaming", "software", "other"]) assert.ok(CATEGORY_IDS.includes(c as any), c);
  assert.equal(topicWords("gaming sports").size, 2); assert.equal(topicWords("travel food tech").size, 0, "the original generic category words stay generic");
});

test("composeSearchQuery keeps the user's words first so a long model synonym list cannot dilute them", async () => {
  const { composeSearchQuery } = await import("../src/demo");
  const q = composeSearchQuery("travel", "days out in the English countryside", "travel english countryside day trips scenic walks historic villages tourism");
  assert.equal(q.split(" ")[0], "travel");
  for (const w of ["days", "out", "english", "countryside"]) assert.ok(q.split(" ").includes(w), w);
  assert.ok(q.split(" ").length <= 8);
  assert.ok(q.indexOf("countryside") < q.indexOf("trips") || !q.includes("trips"));
});
