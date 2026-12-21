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

// ---------------- test agent console ----------------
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
  m.innerHTML = header('Test agent console', 'Ask anything. The agent pays Botiny per query (test USDC), answers with a free Gemini model and presents the ads it got.', '<a class="btn ghost" href="' + home + '">Back to dashboard</a>') + loading();
  let ag, cfg;
  try { [ag, cfg] = await Promise.all([api('/v1/test-agents/' + encodeURIComponent(id)), api('/v1/workbench/config')]); ag = ag.agent; } catch (e) { m.querySelector('[aria-busy]')?.remove(); m.innerHTML += errorBox(e); return; }
  m.querySelector('[aria-busy]')?.remove();
  m.insertAdjacentHTML('beforeend', '<div class="grid g2" style="align-items:start"><div class="card" id="ta-chat"><div class="row sp"><h2 style="margin:0">' + esc(ag.name) + '</h2><span class="muted mono" style="font-size:11px">' + esc(ag.x_agent_id) + '</span></div>'
    + (ag.listing ? '<p class="sub">Testing promotion <b>' + esc(ag.listing.name) + '</b>. Ask something its customers would ask: the suggestions below are a good start.</p>' : '<p class="sub">Your free test agent. Its queries count as your agent\'s on your Publisher dashboard.</p>')
    + '<div class="row" style="gap:8px;margin-bottom:8px"><label class="muted" style="font-size:12px">Model</label><select id="ta-model" style="width:auto">' + cfg.models.map(x => '<option' + (x === cfg.default_model ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + '</select><span class="muted" style="font-size:12px">falls back automatically if busy</span></div>'
    + '<div id="ta-log" style="min-height:220px;max-height:520px;overflow:auto;border:1px solid var(--line,#e5e7eb);border-radius:10px;padding:10px;background:var(--bg2,#fafafa)"></div>'
    + '<div class="chips mt" id="ta-sugg">' + (ag.suggestions || []).map(s => '<span class="chip" role="button" tabindex="0">' + esc(s) + '</span>').join('') + '</div>'
    + '<form id="ta-form" class="row mt" style="gap:8px"><input id="ta-in" maxlength="600" placeholder="Ask the agent anything…" style="flex:1" autocomplete="off"><button class="btn" type="submit">Send</button></form></div>'
    + '<div class="card" id="ta-trace"><h2 style="margin-top:0">Trace</h2><p class="muted">Send a message to see the query, the payment, which ads were selected and why, and who pays what for views, clicks and sales.</p></div></div>');
  const log = m.querySelector('#ta-log'), form = m.querySelector('#ta-form'), input = m.querySelector('#ta-in'), traceEl = m.querySelector('#ta-trace');
  const turns = []; let hist = [], poll = null;
  const bubble = (who, html) => { log.insertAdjacentHTML('beforeend', '<div style="margin:8px 0;' + (who === 'you' ? 'text-align:right' : '') + '"><div style="display:inline-block;max-width:92%;text-align:left;padding:8px 12px;border-radius:12px;background:' + (who === 'you' ? 'var(--blue);color:#fff' : '#fff;border:1px solid var(--line,#e5e7eb)') + '">' + html + '</div></div>'); log.scrollTop = log.scrollHeight; };
  const live = async (t) => {
    const box = traceEl.querySelector('[data-live]'); if (!box || !t.trace.request_id) return;
    const s = await api('/v1/test-agents/' + encodeURIComponent(id) + '/requests/' + encodeURIComponent(t.trace.request_id)); const T = s.totals;
    box.innerHTML = '<div class="grid g4" style="gap:8px">' + [['Impressions', N(T.impressions) + ' (' + N(T.sponsored) + ' ad)'], ['Advertiser view charges', U(T.view_charges_atomic)], ['Clicks', N(T.clicks)], ['Your earnings', U(T.earned_atomic + T.sale_commission_atomic)]].map(([l, v]) => '<div><div class="muted" style="font-size:11px">' + l + '</div><b class="mono">' + v + '</b></div>').join('') + '</div>'
      + '<div class="muted" style="font-size:12px;margin-top:6px">Query fee ' + U(s.fee_atomic) + ' · payment ' + esc(s.payment_status) + ' · ' + N(T.simulated_sales) + ' simulated sale(s) worth ' + U(T.sale_commission_atomic) + ' · click rewards ' + U(T.earned_atomic) + '. Updates every 5 s.</div>';
  };
  const showTrace = (t) => {
    const x = t.trace, P = x.payment, S = x.selection, E = x.economics;
    const res = x.results.map(r => '<div style="border:1px solid var(--line,#e5e7eb);border-radius:10px;padding:10px;margin:8px 0;' + (r.shown ? '' : 'opacity:.65') + '" data-res="' + esc(r.listing_id) + '">'
      + '<div class="row sp"><div><b>#' + r.rank + ' ' + esc(r.name) + '</b> ' + (r.sponsored ? pill('Sponsored', 'blue') : pill('Organic', 'grey')) + ' ' + (r.shown ? pill('shown', 'green') : pill('filtered', 'yellow')) + '</div><span class="mono" style="font-size:12px">relevance ' + r.relevance_pct + '%</span></div>'
      + '<div style="font-size:13px;margin:6px 0"><b>Why:</b> ' + esc(r.why) + '</div>'
      + (r.sponsored ? '<div class="muted" style="font-size:12px">Advertiser ' + esc(r.advertiser || '') + ' · bid ' + N(r.bid_atomic) + ' · band ' + esc(r.relevance_band ?? '-') + '</div>' : '')
      + '<table style="font-size:12px;margin-top:6px"><tr><th></th><th>View</th><th>Click</th><th>Sale <span class="muted">(simulated)</span></th></tr>'
      + '<tr><td>Advertiser pays</td><td class="m">' + U(r.advertiser_pays.per_view_atomic) + (r.advertiser_pays.per_view_reward_atomic ? ' + ' + U(r.advertiser_pays.per_view_reward_atomic) + ' reward' : '') + '</td><td class="m">' + U(r.advertiser_pays.per_click_atomic) + '</td><td class="m">' + U(r.advertiser_pays.per_sale_atomic) + '</td></tr>'
      + '<tr><td>Your agent earns</td><td class="m">' + U(r.publisher_earns.per_view_atomic) + '</td><td class="m">' + U(r.publisher_earns.per_click_atomic) + '</td><td class="m">' + U(r.publisher_earns.per_sale_atomic) + '</td></tr></table>'
      + (r.shown && r.click_url ? '<div class="row mt" style="gap:8px"><a class="btn ghost sm" target="_blank" rel="noopener" href="' + esc(r.click_url) + '" data-click>Open ad link (real click)</a>' + (r.sponsored ? '<button class="btn sm" data-sale="' + esc(r.listing_id) + '">Simulate sale</button>' : '') + '</div>' : '') + '</div>').join('');
    traceEl.innerHTML = '<h2 style="margin-top:0">Trace</h2>'
      + '<table style="font-size:13px"><tr><td>Query sent to Botiny</td><td class="mono">' + esc(x.query) + '</td></tr><tr><td>Query class</td><td>' + esc(x.query_class_label) + '</td></tr>'
      + '<tr><td>Model</td><td class="mono">' + esc(t.model.used || '—') + (t.model.fell_back ? ' (fallback from ' + esc(t.model.requested) + ')' : '') + (t.model.error ? ' · ' + esc(t.model.error) : '') + '</td></tr>'
      + '<tr><td>Agent paid</td><td class="mono">' + (P.paid ? U(P.amount_atomic) + ' · ' + esc(P.network) + (P.tx_url ? ' · <a target="_blank" rel="noopener" href="' + esc(P.tx_url) + '">tx ' + esc(P.tx.slice(0, 10)) + '…</a>' : '') : 'nothing' + (x.skipped ? ' (' + esc(x.skipped) + ')' : x.limited ? ' (' + esc(x.limited) + ')' : x.error ? ' (' + esc(x.error) + ')' : '')) + '</td></tr>'
      + (x.request_id ? '<tr><td>Request</td><td class="mono" style="font-size:11px">' + esc(x.request_id) + '</td></tr>' : '') + '</table>'
      + (x.request_id ? '<h3 class="mt">Live counters</h3><div data-live class="note">' + loading('Loading…') + '</div>' : '')
      + '<h3 class="mt">Ads selected and why</h3><p class="muted" style="font-size:12px">' + N(S.candidates_returned) + ' candidates returned by the ranker (' + esc(S.ranker || '') + '), ' + N(S.shown) + ' shown, ' + N(S.filtered) + ' filtered; ' + N(S.funded_promotions_in_market) + ' funded promotions in the market. ' + esc(S.rule) + '</p>'
      + (res || '<p class="muted">No results for this message.</p>')
      + '<h3 class="mt">Who pays what</h3><table style="font-size:13px"><tr><td>Your agent paid for this query</td><td class="m">' + U(E.query_fee_atomic) + '</td></tr><tr><td>Advertisers charged for the views shown</td><td class="m">' + U(E.advertiser_view_charge_atomic) + '</td></tr>'
      + '<tr><td>You could earn: views · click on the ad · sale</td><td class="m">' + U(E.your_potential_earn_atomic.views) + ' · ' + U(E.your_potential_earn_atomic.click_on_ad) + ' · ' + U(E.your_potential_earn_atomic.sale_on_ad) + '</td></tr></table><p class="muted" style="font-size:12px">' + esc(E.share) + '</p>';
    traceEl.querySelectorAll('[data-click]').forEach(a => a.addEventListener('click', () => setTimeout(() => live(t).catch(() => { }), 2500)));
    traceEl.querySelectorAll('[data-sale]').forEach(b => b.onclick = async () => { b.disabled = true; try { const r = await api('/v1/test-agents/' + encodeURIComponent(id) + '/sale', { method: 'POST', body: { request_id: x.request_id, listing_id: b.dataset.sale } }); b.textContent = r.already_recorded ? 'Sale already recorded' : 'Sale recorded (simulated)'; await live(t); } catch (e) { b.disabled = false; b.insertAdjacentHTML('afterend', errorBox(e, false)); } });
    clearInterval(poll); if (x.request_id) { live(t).catch(() => { }); let n = 0; poll = setInterval(() => { if (++n > 36) return clearInterval(poll); if (!document.hidden) live(t).catch(() => { }); }, 5000); }
  };
  const send = async (text) => {
    if (!text.trim()) return; input.value = ''; form.querySelector('button').disabled = true;
    bubble('you', esc(text)); const wait = document.createElement('div'); wait.innerHTML = '<div class="muted" style="font-size:12px;margin:6px 0">Agent is querying Botiny (paying test USDC) and asking Gemini…</div>'; log.appendChild(wait);
    try {
      const t = await api('/v1/test-agents/' + encodeURIComponent(id) + '/chat', { method: 'POST', body: { message: text, history: hist, model: m.querySelector('#ta-model').value } });
      wait.remove(); turns.push(t); const k = turns.length - 1;
      bubble('agent', md(esc, t.reply) + '<div class="muted" style="font-size:11px;margin-top:6px">' + (t.trace.payment.paid ? 'paid ' + U(t.trace.payment.amount_atomic) + ' · ' : '') + esc(t.model.used || 'no model') + ' · <a href="#" data-turn="' + k + '" style="color:var(--blue)">view trace</a></div>');
      log.querySelector('[data-turn="' + k + '"]').onclick = ev => { ev.preventDefault(); showTrace(turns[k]); };
      hist.push({ role: 'user', text }, { role: 'model', text: t.reply }); hist = hist.slice(-8);
      showTrace(t);
    } catch (e) { wait.innerHTML = errorBox(e, false); }
    form.querySelector('button').disabled = false; input.focus();
  };
  form.onsubmit = ev => { ev.preventDefault(); send(input.value); };
  m.querySelectorAll('#ta-sugg .chip').forEach(c => c.onclick = () => send(c.textContent));
}
