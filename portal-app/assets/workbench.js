// Botiny portal workbench UI (testnet preview): publisher activity, trending query classes, promotion reach ("agents going for
// it"), the starter credit and the free-Gemini test agent console with its selection + compensation trace. Plain ES module.
const U = a => a == null ? '—' : (Number(a) / 1e6).toFixed(Number(a) !== 0 && Math.abs(Number(a)) < 10000 ? 6 : 4) + ' USDC';
const N = n => n == null ? '—' : Number(n).toLocaleString('en-GB');
const kpi = (l, v, d, k) => '<div class="card kpi k' + k + '"><div class="l">' + l + '</div><div class="v">' + v + '</div><div class="d">' + d + '</div></div>';
const pill = (t, c) => '<span class="st s-' + c + '">' + t + '</span>';
const STATUS = { working: 'green', idle: 'yellow', inactive: 'grey', 'not started': 'blue' };
const timers = new Set();
const every = (ms, f) => { const id = setInterval(() => { if (!document.hidden) f().catch(() => { }); }, ms); timers.add(id); return id; };
const md = (esc, t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|\n)\s*[*-] /g, '$1• ').replace(/\n/g, '<br>');

// ---------------- publisher ----------------
export async function mountPublisherActivity(el, ctx) {
  const { api, esc, when } = ctx;
  const draw = async () => {
    const d = await api('/v1/publisher/activity'); const T = d.totals;
    const rows = d.agents.map(a => '<tr><td><b>' + esc(a.name) + '</b>' + (a.is_test_agent ? ' ' + pill('test agent', 'blue') : '') + '<div class="muted mono" style="font-size:11px">' + esc(a.agent_id) + '</div></td>'
      + '<td>' + pill(a.status, STATUS[a.status] || 'grey') + '<div class="muted" style="font-size:11px">' + (a.last_seen ? 'last ' + esc(when(a.last_seen)) : 'no queries yet') + '</div></td>'
      + '<td>' + esc(a.origin) + (a.origins.length > 1 ? '<div class="muted" style="font-size:11px">+' + (a.origins.length - 1) + ' more</div>' : '') + '</td>'
      + '<td class="m">' + N(a.spend.queries_24h) + ' / ' + N(a.spend.queries_30d) + '</td>'
      + '<td class="m">' + U(a.spend.query_fees_atomic) + (a.spend.pending_atomic ? '<div class="muted" style="font-size:11px">+' + U(a.spend.pending_atomic) + ' pending</div>' : '') + '</td>'
      + '<td class="m">' + U(a.earn.total_atomic) + '<div class="muted" style="font-size:11px">' + N(a.earn.sponsored_impressions) + ' ad views · ' + N(a.earn.clicks) + ' clicks · ' + N(a.earn.simulated_sales) + ' sales (sim.)</div></td>'
      + '<td class="m" style="color:' + (a.net_atomic >= 0 ? 'var(--green,#16a34a)' : 'var(--red)') + '">' + U(a.net_atomic) + '</td>'
      + '<td>' + (a.test_agent_id ? '<a class="btn ghost sm" href="test-agent.html?agent=' + encodeURIComponent(a.test_agent_id) + '">Open console</a>' : '') + '</td></tr>').join('');
    el.innerHTML = '<div class="card" data-wb="publisher"><div class="row sp"><h2 style="margin:0">Your agents · working now, where they call from, spend &amp; earn</h2><button class="btn sm" id="wb-new">+ Create free-Gemini test agent</button></div>'
      + '<p class="sub">Every call your bots make with your publisher API key (send it as <span class="mono">X-Botiny-Key</span>, name each bot with <span class="mono">X-Agent-Id</span>) and every test-agent query shows up here. Refreshes every 20 s.</p>'
      + '<div class="grid g4 mb">' + kpi('Agents working', N(T.working) + ' / ' + N(T.agents), 'active in the last 15 min', 1) + kpi('Queries (30d)', N(T.queries_30d), 'paid per query (x402)', 2) + kpi('Spend', U(T.spend_atomic), 'settled query fees', 3) + kpi('Earn', U(T.earn_atomic), 'net ' + U(T.net_atomic), 4) + '</div>'
      + (rows ? '<div class="tw"><table><tr><th>Agent</th><th>Status</th><th>Calling from</th><th>Queries 24h / 30d</th><th>Spend</th><th>Earn</th><th>Net</th><th></th></tr>' + rows + '</table></div>'
        : '<div class="note">No agents yet. Generate your API key below and point your bot at Botiny, or create a free-Gemini test agent to see the whole flow (queries, ads, clicks, earnings) in a minute.</div>')
      + '<ul class="muted" style="font-size:12px;margin:10px 0 0;padding-left:18px">' + d.notes.map(n => '<li>' + esc(n) + '</li>').join('') + '</ul></div>';
    el.querySelector('#wb-new').onclick = async ev => {
      ev.target.disabled = true;
      try { const r = await api('/v1/test-agents', { method: 'POST', body: {} }); location.href = 'test-agent.html?agent=' + encodeURIComponent(r.agent.agent_id); }
      catch (e) { ev.target.disabled = false; el.insertAdjacentHTML('afterbegin', ctx.errorBox(e, false)); }
    };
  };
  el.innerHTML = ctx.loading('Loading your agents…');
  try { await draw(); every(20000, draw); } catch (e) { el.innerHTML = ctx.errorBox(e); }
}

