(() => {
  const $ = s => document.querySelector(s), esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const usdc = a => (Number(a || 0) / 1e6).toLocaleString("en-GB", { maximumFractionDigits: 6 }) + " USDC";
  // minimal, safe markdown for model replies: escape first, then **bold**, `code` and list bullets
  const md = t => esc(t).replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/^\s*[*-]\s+/gm, "• ").replace(/^\s*(\d+)\.\s+/gm, "$1. ");
  const short = h => h ? h.slice(0, 8) + "…" + h.slice(-6) : "";
  const vid = localStorage.botinyDemoVisitor || (localStorage.botinyDemoVisitor = crypto.randomUUID());
  let cfg = null, model = localStorage.botinyDemoModel || null, session = sessionStorage.botinyDemoSession || null, hist = [], busy = false, explorer = "https://sepolia.basescan.org";
  const api = async (p, o = {}) => { const r = await fetch(p, { ...o, headers: { "content-type": "application/json", ...(o.headers || {}) } }); const j = await r.json().catch(() => ({})); return { ok: r.ok, status: r.status, j }; };
  async function newSession() { const r = await api("/demo/api/session", { method: "POST", body: JSON.stringify({ visitor_id: vid }) }); if (!r.ok) { note(r.j.message || "Couldn't start a chat."); return null; } session = sessionStorage.botinyDemoSession = r.j.session_id; return session; }
  function add(cls, html) { const d = document.createElement("div"); d.className = "msg " + cls; d.innerHTML = html; $("#log").appendChild(d); $("#log").scrollTop = 1e9; return d; }
  const note = t => add("note", esc(t));
  function renderModels() {
    $("#models").innerHTML = cfg.models.map(m => `<button data-id="${m.id}" class="${m.id === model ? "on" : ""}" ${m.enabled ? "" : "disabled title='switched off by the operator'"}>${esc(m.label)}<small>${esc(m.note)}</small></button>`).join("");
    $("#models").querySelectorAll("button").forEach(b => b.onclick = () => { model = localStorage.botinyDemoModel = b.dataset.id; renderModels(); });
  }
  function toolHtml(b) {
    if (!b) return "";
    if (b.skipped) return `<div class="tool"><div class="h">No Botiny query: ${esc(b.skipped)}</div></div>`;
    if (b.limited) return `<div class="tool"><div class="h">Botiny search skipped · ${esc(b.limited)}. Answer shown without matches.</div></div>`;
    const tx = b.tx ? `<a href="${explorer}/tx/${b.tx}" target="_blank" rel="noopener">tx ${short(b.tx)} ↗</a>` : "";
    // Only the API's sponsored/promoted flag makes a card an ad — a demo-advertiser listing shown organically is not an ad.
    const isAd = r => r.sponsored === true || r.sponsored === "true";
    const cards = (b.results || []).map(r => `<a class="card${isAd(r) ? " ad" : ""}" href="${esc(r.url)}" target="_blank" rel="noopener">${isAd(r) ? '<span class="ad-label">Ad</span>' : ""}<b>${esc(r.name)}</b><p>${esc(r.description)}</p><div class="k"><span class="pill mute">${esc(r.kind)}</span>${r.click_incentive_atomic ? `<span class="pill g">Sponsored</span>` : ""}</div></a>`).join("");
    // Relevance gate left nothing to show: a thin red rule only (no copy).
    if (!cards) return `<div class="tool nomatch-wrap"><hr class="nomatch" aria-label="No matching results on Botiny"></div>`;
    const head = `<div class="h">Best matches on Botiny for “${esc(b.query)}”</div>`;
    // Payment line (paid amount + basescan tx) in light grey under the results: only when the deployment turns it on.
    const meta = cfg?.show_tx_meta && b.paid ? `<div class="paymeta">paid ${usdc(b.amount_atomic)}${tx ? " · " + tx : ""}</div>` : "";
    return `<div class="tool">${head}<div class="cards">${cards}</div>${meta}</div>`;
  }
  const STAGES = { thinking: "Thinking…", matching: "Finding the best matches on Botiny…" };
  // POST /demo/api/chat streams NDJSON: {type:"stage"} progress lines, then one {type:"result"} (or {type:"error"}).
  async function chatStream(body, onStage) {
    const r = await fetch("/demo/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!(r.headers.get("content-type") || "").includes("ndjson")) return { ok: false, status: r.status, j: await r.json().catch(() => ({})) };
    const rd = r.body.getReader(), dec = new TextDecoder(); let buf = "", last = null;
    for (;;) {
      const { done, value } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true });
      let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue; const o = JSON.parse(line); if (o.type === "stage") onStage(o.stage); else last = o; }
    }
    return last?.type === "result" ? { ok: true, status: 200, j: last } : { ok: false, status: 502, j: { message: last?.message } };
  }
  async function send(text) {
    if (busy || !text.trim()) return;
    if (!model) { note("Pick a model first."); return; }
    if (!session && !(await newSession())) return;
    busy = true; $("#send").disabled = true; $("#sugg").style.display = "none";
    const label = esc(cfg.models.find(m => m.id === model)?.label);
    add("u", esc(text)); const wait = add("a", `<span class="who">${label}</span><span class="typing"><i></i><i></i><i></i></span> <span class="status">${STAGES.thinking}</span>`);
    try {
      const r = await chatStream({ session_id: session, model, message: text, history: hist }, st => { const e = wait.querySelector(".status"); if (e) e.textContent = STAGES[st] || ""; });
      if (r.status === 400 && r.j.error === "no_session") { session = null; sessionStorage.removeItem("botinyDemoSession"); wait.remove(); note(r.j.message); return; }
      if (!r.ok) { wait.remove(); note(r.j.message || "Something went wrong. Please try again."); return; }
      wait.innerHTML = `<span class="who">${label}</span>${md(r.j.reply)}${toolHtml(r.j.botiny)}`;
      hist.push({ role: "user", text }, { role: "model", text: r.j.reply }); hist = hist.slice(-12);
      refresh();
    } catch { wait.remove(); note("Network error. Please try again."); }
    finally { busy = false; $("#send").disabled = false; $("#log").scrollTop = 1e9; }
  }
  async function refresh() {
    if (!session) return;
    const r = await api("/demo/api/console?session=" + encodeURIComponent(session)); if (!r.ok) return;
    const t = r.j.totals, c = r.j.calls;
    $("#k-paid").textContent = usdc(t.paid_atomic); $("#k-calls").textContent = `${t.settled} settled of ${t.calls} queries${t.skipped ? ` · ${t.skipped} skipped` : ""}`;
    $("#k-earned").textContent = usdc(t.earned_atomic); $("#k-offered").textContent = t.offered_atomic ? `up to ${usdc(t.offered_atomic)} on offer` : "incentives on clicks";
    $("#k-spend").textContent = usdc(t.advertiser_spend_atomic);
    $("#k-spons").textContent = c.reduce((a, x) => a + x.sponsored, 0); $("#k-clicks").textContent = c.reduce((a, x) => a + x.clicks, 0) + " clicks on tracked links";
    // Fold every call except the newest; a new call re-folds the rest. Manual toggles are kept across the 4s refresh.
    const list = c.slice().reverse(), keyOf = x => x.request_id || `skip:${x.at}:${x.skip_reason || ""}:${x.model || ""}`;
    const newest = list[0] ? keyOf(list[0]) : "", box = $("#events"), reset = !box.dataset.newest || box.dataset.newest !== newest;
    const wasOpen = new Set([...box.querySelectorAll("details.ev[open]")].map(el => el.dataset.key));
    box.innerHTML = list.length ? list.map((x, i) => {
      const key = keyOf(x), open = reset ? i === 0 : wasOpen.has(key);
      const q = x.skipped ? `no query: ${esc(x.skip_reason || "small talk")}` : esc(x.query);
      const pill = x.skipped ? `<span class="pill">skipped</span>` : `<span class="pill ${x.payment_status === "settled" ? "g" : x.payment_status ? "y" : "r"}">${esc(x.payment_status || "not paid")}</span>`;
      const amt = x.skipped ? "nothing paid" : usdc(x.price_atomic);
      const body = x.skipped ? `<div class="row"><span>${esc(x.model)}</span><span class="mono">nothing paid</span></div>` : `<div class="row"><span>Derived query</span><span class="mono">${x.intent_source === "model" ? "by the model" : "by keywords"}${x.category ? " · " + esc(x.category) : ""}</span></div>
      <div class="row"><span>Paid</span><span class="mono">${usdc(x.price_atomic)}</span></div>
      <div class="row"><span>Advertiser spend</span><span class="mono">${usdc(x.advertiser_spend_atomic)}</span></div>
      <div class="row"><span>Chat earned</span><span class="mono">${usdc(x.earned_atomic)}${x.clicks ? ` · ${x.clicks} click${x.clicks > 1 ? "s" : ""}` : ""}</span></div>
      <div class="row"><span>${esc(x.model)}</span><span>${x.tx_url ? `<a class="mono" href="${x.tx_url}" target="_blank" rel="noopener">${short(x.settle_tx)} ↗</a>` : '<span class="mono">no tx</span>'}</span></div>
      <div class="row"><span>Request</span><a class="mono" href="/v1/requests/${esc(x.request_id)}/replay" target="_blank" rel="noopener">replay ${esc(String(x.request_id).slice(4, 12))} ↗</a></div>`;
      return `<details class="ev"${open ? " open" : ""} data-key="${esc(key)}"><summary class="t"><q title="${q}">${q}</q>${pill}<span class="mono amt">${amt}</span></summary>${body}</details>`;
    }).join("") : '<div class="empty">No Botiny calls yet. Send a message.</div>';
    box.dataset.newest = newest;
  }
  function wallets() {
    const w = (label, a) => a ? `<div class="row"><span>${label}</span><a class="mono" href="${explorer}/address/${a}" target="_blank" rel="noopener">${short(a)} ↗</a></div>` : "";
    $("#wallets").innerHTML = w(`${esc(cfg.provider.name)}: pays queries, earns clicks`, cfg.provider.wallet) + `<div class="row"><span>Agent id</span><span class="mono">${esc(cfg.provider.agent_id)}</span></div>`;
  }
  async function init() {
    const r = await api("/demo/api/config"); cfg = r.j; explorer = cfg.explorer || explorer;
    const en = cfg.models.filter(m => m.enabled); if (!en.find(m => m.id === model)) model = en[0]?.id || null;
    renderModels(); wallets();
    if (cfg.paused) note("The demo is paused right now. Please check back soon.");
    $("#f").onsubmit = e => { e.preventDefault(); const v = $("#t").value; $("#t").value = ""; send(v); };
    $("#t").onkeydown = e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#f").requestSubmit(); } };
    $("#sugg").querySelectorAll("button").forEach(b => b.onclick = () => send(b.textContent));
    $("#new").onclick = async () => { hist = []; session = null; sessionStorage.removeItem("botinyDemoSession"); $("#log").querySelectorAll(".msg:not(:first-child)").forEach(n => n.remove()); $("#sugg").style.display = ""; await refresh(); $("#events").innerHTML = '<div class="empty">No Botiny calls yet. Send a message.</div>'; ["#k-paid", "#k-earned", "#k-spend"].forEach(s => $(s).textContent = "0 USDC"); };
    refresh(); setInterval(refresh, 4000);
  }
  init();
})();
