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

test("chat: session, plain reply, caps, pause and model switch-off", async () => {
  const s = await (await post("/demo/api/session", { visitor_id: "v1" })).json();
  assert.match(s.session_id, /^ds_/);
  const r = await post("/demo/api/chat", { session_id: s.session_id, model: "gemini-3.1-flash-lite", message: "hi" });
  assert.equal(r.status, 200); assert.equal((await r.json()).reply, "hello from the stub");
  assert.ok(geminiCalls[0].body.systemInstruction, "Gemini models get a system instruction");
  // Gemma: no system instruction field, instructions folded into the first user turn
  await post("/demo/api/chat", { session_id: s.session_id, model: "gemma-4-26b-a4b-it", message: "hi" });
  assert.equal(geminiCalls[1].body.systemInstruction, undefined); assert.match(geminiCalls[1].body.contents[0].parts[0].text, /\[Instructions\]/);
  // tool call without a configured payer: the Botiny call fails gracefully and the model still answers
  geminiReply = b => b.contents.some((c: any) => c.parts?.some((p: any) => p.functionResponse)) ? { candidates: [{ content: { role: "model", parts: [{ text: "answered without search" }] } }] }
    : { candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "botiny_recommend", args: { query: "browser mcp" } } }] } }] };
  const t = await (await post("/demo/api/chat", { session_id: s.session_id, model: "gemini-3.5-flash-lite", message: "which browser MCP?" })).json();
  assert.equal(t.reply, "answered without search"); assert.equal(t.botiny.paid, false);
  const con = await (await realFetch(base + "/demo/api/console?session=" + s.session_id)).json();
  assert.equal(con.calls.length, 1); assert.equal(con.totals.paid_atomic, 0);
  // admin: switch a model off, then pause
  const bad = await post("/demo/admin/api/settings", { session_message_cap: 0 }, { ...AUTH, "X-Botiny-Client": "t", "Sec-Fetch-Site": "same-origin" });
  assert.equal(bad.status, 400);
  assert.equal((await post("/demo/admin/api/settings", { models: { "gemma-4-26b-a4b-it": false }, session_message_cap: 3 }, { ...AUTH, "X-Botiny-Client": "t" })).status, 200);
  await new Promise(ok => setTimeout(ok, 5100));   // settings cache
  const off = await post("/demo/api/chat", { session_id: s.session_id, model: "gemma-4-26b-a4b-it", message: "hi" });
  assert.equal(off.status, 429); assert.equal((await off.json()).error, "demo_limit");
  const cap = await post("/demo/api/chat", { session_id: s.session_id, model: "gemini-3.1-flash-lite", message: "hi" });
  assert.equal(cap.status, 429); assert.match((await cap.json()).message, /3-message demo limit/);
  await post("/demo/admin/api/settings", { paused: true }, { ...AUTH, "X-Botiny-Client": "t" });
  await new Promise(ok => setTimeout(ok, 5100));
  const s2 = await (await post("/demo/api/session", { visitor_id: "v2" })).json();
  const p = await post("/demo/api/chat", { session_id: s2.session_id, model: "gemini-3.1-flash-lite", message: "hi" });
  assert.equal(p.status, 429); assert.match((await p.json()).message, /paused/);
  const st = await (await realFetch(base + "/demo/admin/api/stats", { headers: AUTH })).json();
  assert.equal(st.audience.all_time.visitors, 2); assert.equal(st.usage.botiny_calls, 1); assert.ok(st.usage.limit_hits >= 3);
  const raw = (await pool.query("SELECT ip_hash FROM demo_sessions LIMIT 1")).rows[0].ip_hash;
  assert.ok(!/127\.0\.0\.1/.test(raw) && raw.length === 32, "IPs are stored hashed");
});