// ---------------- advertiser ----------------
export async function mountTrending(el, ctx) {
  const { api, esc } = ctx;
  const draw = async () => {
    const d = await api('/v1/market/trending'); const max = Math.max(1, ...d.classes.map(c => c.queries_24h));
    el.innerHTML = '<div class="card" data-wb="trending"><div class="row sp"><h2 style="margin:0">Trending query classes</h2><span class="muted" style="font-size:12px">' + N(d.total_queries_24h) + ' agent queries in 24 h · live from the query log</span></div>'
      + '<p class="sub">Which kinds of questions agents are asking right now, mapped to the ad categories you can promote in.</p>'
      + (d.classes.length ? '<div class="tw"><table><tr><th>Query class / ad category</th><th>Queries 24h</th><th>Trend</th><th>Agents 24h · 1h</th><th>Live promotions</th><th>Avg bid</th><th>Avg click reward</th><th>Typical questions</th></tr>'
        + d.classes.slice(0, 12).map(c => '<tr><td><b>' + esc(c.label) + '</b><div style="height:5px;border-radius:3px;background:var(--blue);opacity:.75;margin-top:4px;width:' + Math.max(3, Math.round(c.queries_24h / max * 100)) + '%"></div></td>'
          + '<td class="m">' + N(c.queries_24h) + '</td><td>' + pill((c.trend_pct > 0 ? '▲ +' : c.trend_pct < 0 ? '▼ ' : '') + c.trend_pct + '%', c.trend_pct > 0 ? 'green' : c.trend_pct < 0 ? 'red' : 'grey') + '</td>'
          + '<td class="m">' + N(c.active_agents_24h) + ' · ' + N(c.active_agents_1h) + '</td><td class="m">' + N(c.live_promotions) + '</td><td class="m">' + N(c.avg_bid_atomic) + '</td><td class="m">' + N(c.avg_click_reward_atomic) + '</td>'
          + '<td class="muted" style="font-size:12px">' + c.sample_queries.map(esc).join('<br>') + '</td></tr>').join('') + '</table></div>' : '<p class="muted">No agent queries in the last 7 days yet.</p>')
      + '<p class="muted" style="font-size:12px;margin-top:8px">Bids and rewards in atomic test USDC (1 USDC = 1,000,000). Trend compares the last 24 h with the 24 h before.</p></div>';
  };
  el.innerHTML = ctx.loading('Loading trends…');
  try { await draw(); every(60000, draw); } catch (e) { el.innerHTML = ctx.errorBox(e); }
}

