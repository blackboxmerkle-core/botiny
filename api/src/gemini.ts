// Free-tier Gemini calls shared by the /demo chat and the portal test agents. One call tries the requested model, then the
// fallback chain, so a busy (503), rate-limited (429) or retired (404) model does not break a chat turn. The key stays server-side.
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/models";
/** Free models that answered reliably on the preview key (checked 21 Dec 2026). 2.0 / 2.5 models are retired (404) for this key. */
export const FALLBACK_CHAIN = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.1-flash-lite"];
export const DEFAULT_FREE_MODEL = FALLBACK_CHAIN[0];
const RETRYABLE = new Set([404, 429, 500, 503]);

export const textOf = (c: any) => (c?.parts ?? []).filter((p: any) => p.text && !p.thought).map((p: any) => p.text).join("").trim();

async function once(model: string, body: any, key: string) {
  const r = await fetch(GEMINI + "/" + model + ":generateContent", { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(body), signal: AbortSignal.timeout(45_000) });
  const j: any = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, j };
}
/** generateContent with retries and fallback. Returns the response JSON and the model that answered.
 *  Throws {upstream: status} when every model in the chain failed. */
export async function geminiGenerate(model: string, contents: any[], system: string | null, maxTokens = 1024, opts: { fallback?: boolean } = {}) {
  const key = process.env.GEMINI_API_KEY; if (!key) throw Object.assign(new Error("GEMINI_API_KEY not set"), { upstream: 0 });
  const chain = [model, ...(opts.fallback === false ? [] : FALLBACK_CHAIN.filter(m => m !== model))];
  let last: any = null;
  for (const m of chain) {
    // models without system-instruction support get the instructions inlined in the first user turn by the caller; fallback models do support it
    const body: any = { contents, generationConfig: { temperature: 0.6, maxOutputTokens: maxTokens } };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    for (let attempt = 0; attempt < 2; attempt++) {
      let x: any;
      try { x = await once(m, body, key); } catch (e: any) { x = { ok: false, status: 504, j: { error: { message: String(e?.message ?? e) } } }; }
      if (x.ok) return { json: x.j, model: m, fell_back: m !== model };
      last = x;
      if (!RETRYABLE.has(x.status) && x.status !== 504) throw Object.assign(new Error("model " + x.status + ": " + String(x.j?.error?.message ?? "").slice(0, 160)), { upstream: x.status });
      if (x.status === 404) break;   // retired for this key: next model at once
      if (attempt === 0) await new Promise(ok => setTimeout(ok, process.env.GEMINI_RETRY_MS ? Number(process.env.GEMINI_RETRY_MS) : 1500));
    }
  }
  throw Object.assign(new Error("model " + (last?.status ?? 0) + ": " + String(last?.j?.error?.message ?? "").slice(0, 160)), { upstream: last?.status ?? 503 });
}