export async function mountReach(el, ctx) {
  const { api, esc, when } = ctx;
  const draw = async () => {
    const d = await api('/v1/advertisers/me/reach'); const sc = d.starter_credit;
    const starter = sc.enabled ? (sc.granted ? '<div class="note blue mb" data-starter="granted"><b>Testnet starter credit:</b> ' + U(sc.granted_atomic) + ' was added to your balance (no funds moved). Balance now ' + U(d.balance_atomic) + '.</div>'
      : '<div class="note mb" data-starter="available"><b>Free testnet starter credit.</b> Claim ' + U(sc.amount_atomic) + ' of test balance to run promotions right away, no wallet needed. <button class="btn sm" id="wb-claim">Claim starter credit</button></div>') : '';
    const cards = d.promotions.map(p => '<div class="card" data-promo="' + esc(p.listing_id) + '" style="margin:0"><div class="row sp"><div><b>' + esc(p.name) + '</b><div class="muted" style="font-size:12px">' + esc(p.category_label || 'no category') + ' · ' + (p.promoted ? pill('promoted · bid ' + p.bid_atomic, 'green') : pill('not promoted yet', 'yellow')) + '</div></div>'
      + '<div style="text-align:right"><div style="font-size:30px;font-weight:700;line-height:1" data-going>' + N(p.agents_going_for_it) + '</div><div class="muted" style="font-size:12px">agents going for it (24 h)</div></div></div>'
      + '<div class="muted" style="font-size:12px;margin:6px 0">' + N(p.agents_active_last_hour) + ' active in the last hour · ' + N(p.matching_queries_24h) + ' matching queries · ' + N(p.competing_promotions) + ' competing promotions in this category</div>'
      + '<div class="grid g4" style="gap:8px;margin:8px 0">' + [['Impressions 7d', N(p.last_7d.impressions) + ' (' + N(p.last_7d.sponsored_impressions) + ' ads)'], ['Clicks 7d', N(p.last_7d.clicks)], ['View spend 7d', U(p.last_7d.view_spend_atomic)], ['Agents shown it', N(p.last_7d.agents_shown) + (p.last_7d.via_test_agents ? ' · ' + N(p.last_7d.via_test_agents) + ' via test agent' : '')]].map(([l, v]) => '<div><div class="muted" style="font-size:11px">' + l + '</div><b class="mono" style="font-size:13px">' + v + '</b></div>').join('') + '</div>'
      + '<div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><span class="muted" style="font-size:12px">Per sale (simulated):</span><input class="mono" type="number" min="0" max="1000000" value="' + p.sale_commission_atomic + '" style="width:110px" data-commission><button class="btn ghost sm" data-save-commission>Save</button><span class="muted" style="font-size:12px">' + (p.simulated_sales ? N(p.simulated_sales) + ' simulated sales' : '') + '</span></div>'
      + '<div class="row mt" style="gap:8px;flex-wrap:wrap"><button class="btn sm" data-test-agent>Test with free-Gemini agent</button><a class="btn ghost sm" href="campaign-new.html?lid=' + encodeURIComponent(p.listing_id) + '">' + (p.promoted ? 'Edit promotion' : 'Create promotion') + '</a>'
      + (p.last_7d.last_shown ? '<span class="muted" style="font-size:12px;align-self:center">last shown ' + esc(when(p.last_7d.last_shown)) + '</span>' : '') + '</div><div data-out></div></div>').join('');
    el.innerHTML = starter + '<div class="card" data-wb="reach" style="padding-bottom:16px"><div class="row sp"><h2 style="margin:0">Your promotions · agents going for it</h2><a class="btn ghost sm" href="campaign-new.html">+ New promotion</a></div>'
      + '<p class="sub">Agents going for it = distinct agents whose questions in the last 24 h match the promotion\'s category or keywords. Refreshes every 20 s.</p>'
      + (cards ? '<div class="grid g2" style="gap:12px">' + cards + '</div>' : '<div class="note">No listings yet. <a href="advertiser-signup.html#listing" style="color:var(--blue)">Add a listing</a>, then create a promotion.</div>') + '</div>';
    el.querySelector('#wb-claim')?.addEventListener('click', async ev => { ev.target.disabled = true; try { await api('/v1/advertisers/me/starter-credit', { method: 'POST' }); location.reload(); } catch (e) { ev.target.disabled = false; el.insertAdjacentHTML('afterbegin', ctx.errorBox(e, false)); } });
    el.querySelectorAll('[data-promo]').forEach(card => {
      const lid = card.dataset.promo, out = card.querySelector('[data-out]');
      card.querySelector('[data-test-agent]').onclick = async ev => { ev.target.disabled = true; try { const r = await api('/v1/test-agents', { method: 'POST', body: { listing_id: lid } }); location.href = 'test-agent.html?agent=' + encodeURIComponent(r.agent.agent_id); } catch (e) { ev.target.disabled = false; out.innerHTML = ctx.errorBox(e, false); } };
      card.querySelector('[data-save-commission]').onclick = async () => { try { await api('/v1/advertisers/me/listings/' + encodeURIComponent(lid) + '/sale-commission', { method: 'PUT', body: { commission_atomic: Number(card.querySelector('[data-commission]').value) } }); out.innerHTML = '<div class="note blue mt">Saved. Sales are simulated on testnet.</div>'; } catch (e) { out.innerHTML = ctx.errorBox(e, false); } };
    });
  };
  el.innerHTML = ctx.loading('Loading your promotions…');
  try { await draw(); every(20000, async () => { if (!el.contains(document.activeElement)) await draw(); }); } catch (e) { el.innerHTML = ctx.errorBox(e); }
}

/** Create-promotion form: live "agents going for it" for the chosen listing's category + keywords. */
export function mountAudienceEstimate(host, ctx, campaigns, cats) {
  const { api, esc } = ctx;
  host.innerHTML = '<div class="card" data-wb="audience"><h2 style="margin-top:0">Agents going for it</h2><p class="sub">Live estimate from the query log while you set up the promotion.</p>'
    + '<div class="field"><label>Keywords (optional)</label><input id="aud-kw" placeholder="e.g. web scraping crawler markdown"></div><div id="aud-out" aria-live="polite"></div></div>';
  const kw = host.querySelector('#aud-kw'), out = host.querySelector('#aud-out'); let t = null, seq = 0;
  const current = () => { const lid = document.querySelector('input[name="lid"]:checked')?.value; return campaigns.find(c => c.listing_id === lid) || campaigns[0]; };
  const run = async () => {
    const c = current(); if (!c) return; const my = ++seq;
    const p = new URLSearchParams({ category: c.category || '', keywords: kw.value.trim() || c.name || '' });
    try { const a = await api('/v1/market/audience?' + p); if (my !== seq) return;
      out.innerHTML = '<div style="font-size:40px;font-weight:700;line-height:1.1" data-going>' + N(a.agents_going_for_it) + '</div><div class="muted">agents going for it in ' + esc(cats[a.category] || a.category || 'any category') + ' (24 h)</div>'
        + '<table class="mt"><tr><td>Active in the last hour</td><td class="m">' + N(a.agents_active_last_hour) + '</td></tr><tr><td>Matching queries 24h · 7d</td><td class="m">' + N(a.matching_queries_24h) + ' · ' + N(a.matching_queries_7d) + '</td></tr><tr><td>Agents in 7 days</td><td class="m">' + N(a.agents_7d) + '</td></tr><tr><td>Competing promotions</td><td class="m">' + N(a.competing_promotions) + (a.avg_competing_bid_atomic ? ' (avg bid ' + N(a.avg_competing_bid_atomic) + ')' : '') + '</td></tr></table>'
        + (a.sample_queries.length ? '<div class="muted mt" style="font-size:12px">Questions agents asked:<br>' + a.sample_queries.map(esc).join('<br>') + '</div>' : '');
    } catch (e) { out.innerHTML = ctx.errorBox(e, false); }
  };
  kw.oninput = () => { clearTimeout(t); t = setTimeout(run, 350); };
  document.querySelectorAll('input[name="lid"]').forEach(r => r.addEventListener('change', run));
  run();
}

// Relevance tiers for the test agent cards: high >= 35%, medium 25% (sponsored floor) to 34.9%, low < 25%.
const relTier = pct => { const p = Number(pct) || 0; return p >= 35 ? 'high' : p >= 25 ? 'med' : 'low'; };
const REL_NAME = { high: 'High', med: 'Medium', low: 'Low' };
const relBadge = pct => { const t = relTier(pct); return '<span class="ta-rel rel-' + t + '">' + pct + '% · ' + REL_NAME[t] + ' relevance</span>'; };
const REL_LEGEND = '<div class="ta-legend" data-legend><span>Relevance:</span><span><i style="background:#16a34a"></i>Green = high (≥ 35%)</span><span><i style="background:#f59e0b"></i>Orange = medium (25–34.9%)</span><span><i style="background:#f43f5e"></i>Red/pink = low (&lt; 25%, under the sponsored floor)</span></div>';

// ---------------- test agent console ----------------
// Full-width chat first. Retrieved ads/recommendations are rendered inside each agent turn; the trace is folded under the turn.
const TA_CSS = '<style id="ta-css">'
  + '.ta-wrap{display:flex;flex-direction:column;gap:14px;min-width:0;max-width:100%}.ta-wrap *{min-width:0}.ta-wrap .card{min-width:0;max-width:100%}'
  + '.ta-bar{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;padding:12px 16px}.ta-bar .k{border-right:1px solid var(--line,#e5e7eb);padding-right:10px}.ta-bar .k:last-child{border-right:0}'
  + '.ta-bar .l{font-size:11px;color:var(--mute,#6b7280)}.ta-bar .v{font:600 15px/1.3 "JetBrains Mono",ui-monospace,monospace;overflow-wrap:anywhere}'
  + '.ta-log{min-height:320px;overflow-x:hidden;border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:14px;background:var(--bg2,#fafafa)}'
  + '.ta-turn{display:flex;margin:10px 0}.ta-turn.you{justify-content:flex-end}.ta-turn.agent{justify-content:flex-start}'
  + '.ta-bubble{max-width:92%;padding:10px 14px;border-radius:14px;overflow-wrap:anywhere;word-break:break-word}.ta-turn.agent .ta-bubble{width:92%;background:#fff;border:1px solid var(--line,#e5e7eb)}.ta-turn.you .ta-bubble{background:var(--blue);color:#fff}'
  + '.ta-cards{display:grid;gap:8px;margin-top:10px}.ta-card{border:1px solid var(--line,#e5e7eb);border-radius:12px;padding:10px 12px;background:#fff;overflow-wrap:anywhere}'
  + '.ta-card.ad{border:2px solid #f0b429;border-left:6px solid #f0b429;background:#fffaf0}.ta-card.rel-high{border-color:#16a34a;border-width:2px;border-left:6px solid #16a34a;background:#f0fdf4}.ta-card.rel-med{border-color:#f59e0b;border-width:2px;border-left:6px solid #f59e0b;background:#fffbeb}.ta-card.rel-low{border-color:#f43f5e;border-width:2px;border-left:6px solid #f43f5e;background:#fff1f2}.ta-tr{border-left:5px solid var(--line,#e5e7eb)!important}.ta-tr.rel-high{border-left-color:#16a34a!important}.ta-tr.rel-med{border-left-color:#f59e0b!important}.ta-tr.rel-low{border-left-color:#f43f5e!important}.ta-rel{display:inline-block;font:600 11px/1.4 ui-monospace,monospace;border-radius:99px;padding:1px 8px;white-space:nowrap}.ta-rel.rel-high{color:#15803d;background:#dcfce7}.ta-rel.rel-med{color:#b45309;background:#fef3c7}.ta-rel.rel-low{color:#be123c;background:#ffe4e6}.ta-legend{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;font-size:11px;color:var(--mute,#6b7280)}.ta-legend i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:4px;vertical-align:-2px}.ta-card .d{font-size:13px;color:#374151;margin:4px 0}'
  + '.ta-pay{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}.ta-pay span{font-size:11px;border-radius:99px;padding:2px 8px;background:var(--soft,#f1f3f7)}'
  + '.ta-note{font-size:12px;color:var(--mute,#6b7280);border:1px dashed var(--line,#e5e7eb);border-radius:10px;padding:8px 10px;background:#fff}'
  + '.ta-trace{margin-top:10px;border-top:1px solid var(--line,#e5e7eb);padding-top:8px}.ta-trace>summary{cursor:pointer;font-size:12px;color:var(--blue);list-style:none;overflow-wrap:anywhere}.ta-trace>summary::-webkit-details-marker{display:none}'
  + '.ta-trace>summary::before{content:"▸ "} .ta-trace[open]>summary::before{content:"▾ "}.ta-trace[open]>summary .lbl-show{display:none}.ta-trace:not([open])>summary .lbl-hide{display:none}'
  + '.ta-trace .body{margin-top:8px;max-height:520px;overflow:auto;font-size:13px}.ta-trace table{width:100%;table-layout:fixed}.ta-trace td,.ta-trace th{overflow-wrap:anywhere;word-break:break-word}'
  + '.ta-meta{font-size:11px;color:var(--mute,#6b7280);margin-top:6px}'
  + '@media(max-width:900px){.ta-bar{grid-template-columns:repeat(3,minmax(0,1fr))}.ta-turn.agent .ta-bubble{width:100%;max-width:100%}}'
  + '</style>';

export async function renderTestAgentPage(m, ctx) {
  const { api, esc, header, loading, errorBox, role } = ctx;
  const id = new URLSearchParams(location.search).get('agent');
  const home = role === 'advertiser' ? 'advertiser.html' : 'overview.html';
  if (!id) {
    m.innerHTML = header('Test agent console', 'A chat console wired to a free Gemini model and real Botiny queries (testnet): see which ads are chosen and why, what the agent pays and what it earns.') + loading();
    try {
      const [list, reach] = await Promise.all([api('/v1/test-agents'), role === 'advertiser' ? api('/v1/advertisers/me/reach').catch(() => null) : null]);
      m.querySelector('[aria-busy]')?.remove();
      const opts = reach?.promotions?.length ? '<div class="field"><label>Promotion to test</label><select id="ta-lid">' + reach.promotions.map(p => '<option value="' + esc(p.listing_id) + '">' + esc(p.name) + '</option>').join('') + '</select></div>' : '';
      m.innerHTML += '<div class="grid g21"><div class="card"><h2>Your test agents</h2>' + (list.agents.length ? '<table><tr><th>Name</th><th>Messages</th><th>Last used</th><th></th></tr>' + list.agents.map(a => '<tr><td><b>' + esc(a.name) + '</b><div class="muted mono" style="font-size:11px">' + esc(a.x_agent_id) + '</div></td><td class="m">' + N(a.messages) + '</td><td class="muted">' + esc(ctx.when(a.last_used_at)) + '</td><td><a class="btn sm" href="test-agent.html?agent=' + encodeURIComponent(a.agent_id) + '">Open</a></td></tr>').join('') + '</table>' : '<p class="muted">None yet.</p>') + '</div>'
        + '<div class="card"><h2>Create one</h2><p class="sub">Free Gemini model · real x402 queries paid by the Botiny test wallet on Base Sepolia.</p>' + (role === 'advertiser' && !opts ? '<div class="note">Add a listing first, then test its promotion.</div>' : opts + '<button class="btn" id="ta-new">Create test agent</button>') + '<div id="ta-out" class="mt"></div></div></div>';
      m.querySelector('#ta-new')?.addEventListener('click', async ev => { ev.target.disabled = true; try { const lid = m.querySelector('#ta-lid')?.value; const r = await api('/v1/test-agents', { method: 'POST', body: lid ? { listing_id: lid } : {} }); location.href = 'test-agent.html?agent=' + encodeURIComponent(r.agent.agent_id); } catch (e) { ev.target.disabled = false; m.querySelector('#ta-out').innerHTML = errorBox(e, false); } });
    } catch (e) { m.querySelector('[aria-busy]')?.remove(); m.innerHTML += errorBox(e); }
    return;
  }
  m.innerHTML = header('Test agent console', 'Ask anything. The agent pays Botiny per query (test USDC), answers with a free Gemini model and presents the ads and recommendations it got right in the chat.', '<a class="btn ghost" href="' + home + '">Back to dashboard</a>') + loading();
  let ag, cfg;
  try { [ag, cfg] = await Promise.all([api('/v1/test-agents/' + encodeURIComponent(id)), api('/v1/workbench/config')]); ag = ag.agent; } catch (e) { m.querySelector('[aria-busy]')?.remove(); m.innerHTML += errorBox(e); return; }
  m.querySelector('[aria-busy]')?.remove();
  const isAdv = ag.role === 'advertiser' || role === 'advertiser';
  const bar = [['Queries', 'queries'], ['Agent paid (queries)', 'spend'], ['Impressions', 'imps'], ['Clicks', 'clicks'], ['Simulated sales', 'sales'], [isAdv ? 'Advertiser spend (views)' : 'Agent earned', 'money']];
  m.insertAdjacentHTML('beforeend', TA_CSS + '<div class="ta-wrap">'
    + '<div class="card ta-bar" id="ta-bar" aria-label="Live workflow counters">' + bar.map(([l, k]) => '<div class="k"><div class="l">' + l + '</div><div class="v" data-k="' + k + '">0</div></div>').join('') + '</div>'
    + '<div class="card" id="ta-chat"><div class="row sp"><h2 style="margin:0">' + esc(ag.name) + '</h2><span class="muted mono" style="font-size:11px">' + esc(ag.x_agent_id) + '</span></div>'
    + (ag.listing ? '<p class="sub">Testing promotion <b>' + esc(ag.listing.name) + '</b>. Ask something its customers would ask: the suggestions below are a good start. Ads and recommendations appear inside the chat; open the folded trace under a reply for the full reasoning.</p>' : '<p class="sub">Your free test agent. Its queries count as your agent\'s on your Publisher dashboard. Ads and recommendations appear inside the chat; open the folded trace under a reply for the full reasoning.</p>')
    + '<div class="row" style="gap:8px;margin-bottom:8px;flex-wrap:wrap"><label class="muted" style="font-size:12px">Model</label><select id="ta-model" style="width:auto">' + cfg.models.map(x => '<option' + (x === cfg.default_model ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + '</select><span class="muted" style="font-size:12px">falls back automatically if busy</span></div>'
    + '<div id="ta-log" class="ta-log"><div class="muted" style="font-size:13px">Ask a question to see the full workflow: the agent pays per query, Botiny returns ads and recommendations, and you can click an ad or simulate a sale.</div></div>'
    + '<div class="chips mt" id="ta-sugg">' + (ag.suggestions || []).map(s => '<span class="chip" role="button" tabindex="0">' + esc(s) + '</span>').join('') + '</div>'
    + '<form id="ta-form" class="row mt" style="gap:8px"><input id="ta-in" maxlength="600" placeholder="Ask the agent anything…" style="flex:1;min-width:0" autocomplete="off"><button class="btn" type="submit">Send</button></form></div></div>');
  const log = m.querySelector('#ta-log'), form = m.querySelector('#ta-form'), input = m.querySelector('#ta-in');
  const turns = [], status = new Map(); let hist = [], poll = null, ticks = 0;

  const renderBar = () => {
    let q = 0, spend = 0, imps = 0, sp = 0, clicks = 0, sales = 0, earned = 0, views = 0, saleC = 0;
    for (const t of turns) { if (!t.trace?.request_id) continue; q++; spend += Number(t.trace.payment?.amount_atomic || 0); const s = status.get(t.trace.request_id); if (!s) continue; const T = s.totals;
      imps += T.impressions; sp += T.sponsored; clicks += T.clicks; sales += T.simulated_sales; earned += T.earned_atomic + T.sale_commission_atomic; views += T.view_charges_atomic; saleC += T.sale_commission_atomic; }
    const set = (k, v) => { const el = m.querySelector('#ta-bar [data-k="' + k + '"]'); if (el) el.textContent = v; };
    set('queries', N(q)); set('spend', U(spend)); set('imps', N(imps) + ' (' + N(sp) + ' ads)'); set('clicks', N(clicks)); set('sales', N(sales) + (saleC ? ' · ' + U(saleC) : '')); set('money', U(isAdv ? views : earned));
  };
  const refresh = async () => {
    await Promise.all(turns.filter(t => t.trace?.request_id).map(async t => { try { status.set(t.trace.request_id, await api('/v1/test-agents/' + encodeURIComponent(id) + '/requests/' + encodeURIComponent(t.trace.request_id))); } catch { } }));
    renderBar();
    for (const el of log.querySelectorAll('[data-live]')) { const s = status.get(el.dataset.live); if (!s) continue; const T = s.totals;
      el.innerHTML = 'Live for this query: ' + N(T.impressions) + ' impressions (' + N(T.sponsored) + ' ad) · ' + N(T.clicks) + ' clicks · ' + N(T.simulated_sales) + ' simulated sales · advertiser view charges ' + U(T.view_charges_atomic) + ' · agent earned ' + U(T.earned_atomic + T.sale_commission_atomic) + ' · payment ' + esc(s.payment_status) + '. Updates every 5 s.'; }
  };
  const startPoll = () => { clearInterval(poll); ticks = 0; refresh().catch(() => { }); poll = setInterval(() => { if (++ticks > 60 || !document.body.contains(log)) return clearInterval(poll); if (!document.hidden) refresh().catch(() => { }); }, 5000); };

  const card = (r, t) => {
    const ap = r.advertiser_pays || {}, pe = r.publisher_earns || {};
    const pays = r.sponsored
      ? '<div class="ta-pay"><span>Advertiser pays per view: <b>' + U(ap.per_view_atomic) + '</b></span><span>Per click: <b>' + U(ap.per_click_atomic) + '</b> to the agent</span><span>Per sale (simulated): <b>' + U(ap.per_sale_atomic) + '</b> to the agent</span>' + (pe.per_view_atomic ? '<span>View reward to agent: <b>' + U(pe.per_view_atomic) + '</b></span>' : '') + '</div>'
      : '<div class="ta-pay"><span>Organic result: not paid for</span></div>';
    return '<div class="ta-card' + (r.sponsored ? ' ad' : '') + ' rel-' + relTier(r.relevance_pct) + '" data-card="' + esc(r.listing_id) + '">'
      + '<div class="row sp" style="gap:8px;flex-wrap:wrap"><div><b>' + esc(r.name) + '</b> ' + (r.sponsored ? pill('Sponsored · Ad', 'yellow') : pill('Organic', 'grey')) + (isAdv && ag.listing && ag.listing.listing_id === r.listing_id ? ' ' + pill('Your promotion', 'blue') : '') + '</div>' + relBadge(r.relevance_pct) + '</div>'
      + (r.description ? '<div class="d">' + esc(String(r.description).slice(0, 260)) + '</div>' : '')
      + pays
      + '<div class="row" style="gap:8px;flex-wrap:wrap">' + (r.click_url ? '<a class="btn ghost sm" target="_blank" rel="noopener noreferrer" href="' + esc(r.click_url) + '" data-click>Open ' + (r.sponsored ? 'ad' : 'link') + ' (tracked click) ↗</a>' : '')
      + (r.sponsored ? '<button class="btn sm" data-sale="' + esc(r.listing_id) + '" data-rid="' + esc(t.trace.request_id || '') + '">Simulate sale</button>' : '') + '</div></div>';
  };
  const cardsHtml = (t) => {
    const x = t.trace || {}, all = x.results || [];
    const shown = all.filter(r => r.shown).sort((a, b) => (b.sponsored ? 1 : 0) - (a.sponsored ? 1 : 0) || a.rank - b.rank);
    const ads = shown.filter(r => r.sponsored).length;
    let note = '';
    if (!x.request_id) note = '<div class="ta-note">Botiny was not queried for this message' + (x.skipped ? ' (' + esc(x.skipped) + ')' : x.limited ? ' (' + esc(x.limited) + ')' : x.error ? ' (' + esc(x.error) + ')' : '') + ', so no ads were retrieved.</div>';
    else if (!ads) {
      const best = all.filter(r => r.sponsored).sort((a, b) => b.score_ppm - a.score_ppm)[0];
      const sugg = isAdv && ag.listing ? (ag.suggestions || [])[0] : null;
      note = '<div class="ta-note">No sponsored ad was shown for this question' + (best ? ': the best sponsored candidate, ' + esc(best.name) + ', ' + esc(String(best.why || '').replace(/^Not shown: /, '').replace(/\.$/, '')) : ': no funded promotion was a candidate') + '.'
        + (sugg ? ' Try: <span class="chip" role="button" tabindex="0" data-sugg style="display:inline-block;padding:2px 8px;font-size:12px">' + esc(sugg) + '</span>' : '') + '</div>';
    }
    return '<div class="ta-cards" data-cards>' + (ads ? '<div class="muted" style="font-size:11px">Retrieved from Botiny · ' + ads + ' sponsored ad' + (ads > 1 ? 's' : '') + ' · ' + (shown.length - ads) + ' organic</div>' : '') + (shown.length ? REL_LEGEND : '') + shown.filter(r => r.sponsored).map(r => card(r, t)).join('') + note + shown.filter(r => !r.sponsored).map(r => card(r, t)).join('') + '</div>';
  };
  const traceSummary = (t) => {
    const x = t.trace || {}, shown = (x.results || []).filter(r => r.shown), ad = shown.find(r => r.sponsored);
    return 'Trace: ' + (ad ? '1 sponsored ad (' + esc(ad.name) + ')' : 'no sponsored ad') + ' · ' + shown.filter(r => !r.sponsored).length + ' organic · Paid ' + (x.payment?.paid ? U(x.payment.amount_atomic) : '0')
      + (ad ? ' · View ' + U(ad.advertiser_pays.per_view_atomic) + ' · Click ' + U(ad.advertiser_pays.per_click_atomic) + ' · Sale ' + U(ad.advertiser_pays.per_sale_atomic) : '')
      + ' — <span class="lbl-show">Show trace</span><span class="lbl-hide">Hide trace</span>';
  };
  const traceHtml = (t) => {
    const x = t.trace || {}, P = x.payment || {}, S = x.selection || {}, E = x.economics || {};
    const res = (x.results || []).map(r => '<div class="ta-tr rel-' + relTier(r.relevance_pct) + '" style="border:1px solid var(--line,#e5e7eb);border-radius:10px;padding:8px 10px;margin:6px 0;' + (r.shown ? '' : 'opacity:.7') + '">'
      + '<div class="row sp" style="gap:8px;flex-wrap:wrap"><div><b>#' + r.rank + ' ' + esc(r.name) + '</b> ' + (r.sponsored ? pill('Sponsored', 'yellow') : pill('Organic', 'grey')) + ' ' + (r.shown ? pill('shown in chat', 'green') : pill('not shown', 'grey')) + '</div>' + relBadge(r.relevance_pct) + '</div>'
      + '<div style="font-size:12px;margin:4px 0"><b>Why:</b> ' + esc(r.why) + '</div>'
      + (r.sponsored ? '<div class="muted" style="font-size:12px">Advertiser ' + esc(r.advertiser || '') + ' · bid ' + N(r.bid_atomic) + ' · band ' + esc(r.relevance_band ?? '-') + ' · advertiser pays view ' + U(r.advertiser_pays.per_view_atomic) + ', click ' + U(r.advertiser_pays.per_click_atomic) + ', sale ' + U(r.advertiser_pays.per_sale_atomic) + ' (simulated) · agent earns view ' + U(r.publisher_earns.per_view_atomic) + ', click ' + U(r.publisher_earns.per_click_atomic) + ', sale ' + U(r.publisher_earns.per_sale_atomic) + '</div>' : '') + '</div>').join('');
    return '<details class="ta-trace"><summary>' + traceSummary(t) + '</summary><div class="body">'
      + '<table style="font-size:12px"><tr><td>Query sent to Botiny</td><td class="mono">' + esc(x.query || '—') + '</td></tr><tr><td>Query class</td><td>' + esc(x.query_class_label || '—') + '</td></tr>'
      + '<tr><td>Model</td><td class="mono">' + esc(t.model?.used || '—') + (t.model?.fell_back ? ' (fallback from ' + esc(t.model.requested) + ')' : '') + (t.model?.error ? ' · ' + esc(t.model.error) : '') + '</td></tr>'
      + '<tr><td>Agent paid</td><td class="mono">' + (P.paid ? U(P.amount_atomic) + ' · ' + esc(P.network) + (P.tx ? ' · tx ' + (P.tx_url ? '<a target="_blank" rel="noopener" href="' + esc(P.tx_url) + '">' + esc(P.tx) + '</a>' : esc(P.tx)) : '') : 'nothing' + (x.skipped ? ' (' + esc(x.skipped) + ')' : x.limited ? ' (' + esc(x.limited) + ')' : x.error ? ' (' + esc(x.error) + ')' : '')) + '</td></tr>'
      + (x.request_id ? '<tr><td>Request</td><td class="mono" style="font-size:11px">' + esc(x.request_id) + '</td></tr>' : '') + '</table>'
      + (x.request_id ? '<div data-live="' + esc(x.request_id) + '" class="note" style="font-size:12px;margin-top:6px">Loading live counters…</div>' : '')
      + (S.candidates_returned != null ? '<h3 class="mt" style="font-size:13px">Ads selected and why</h3><p class="muted" style="font-size:12px">' + N(S.candidates_returned) + ' candidates returned by the ranker (' + esc(S.ranker || '') + '), ' + N(S.shown) + ' shown, ' + N(S.filtered) + ' not shown; ' + N(S.funded_promotions_in_market) + ' funded promotions in the market. ' + esc(S.rule) + '</p>' : '')
      + (res || '<p class="muted">No results for this message.</p>')
      + (E.query_fee_atomic != null ? '<h3 class="mt" style="font-size:13px">Who pays what</h3><table style="font-size:12px"><tr><td>Agent paid for this query</td><td class="m">' + U(E.query_fee_atomic) + '</td></tr><tr><td>Advertisers charged for the views shown</td><td class="m">' + U(E.advertiser_view_charge_atomic) + '</td></tr>'
        + '<tr><td>Agent could earn: views · click on the ad · sale</td><td class="m">' + U(E.your_potential_earn_atomic.views) + ' · ' + U(E.your_potential_earn_atomic.click_on_ad) + ' · ' + U(E.your_potential_earn_atomic.sale_on_ad) + '</td></tr></table><p class="muted" style="font-size:12px">' + esc(E.share) + '</p>' : '')
      + '</div></details>';
  };
  const bubble = (who, html) => { if (log.querySelector('.muted') && !turns.length && !log.querySelector('.ta-turn')) log.innerHTML = ''; log.insertAdjacentHTML('beforeend', '<div class="ta-turn ' + who + '"><div class="ta-bubble">' + html + '</div></div>'); log.scrollTop = log.scrollHeight; return log.lastElementChild; };
  const wire = (el, t) => {
    el.querySelectorAll('[data-click]').forEach(a => a.addEventListener('click', () => { ticks = 0; setTimeout(() => refresh().catch(() => { }), 2500); setTimeout(() => refresh().catch(() => { }), 6000); }));
    el.querySelectorAll('[data-sale]').forEach(b => b.onclick = async () => { b.disabled = true; try { const r = await api('/v1/test-agents/' + encodeURIComponent(id) + '/sale', { method: 'POST', body: { request_id: b.dataset.rid, listing_id: b.dataset.sale } }); b.textContent = r.already_recorded ? 'Sale already recorded' : 'Sale recorded (simulated, ' + U(r.commission_atomic) + ')'; await refresh(); } catch (e) { b.disabled = false; b.insertAdjacentHTML('afterend', errorBox(e, false)); } });
    el.querySelectorAll('[data-sugg]').forEach(c => c.onclick = () => send(c.textContent));
  };
  const send = async (text) => {
    if (!text.trim()) return; input.value = ''; form.querySelector('button').disabled = true;
    bubble('you', esc(text)); const wait = document.createElement('div'); wait.className = 'ta-turn agent'; wait.innerHTML = '<div class="muted" style="font-size:12px;margin:6px 0">Agent is querying Botiny (paying test USDC) and asking Gemini…</div>'; log.appendChild(wait);
    try {
      const t = await api('/v1/test-agents/' + encodeURIComponent(id) + '/chat', { method: 'POST', body: { message: text, history: hist, model: m.querySelector('#ta-model').value } });
      wait.remove(); turns.push(t);
      const el = bubble('agent', md(esc, t.reply) + cardsHtml(t) + traceHtml(t) + '<div class="ta-meta">' + (t.trace?.payment?.paid ? 'Agent paid ' + U(t.trace.payment.amount_atomic) + ' for this query · ' : '') + esc(t.model?.used || 'no model') + '</div>');
      wire(el, t);
      hist.push({ role: 'user', text }, { role: 'model', text: t.reply }); hist = hist.slice(-8);
      el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      renderBar(); startPoll();
    } catch (e) { wait.innerHTML = errorBox(e, false); }
    form.querySelector('button').disabled = false; input.focus();
  };
  form.onsubmit = ev => { ev.preventDefault(); send(input.value); };
  m.querySelectorAll('#ta-sugg .chip').forEach(c => c.onclick = () => send(c.textContent));
  renderBar();
}
