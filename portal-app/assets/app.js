// Botiny portal: live front end. Plain ES module, no build step.
const PAGE = document.currentScript?.dataset.page || document.querySelector('script[data-page]').dataset.page;
const qs = new URLSearchParams(location.search);
import { mountEmail, renderEmailLink, takeEmailLink, emailLinkInHash, redirectAfterEmail, emailTosCard, createEmailAdvertiser, PREPAY_NOTE } from './email.js';
import { mountApiKeyCard } from './apikey.js';
import { mountPublisherActivity, mountTrending, mountReach, mountAudienceEstimate, renderTestAgentPage } from './workbench.js';
import { listWallets, onWallets, rememberWallet, rememberedWallet, walletForAddress, renderWalletList, noWalletHtml, checkStoredWallet, connectAndCompare, rememberWalletFor } from './wallet.js';
const CFG = window.BOTINY_CONFIG;
for (const k of ['api', 'mode']) if (qs.has(k)) localStorage.setItem('botiny.' + k, qs.get(k));
const API = (localStorage.getItem('botiny.api') ?? CFG.apiBase).replace(/\/$/, '');
const MODE = localStorage.getItem('botiny.mode') || CFG.mode;

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usdc = (a, d = 4) => a == null ? '—' : (Number(a) / 1e6).toFixed(d) + ' USDC';
const num = n => n == null ? '—' : Number(n).toLocaleString('en-GB');
const pct = p => p == null ? '—' : Number(p).toFixed(1) + '%';
const ppmPts = p => (p >= 0 ? '+' : '') + (p / 10000).toFixed(Math.abs(p) < 100000 ? 1 : 0) + ' pts';
const boostTxt = b => '+' + (b / 1e6).toFixed(b && b < 10000 ? 4 : 2);
const short = h => h && h.length > 14 ? h.slice(0, 8) + '…' + h.slice(-4) : (h ?? '—');
const when = t => t ? new Date(t).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const ST = { on_track: 'green', active: 'green', indexed: 'green', vested: 'green', verified: 'green', 'not banned': 'green', behind: 'yellow', needs_review: 'yellow', vesting: 'yellow', paused: 'yellow', at_risk: 'red', no_budget: 'yellow', paused_no_balance: 'red', rejected: 'red', banned: 'red', failed: 'red', clawed_back: 'red', queued: 'blue', crawling: 'blue', pending: 'blue', submitted: 'grey', inactive: 'grey', expired: 'grey', duplicate: 'grey', none: 'grey', unclaimed: 'grey' };
const ST_LABEL = { paused_no_balance: 'paused · balance empty', no_budget: 'no budget (offer)' };
const dstate = s => `<span class="muted" style="font-size:11px">delivery</span> ${st(s)}`;
const pstat = p => p ? `<span class="muted" style="font-size:11px">pacing</span> ${st(p.status)}` : '<span class="muted" style="font-size:11px">pacing — no offer</span>';
const st = s => `<span class="st s-${ST[s] || 'grey'}">${esc(ST_LABEL[s] || String(s).replaceAll('_', ' '))}</span>`;
const kpi = (l, v, d, k) => `<div class="card kpi k${k}"><div class="l">${l}</div><div class="v">${v}</div><div class="d">${d}</div></div>`;
const agentLabel = b => b.agent_id ?? 'Unnamed agent';
const agentPath = b => b.path_id ?? b.agent_id ?? '_none';

// API errors are {error: <code>, message}
class ApiError extends Error { constructor(status, body) { super(body?.message || body?.error || `HTTP ${status}`); this.status = status; this.code = body?.message !== undefined ? body?.error : body?.code; this.body = body; } }
function token() { return sessionStorage.getItem('botiny.bts') || ''; }
async function api(path, { method = 'GET', body, headers = {}, raw = false } = {}) {
  const h = { Accept: 'application/json', 'ngrok-skip-browser-warning': '1', ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (method !== 'GET') h['X-Botiny-Client'] = CFG.clientHeader;       // CSRF header for cookie writes
  if (token()) h.Authorization = 'Bearer ' + token();                  // fallback if the cookie didn't stick (ngrok / dev proxy)
  const r = await fetch(API + path, { method, headers: h, credentials: 'include', body: body === undefined ? undefined : JSON.stringify(body) });
  if (raw) return r;
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json().catch(() => null) : await r.text();
  if (!r.ok) { const err = new ApiError(r.status, typeof data === 'object' && data ? data : { error: 'http_' + r.status, message: String(data).slice(0, 200) }); err.retryAfter = r.headers.get('Retry-After'); throw err; }
  return data;
}

// ---------- UI states ----------
const main = () => $('main.main');
const header = (t, p, right = '', crumb = '') => `<div class="top"><div>${crumb}<div class="row"><h1>${t}</h1><span class="net">testnet USDC</span><span class="net" style="background:#22b5731a;color:#14804f">live</span></div><p>${p}</p></div><div class="row">${right}</div></div>`;
const loading = (msg = 'Loading…') => `<div class="card" aria-busy="true"><div class="row"><span class="st s-blue">loading</span><span class="sub">${msg}</span></div><div class="bar mt"><i style="width:35%;animation:ld 1.2s infinite alternate"></i></div></div>`;
const empty = (title, body, cta = '') => `<div class="card" style="text-align:center;padding:40px"><img src="assets/mark.svg" width="56" alt=""><h2 class="mt">${title}</h2><p class="sub">${body}</p><div class="row mt" style="justify-content:center">${cta}</div></div>`;
// 400 {error:'validation', message, field} → inline error under the matching input
function clearFieldErrors(form) { form.querySelectorAll('.ferr').forEach(x => x.remove()); form.querySelectorAll('[aria-invalid]').forEach(x => x.removeAttribute('aria-invalid')); }
function fieldError(form, e, map = {}) {
  if (e.code !== 'validation' || !e.body?.field) return false;
  const name = map[e.body.field] ?? e.body.field;
  const el = form.querySelector(`[name="${CSS.escape(name)}"]`) || form.querySelector('#' + CSS.escape(name));
  if (!el) return false;
  el.setAttribute('aria-invalid', 'true'); el.style.borderColor = 'var(--red)';
  (el.closest('.field') || el.parentElement).insertAdjacentHTML('beforeend', `<div class="ferr hint" style="color:#d22b1c">${esc(e.message)} <span class="mono">(${esc(e.body.field)})</span></div>`);
  el.focus(); return true;
}
const ERR_COPY = {
  validation: 'Please check the highlighted input.',
  no_session: 'Your session is missing or expired (sessions last 1 hour). Sign in again.',
  csrf: 'The request was missing the X-Botiny-Client header (CSRF protection). This is a front-end bug: reload and retry.',
  role_required: 'Your session lacks the role this page needs.',
  advertiser_auth_required: 'This wallet has no advertiser account yet. Create one (no API key needed).',
  below_min_prepay: 'That is below the minimum prepay.', robots_disallowed: 'That site\'s robots.txt does not allow automated access.', url_unreachable: 'The URL did not answer.', duplicate: 'That URL is already in the catalogue.', listing_limit: 'Listing limit reached.', tos_stale: 'The Advertiser ToS changed; reload and accept the new version.',
  wallet_required: 'Sign in so earnings can be looked up for your wallet.',
  rate_limited: 'Too many requests. Wait a moment and retry.',
  insufficient_balance: 'Your shared advertiser balance is too low for this.',
  not_found: 'Not found (or not yours).'
};
function errorBox(e, retry = true) {
  const auth = e.status === 401 || ['no_session', 'wallet_required', 'advertiser_auth_required'].includes(e.code);
  const net = e instanceof TypeError;
  const retryAfter = e.retryAfter ? ` Retry after ${e.retryAfter}s.` : '';
  const msg = net ? `Network error reaching <span class="mono">${esc(API || location.origin)}</span>. The API may be down.` : `${esc(ERR_COPY[e.code] ? ERR_COPY[e.code] + ' ' : '')}<span class="muted">${esc(e.message)}</span>${e.code ? ` <span class="mono">(${esc(e.code)})</span>` : ''} · HTTP ${e.status}${retryAfter}`;
  const cta = e.code === 'advertiser_auth_required' ? '<a class="btn sm" href="advertiser-signup.html">Create advertiser account</a>' : auth ? '<a class="btn sm" href="signin.html">Sign in</a>' : '';
  return `<div class="note red mt"><b>${auth ? 'Sign-in required.' : e.code === 'rate_limited' ? 'Rate limited.' : e.code === 'csrf' ? 'Blocked by CSRF check.' : 'Something went wrong.'}</b> ${msg}<div class="row mt">${cta}${retry ? '<button class="btn ghost sm" onclick="location.reload()">Retry</button>' : ''}<button class="btn ghost sm" data-sample>Use sample data</button></div></div>`;
}
document.addEventListener('click', e => { if (e.target.closest('[data-sample]')) { localStorage.setItem('botiny.mode', 'sample'); location.reload(); } if (e.target.closest('[data-live]')) { localStorage.setItem('botiny.mode', 'live'); location.reload(); } });
const style = document.createElement('style'); style.textContent = '@keyframes ld{to{margin-left:65%}} .modebar{font-size:12px;border:1px dashed var(--line);border-radius:10px;padding:8px 10px;margin-top:10px} .modebar button{all:unset;cursor:pointer;color:var(--blue);font-weight:600}'; document.head.append(style);

function chart(series, cols, labels, h = 180) {
  const w = 760, n = series[0]?.length || 0; if (!n) return '<p class="muted">No data in range.</p>';
  const mx = Math.max(1, ...series.flat()) * 1.15, X = i => 40 + (w - 50) * i / Math.max(1, n - 1), Y = v => h - 20 - (h - 30) * v / mx;
  let o = ''; for (let y = 0; y < 5; y++) { const yy = Y(mx * y / 4); o += `<line x1="36" x2="${w}" y1="${yy}" y2="${yy}" stroke="#E4E7EC"/><text x="30" y="${yy + 4}" font-size="10" text-anchor="end" fill="#6B7280" font-family="JetBrains Mono">${Math.round(mx * y / 4)}</text>`; }
  series.forEach((s, k) => { const p = s.map((v, i) => `${X(i)},${Y(v)}`).join(' '); o += `<polyline points="${p}" fill="none" stroke="${cols[k]}" stroke-width="2.2"/>`; });
  labels.forEach((l, i) => { if (i % Math.max(1, Math.floor(n / 7)) === 0) o += `<text x="${X(i)}" y="${h - 4}" font-size="10" fill="#6B7280" font-family="JetBrains Mono">${esc(l)}</text>`; });
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" preserveAspectRatio="none" style="display:block;height:${h}px">${o}</svg>`;
}

// ---------- session chrome ----------
let SESSION = null;
async function loadSession() {
  try { SESSION = await api('/v1/auth/session'); } catch (e) { SESSION = null; if (e.status !== 401) throw e; }
  const who = $('.side .who');
  if (who) who.innerHTML = SESSION
    ? `<span class="muted">Signed in (${SESSION.kind === 'email' ? 'email' : 'SIWE'} · expires ${new Date(SESSION.expires_at).toLocaleTimeString('en-GB', { timeStyle: 'short' })})</span><b>${SESSION.kind === 'email' ? esc(SESSION.email || 'email account') : short(SESSION.address)}</b><span class="muted" data-signed-in-as>Signed in as <strong style="font-weight:600">${esc(SESSION.roles.map(r => ROLE_NAME[r] || roleLabel(r)).join(' · '))}</strong></span><span class="muted" data-who-wallet>Wallet: ${SESSION.wallet ? '<span class="mono">' + esc(short(SESSION.wallet)) + '</span>' : 'none yet'}</span>${SESSION.advertiser_id ? `<br><span class="muted">Advertiser <span class="mono">${esc(SESSION.advertiser_id)}</span></span>` : ''}<div style="margin-top:8px;display:flex;gap:12px"><a href="#" id="logout" style="padding:0;color:var(--red)">Sign out</a>${SESSION.roles.includes('advertiser') && !SESSION.advertiser_self_serve ? '<a href="#" id="unlink" style="padding:0;color:var(--sub)">Unlink advertiser</a>' : ''}</div><div class="modebar">Live API · <button data-sample>switch to sample data</button></div>`
    : `<span class="muted">Not signed in</span><div style="margin-top:8px"><a href="signin.html" style="padding:0;color:var(--blue)">Sign in</a></div><div class="modebar">Live API · <button data-sample>switch to sample data</button></div>`;
  $('#logout')?.addEventListener('click', async ev => { ev.preventDefault(); try { await api('/v1/auth/logout', { method: 'POST' }); } catch { } sessionStorage.removeItem('botiny.bts'); location.href = 'signin.html'; });
  $('#unlink')?.addEventListener('click', async ev => { ev.preventDefault(); await unlinkAdvertiser(); });
  if (SESSION) applyRoleNav();
  return SESSION;
}
async function unlinkAdvertiser() {
  if (!confirm(`Unlink this wallet from advertiser ${SESSION?.advertiser_id || ''}? Live sessions lose the advertiser role. You can relink later with the API key.`)) return;
  try { const r = await api('/v1/advertisers/me/link', { method: 'DELETE' }); alert(`Unlinked ${short(r.address)} from ${r.advertiser_id}.`); location.reload(); }
  catch (e) { alert((e.code === 'not_linked' ? 'No wallet is linked to this advertiser. ' : '') + e.message + (e.code ? ` (${e.code})` : '')); }
}
const isAdv = () => !!(SESSION?.roles?.includes('advertiser') && SESSION?.advertiser_id);
const roleLabel = (r) => r === 'agent_owner' || r === 'publisher' ? 'Publisher' : r === 'advertiser' ? 'Advertiser' : String(r).replaceAll('_', ' ');   // 'agent_owner' is the internal name of Publisher

// ---------- BE-17: one role per sign-in, one stored wallet per email account ----------
const ROLE_NAME = { agent_owner: 'Publisher', advertiser: 'Advertiser' };
const ROLE_PAGES = { agent_owner: ['overview', 'agents', 'agent-detail'], advertiser: ['advertiser', 'advertiser-signup', 'campaigns', 'campaign-new', 'campaign-detail', 'topup'] };
const sessRole = s => s?.role || (s?.roles?.length === 1 ? s.roles[0] : null);
const homeFor = s => sessRole(s) === 'advertiser' ? (s.advertiser_id ? 'advertiser.html' : 'advertiser-signup.html') : 'overview.html';
function nextFor(s) {   // ?next= (or the page remembered at sign-up) only when it belongs to the role chosen at sign-in
  const nx = redirectAfterEmail(s), page = String(nx).replace(/\.html$/, ''), r = sessRole(s);
  const other = Object.entries(ROLE_PAGES).filter(([k]) => k !== r).flatMap(([, v]) => v);
  return nx && /^[a-z-]+\.html$/.test(nx) && !other.includes(page) && !['overview', 'advertiser'].includes(page) ? nx : homeFor(s);
}
/** Sidebar: show only the chosen role's section, named "Publisher" for agent owners. */
function applyRoleNav() {
  const r = sessRole(SESSION); if (!r) return;
  const hide = Object.entries(ROLE_PAGES).filter(([k]) => k !== r).flatMap(([, v]) => v);
  document.querySelectorAll('.side a[href$=".html"], .mob-nav a[href$=".html"]').forEach(a => {
    const p = a.getAttribute('href').replace(/\.html$/, '');
    if (hide.includes(p) || (p === 'advertiser-signup' && SESSION.advertiser_id)) a.hidden = true;   // sign-up is pointless once the advertiser account exists
    if (a.classList.contains('brand')) a.setAttribute('href', homeFor(SESSION));
  });
  document.querySelectorAll('.side .lbl').forEach(l => {
    const t = l.textContent.trim();
    if (t === 'Agent owner') l.textContent = 'Publisher';
    if ((r === 'agent_owner' && t === 'Advertiser') || (r === 'advertiser' && /^(Agent owner|Publisher)$/.test(t))) l.hidden = true;
  });
  if (r === 'advertiser') document.querySelectorAll('.side a[href="overview.html"]').forEach(a => a.hidden = true);
  // Try-it links for both roles: the free-Gemini test agent console and the end-user demo
  if (!document.querySelector('.side a[href="test-agent.html"]')) {
    const help = [...document.querySelectorAll('.side .lbl')].find(l => l.textContent.trim() === 'Help');
    const html = '<div class="lbl">Try it</div><a href="test-agent.html"' + (PAGE === 'test-agent' ? ' class="on"' : '') + '><i></i>Test agent console</a><a href="../demo/" target="_blank" rel="noopener"><i></i>End-user demo chat</a>';
    if (help) help.insertAdjacentHTML('beforebegin', html); else document.querySelector('.side')?.insertAdjacentHTML('beforeend', html);
  }
}
/** A page that belongs to the other role: say so plainly (the API refuses it too). */
function roleGuard(m) {
  const r = sessRole(SESSION); if (!SESSION || !r) return true;
  const owner = Object.entries(ROLE_PAGES).find(([, v]) => v.includes(PAGE))?.[0];
  if (!owner || owner === r) return true;
  if (PAGE === 'overview') { location.replace(homeFor(SESSION)); return false; }
  m.innerHTML = header(ROLE_NAME[owner] + ' page', '') + empty('You signed in as ' + ROLE_NAME[r], 'This page is for ' + ROLE_NAME[owner].toLowerCase() + 's. Each sign-in opens one dashboard: sign out and sign in as ' + ROLE_NAME[owner] + ' to see it.', '<a class="btn" href="' + homeFor(SESSION) + '">Go to my dashboard</a><a class="btn ghost" href="#" data-logout>Sign out</a>');
  m.querySelector('[data-logout]').onclick = async ev => { ev.preventDefault(); try { await api('/v1/auth/logout', { method: 'POST' }); } catch { } sessionStorage.removeItem('botiny.bts'); location.href = 'signin.html'; };
  return false;
}
const roleChooser = (pre = null) => '<fieldset class="role-pick" id="role-pick" style="border:0;padding:0;margin:0 0 6px"><legend style="font-weight:600;margin-bottom:6px">I\'m signing in as <span class="muted" style="font-weight:400">(choose one)</span></legend><div class="grid g2 mb">'
  + [['advertiser', 'Advertiser', 'You promote a business to agents: listings, promotion bids, top-ups and results.'], ['publisher', 'Publisher', 'You run agents or apps that query Botiny and show its results: queries, spend, clicks and earnings.']]
    .map(([v, t, d]) => '<label class="role' + (pre === v ? ' on' : '') + '" style="cursor:pointer"><input type="radio" name="role" value="' + v + '"' + (pre === v ? ' checked' : '') + ' style="width:auto"> <b>' + t + '</b><p>' + d + '</p></label>').join('') + '</div></fieldset>';
const chosenRole = () => document.querySelector('input[name="role"]:checked')?.value || null;
function wireRoleChooser() {
  document.querySelectorAll('#role-pick input[name="role"]').forEach(i => i.onchange = () => { document.querySelectorAll('#role-pick .role').forEach(l => l.classList.toggle('on', l.contains(document.querySelector('input[name="role"]:checked')))); $('#role-pick')?.classList.remove('need'); document.querySelector('#role-err')?.remove(); });
}
function needRole() {
  const f = $('#role-pick'); if (!f) return;
  f.classList.add('need'); if (!$('#role-err')) f.insertAdjacentHTML('beforeend', '<div class="note red" id="role-err" role="alert">Choose <b>Advertiser</b> or <b>Publisher</b> first. Each sign-in opens one dashboard.</div>');
  f.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
const accountIdOf = s => String(s.address || '').replace(/^email:/, '');
const WALLET_ERR = { wallet_already_set: 'This account already has a different wallet. It was not changed.', wallet_linked_elsewhere: 'This wallet is already connected to another Botiny account.', advertiser_conflict: null, advertiser_linked_elsewhere: null, email_unverified: 'Confirm your email first.', link_resource_missing: 'The signed message was not for this account. Try again.', bad_signature: 'The signature does not match the wallet. Try again with the same wallet.', nonce_expired: 'The request expired. Try again.' };
/** Prove control of a wallet (free EIP-4361 signature) and store it against the signed-in email account. */
async function linkWallet(w, s) {
  const [addr] = (await w.provider.request({ method: 'eth_requestAccounts' })) || [];
  if (!addr) throw Object.assign(new Error('The wallet did not return an account. Unlock it and try again.'), { code: 'no_account' });
  const n = await api('/v1/auth/siwe/nonce'), now = new Date(), exp = new Date(+now + 10 * 60e3);
  const message = `${n.domain} wants you to sign in with your Ethereum account:\n${toChecksum(addr)}\n\nConnect this wallet to my Botiny account ${s.email || ''} (testnet). This will not trigger a blockchain transaction or cost any gas.\n\nURI: ${n.uri}\nVersion: ${n.version}\nChain ID: ${n.chain_id}\nNonce: ${n.nonce}\nIssued At: ${now.toISOString()}\nExpiration Time: ${exp.toISOString()}\nResources:\n- botiny:account:${accountIdOf(s)}`;
  const signature = await w.provider.request({ method: 'personal_sign', params: [utf8hex(message), addr] });
  const r = await api('/v1/account/wallet', { method: 'POST', body: { message, signature } });
  rememberWalletFor(r.wallet, w);
  return r;
}
const walletErrHtml = e => (e.code === 4001 || e.code === 'ACTION_REJECTED') ? '<div class="note">Signature request cancelled. Nothing was stored.</div>' : errorBox(Object.assign(e, { message: WALLET_ERR[e.code] || e.message || 'Could not connect the wallet.' }), false);
/** Connect-wallet card: used after sign-in when the account has no wallet, and from the dashboard banner. */
function renderConnect(el, s, { onDone, onSkip } = {}) {
  el.innerHTML = '<div class="card" id="connect-wallet"><h2 style="margin-top:0">Connect your wallet</h2><p class="sub">Your account <b>' + esc(s.email || '') + '</b> has no wallet yet. Connect the wallet ' + (sessRole(s) === 'advertiser' ? 'you pay with' : 'your agents pay with') + '. You sign a free message to prove it is yours (no transaction, no gas). It is stored against your email, and your dashboard reads its data from Botiny. Next time you sign in, we look for this same wallet.</p>'
    + '<p class="muted" style="font-size:13px">Used to sign in with a wallet before? Connect that same wallet: its agents, advertiser account and suggestions come with it.</p>'
    + '<div id="cw-list" class="mb"></div><div id="cw-out" class="mt"></div>' + (onSkip ? '<button type="button" class="btn ghost mt" id="cw-skip">Skip for now, open my dashboard</button>' : '') + '</div>';
  if (onSkip) $('#cw-skip', el).onclick = onSkip;
  let busy = false;
  renderWalletList($('#cw-list', el), async w => {
    if (busy) return; busy = true; const out = $('#cw-out', el);
    try {
      out.innerHTML = loading('Waiting for ' + esc(w.name) + '…'); const r = await linkWallet(w, s);
      const adopted = r.adopted ? ' Data from your earlier wallet sign-in came with it' + (r.adopted.advertiser_id ? ' (advertiser ' + esc(r.adopted.advertiser_id) + ')' : '') + '.' : '';
      out.innerHTML = '<div class="note blue" role="status"><b>Wallet connected:</b> <span class="mono">' + esc(short(r.wallet)) + '</span> is now stored on your account.' + adopted + '</div>';
      setTimeout(() => onDone?.(r), 900);
    } catch (e) {
      busy = false;
      out.innerHTML = e.code === 'advertiser_conflict' || e.code === 'advertiser_linked_elsewhere' ? '<div class="note red" role="alert">' + esc(e.message) + '. Nothing was stored.</div>' : walletErrHtml(e);
    }
  });
}
const walletStateHtml = (s, c) => {
  const mine = '<span class="mono">' + esc(short(s.wallet)) + '</span>';
  if (c.state === 'match') return '<div class="note blue mb" data-wallet-state="match" role="status"><b>Wallet ' + mine + '</b> is connected in this browser. Your dashboard shows data for this wallet.</div>';
  if (c.state === 'mismatch') return '<div class="note red mb" data-wallet-state="mismatch" role="alert"><b>Different wallet connected.</b> Your browser wallet is offering <span class="mono">' + esc(short(c.address)) + '</span>, but this account\'s wallet is ' + mine + '. The dashboard shows data for ' + mine + ' and the stored wallet has not been changed. To use it here, switch to ' + mine + ' in ' + esc(c.wallet?.name || 'your wallet app') + '.</div>';
  return '<div class="note mb" data-wallet-state="' + esc(c.state) + '" role="status"><b>Wallet not connected in this browser.</b> ' + (c.state === 'no_wallet' ? 'No wallet extension was found here. ' : '') + 'Your dashboard still shows data for your account\'s wallet ' + mine + ', read from Botiny.' + (c.state !== 'no_wallet' ? ' <button type="button" class="btn ghost sm" data-reconnect>Connect ' + mine + '</button>' : '') + '</div>';
};
/** Dashboard banner: the stored wallet decides what data is shown; the browser wallet is only checked, never adopted. */
async function walletBanner(m) {
  if (!SESSION || SESSION.kind !== 'email') return;
  const slot = document.createElement('div'); slot.id = 'wallet-banner';
  const top = m.querySelector('.top'); top ? top.after(slot) : m.prepend(slot);
  if (!SESSION.wallet) {
    slot.innerHTML = '<div class="note mb" data-wallet-state="none" role="status"><b>No wallet on this account yet.</b> Connect the wallet ' + (sessRole(SESSION) === 'advertiser' ? 'you pay with' : 'your agents pay with') + ' so your dashboard can show its data. <button type="button" class="btn sm" data-connect>Connect wallet</button></div>';
    slot.querySelector('[data-connect]').onclick = () => renderConnect(slot, SESSION, { onDone: () => location.reload() });
    return;
  }
  const show = c => { slot.innerHTML = walletStateHtml(SESSION, c); const b = slot.querySelector('[data-reconnect]'); if (b) b.onclick = async () => show(await checkStoredWallet(SESSION.wallet, { prompt: true })); };
  show(await checkStoredWallet(SESSION.wallet, { prompt: false }));
}
/** After a successful email sign-in: connect (first time) or look for (later) the stored wallet, then open the chosen dashboard. */
async function afterSignIn(s) {
  const l = $('#signin-copy') || $('.auth .l > div:last-of-type'), r = $('#signin-preview') || $('.auth .r > div:last-of-type');
  const go = () => location.replace(nextFor(s));
  if (r) r.innerHTML = '';
  if (!s.wallet) return renderConnect(l, s, { onDone: x => { if (sessRole(s) === 'advertiser' && x.advertiser_id) s.advertiser_id = x.advertiser_id; go(); }, onSkip: go });
  l.innerHTML = loading('Signed in as ' + esc(ROLE_NAME[sessRole(s)] || '') + '. Looking for your wallet ' + esc(short(s.wallet)) + '…');
  const handle = c => {
    if (c.state !== 'mismatch' && c.state !== 'choose') return go();   // match, no extension, not connected, cancelled: the dashboard says which
    l.innerHTML = (c.state === 'mismatch' ? walletStateHtml(s, c) : '<div class="note mb" role="status">Choose the wallet app that holds <span class="mono">' + esc(short(s.wallet)) + '</span>.</div><div id="cw-list" class="mb"></div>')
      + '<button type="button" class="btn" id="go-dash">Continue to my dashboard</button>';
    $('#go-dash').onclick = go;
    if (c.state === 'choose') renderWalletList($('#cw-list'), async w => handle(await connectAndCompare(w, String(s.wallet).toLowerCase())));
  };
  handle(await checkStoredWallet(s.wallet, { prompt: true }));
}
function needSession(m) { if (!SESSION) { m.innerHTML += empty('Sign in to see this page', 'Portal data is scoped to your signed-in account (and any wallets you have linked).', '<a class="btn" href="signin.html">Sign in</a>'); return false; } return true; }
function needAdv(m) { if (!isAdv()) { m.innerHTML += empty('Advertiser account needed', 'Create your advertiser account in one step: accept the terms (a tick box), add a listing and prepay. No API key needed.', '<a class="btn" href="advertiser-signup.html">Create advertiser account</a>'); return false; } return true; }

// ---------- pages ----------
const PAGES = {};

const SIWE_ERR = { domain_mismatch: 'The message domain doesn\'t match the API host.', uri_mismatch: 'URI mismatch.', bad_signature: 'Signature rejected or wrong signer. Smart-contract wallets are checked on-chain on Base Sepolia (ERC-1271 / ERC-6492); if yours is not deployed there or does not support it, use another wallet.', nonce_expired: 'Nonce expired or already used. Try again.', message_expired: 'Message expired. Try again.', chain_not_allowed: 'Only testnet chain ids are allowed.' };
const siweErrorHtml = e => (e.code === 4001 || e.code === 'ACTION_REJECTED') ? '<div class="note">Signature request cancelled.</div>' : errorBox(Object.assign(e, { message: SIWE_ERR[e.code] || e.message || 'Sign-in failed.' }), false);
const EMAIL_SLOT = '<div id="email-slot" data-email-slot class="muted mt" style="font-size:13px">Checking email sign-in…</div>';
const emailCtx = (done) => ({ api, esc, loading, errorBox, done });   // the email flow replaces this element's content (and adds data-email-signin)

PAGES.signin = async () => {
  const l = $('#signin-copy') || $('.auth .l > div:last-of-type');
  const r = $('#signin-preview') || $('.auth .r > div:last-of-type');
  l.innerHTML = `<span class="net">testnet · base-sepolia</span><h1 style="font-size:34px;margin:14px 0 8px">Sign in to Botiny</h1><p class="sub mb">Sign in with your email. Then connect your wallet once: it is stored against your email, and next time we look for it for you.</p>
  ${roleChooser()}
  ${EMAIL_SLOT}
  <p class="muted mt" style="font-size:12px">By signing in you agree to the portal terms. <a href="../docs/" style="color:var(--blue)">Read the docs</a>. Or <a href="../demo/" style="color:var(--blue)">try the demo</a>: a chat app whose agent pays Botiny live on testnet.</p>`;
  r.innerHTML = `<div class="card"><h2 style="margin-top:0">How sign-in works</h2><ol class="sub" style="padding-left:18px;line-height:1.7;margin:0">
    <li><b>Choose Advertiser or Publisher.</b> Each sign-in opens that one dashboard. One email can use both: sign in again as the other.</li>
    <li><b>Sign in with email and password.</b> New here? Create an account and confirm the link we email you.</li>
    <li><b>Connect your wallet once.</b> You sign a free message (no transaction, no gas) to prove it is yours. It is stored against your email.</li>
    <li><b>Next time</b> we look for that same wallet. Your dashboard always shows the stored wallet's data, even in a browser without a wallet.</li></ol>
    <p class="muted mt" style="font-size:13px"><b>Used to sign in with a wallet?</b> Wallet sign-in has been replaced. Create an email account, then connect the same wallet: your agents, advertiser account and suggestions come with it.</p></div>`;
  wireRoleChooser();
  mountEmail($('#email-slot'), { ...emailCtx(s => afterSignIn(s)), getRole: chosenRole, needRole });
};

PAGES.overview = async m => {
  m.innerHTML = header('Overview', 'Last 30 days across your agents and campaigns.', '<a class="btn ghost" href="suggest.html">Suggest data</a>') + loading();
  if (!needSession(m)) return m.querySelector('[aria-busy]')?.remove();
  const [agents, earn, camps, sugg] = await Promise.allSettled([api('/v1/agents/me'), api('/v1/agents/me/earnings'), isAdv() ? api('/v1/advertisers/me/campaigns') : Promise.resolve(null), api('/v1/suggestions?state=needs_review&limit=5')]);
  m.querySelector('[aria-busy]').remove();
  const B = agents.value, C = camps.value, T = B?.totals || {};
  const vest = sumEarn(earn.value);
  m.innerHTML += `<div class="grid g3">${kpi('Queries (30d)', num(T.queries_30d), `${B?.agents?.length ?? 0} agents · paid per query`, 1)}${kpi('Agent spend (30d)', usdc(T.spend_30d_atomic), 'paid queries', 2)}${kpi('Incentive earnings', vest ? usdc(vest.held + vest.review + vest.vested + vest.paid) : usdc(T.incentives_earned_atomic), vest ? `review ${usdc(vest.review)} · held ${usdc(vest.held)} · vested ${usdc(vest.vested)}` : 'per wallet', 3)}</div>`;
  for (const [n, r] of [['agents', agents], ['earnings', earn], ['campaigns', camps], ['suggestions', sugg]]) if (r.status === 'rejected') m.innerHTML += `<div class="mt">${errorBox(Object.assign(r.reason, { message: n + ': ' + r.reason.message }))}</div>`;
  const d = B?.daily || [];
  m.innerHTML += `<div class="grid g21 mt"><div class="card"><div class="row sp"><h2>Queries per day</h2><div class="legend"><span><i style="background:var(--blue)"></i>paid queries</span></div></div>${d.length ? chart([d.map(x => x.queries ?? 0)], ['#2F6BFF'], d.map(x => String(x.day).slice(5, 10))) : '<p class="muted">No queries yet. Point your agent at the Botiny search endpoint and pay with this wallet.</p>'}</div>
  <div class="card"><h2>Needs attention</h2>${attention(B, C, sugg.value)}</div></div>`;
  m.innerHTML += `<div class="grid g1 mt"><div class="card"><div class="row sp"><h2>My agents</h2><a class="btn ghost sm" href="agents.html">All agents</a></div>${B?.agents?.length ? `<table><tr><th>Agent</th><th>Queries</th><th>Spend</th><th>Status</th></tr>${B.agents.slice(0, 5).map(b => `<tr><td class="m"><a href="agent-detail.html?agent=${encodeURIComponent(agentPath(b))}">${esc(agentLabel(b))}</a></td><td>${num(b.queries_30d)}</td><td>${usdc(b.spend_30d_atomic, 3)}</td><td>${st(b.ban.status)}</td></tr>`).join('')}</table>` : '<p class="muted">No agents seen for this wallet yet.</p>'}</div>
</div>`;
  m.insertAdjacentHTML('beforeend', '<div class="card mt" id="apikey-card"></div>'); await mountApiKeyCard($('#apikey-card'), { api, esc, when });   // BE-18
};
// Earnings item (exact): {agent_wallet, held, review, vested, clawed_back, paid}; review = click-server review ('pending'), held = 14-day holdback ('vesting').
function sumEarn(e) { const ws = e?.wallets || (e?.agent_wallet ? [e] : null); if (!ws) return null; const t = { held: 0, review: 0, vested: 0, clawed_back: 0, paid: 0, wallets: ws }; for (const w of ws) for (const k of ['held', 'review', 'vested', 'clawed_back', 'paid']) t[k] += Number(w[k] || 0); return t; }
function attention(B, C, S) {
  const rows = [];
  for (const c of C?.campaigns || []) {
    const link = `<a href="campaign-detail.html?lid=${encodeURIComponent(c.listing_id)}"><b>${esc(c.name)}</b></a>`;
    if (c.state === 'paused_no_balance') rows.push([dstate(c.state), `${link}<div class="muted">Advertiser balance is empty · <a style="color:var(--blue)" href="topup.html">top up</a></div>`]);
    if (c.pacing?.status === 'at_risk') rows.push([pstat(c.pacing), `${link}<div class="muted">lag ${ppmPts(c.pacing.lag_ppm)} · boost ${boostTxt(c.pacing.boost_ppm)}</div>`]);
    if (c.pacing?.status === 'no_budget') rows.push([pstat(c.pacing), `${link}<div class="muted">Offer has no budget set</div>`]);
  }
  for (const s of S?.suggestions || []) rows.push([st('needs_review'), `<b>${esc(s.name)}</b><div class="muted">${esc(s.detail?.needed || 'admin review')}</div>`]);
  for (const b of B?.agents || []) if (b.ban.status === 'banned') rows.push([st('banned'), `<a href="agents.html"><b>${esc(agentLabel(b))}</b></a><div class="muted">${esc(b.ban.reason || b.ban.kind)}</div>`]);
  return rows.length ? `<table>${rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('')}</table>` : '<p class="muted">Nothing needs attention.</p>';
}

const SUGG_COPY = {
  submitted: d => `Waiting for admin review. Nothing is crawled until an admin accepts it.${d?.note ? ' ' + esc(d.note) : ''}`,
  queued: d => `Accepted by an admin; in the crawl queue${d?.position != null ? ` (position ${d.position})` : ''}.`,
  crawling: d => `Crawling: ${esc(d?.progress || '…')}${d?.pct != null ? ` (${d.pct}%)` : ''}`,
  needs_review: d => `Crawled, but needs review: ${esc(d?.needed || 'admin review')}`,
  indexed: (d, s) => `Indexed${s.listing_id ? ` as <span class="mono">${esc(s.listing_id)}</span>` : ''}.`,
  rejected: (d, s) => `Rejected: ${esc(s.reason || 'no reason given')}`,
  duplicate: (d, s) => `Duplicate of <span class="mono">${esc(s.duplicate_of)}</span>.`
};
PAGES.suggest = async m => {
  const form = m.querySelector('form'); const list = form.nextElementSibling;
  m.querySelector('.top').outerHTML = header('Suggest data', 'Point Botiny at something agents should find. Suggestions are reviewed by an admin before anything is crawled. Inclusion is never paid.');
  form.innerHTML = `<h2>New suggestion</h2><div class="field"><label>URL</label><input name="url" required placeholder="https://… website, repo or endpoint"><div class="hint">Public http(s) host only. No IPs, credentials or internal TLDs.</div></div>
  <div class="field"><label>Type</label><select name="type"><option value="x402_api">x402 API</option><option value="mcp_server">MCP server</option><option value="agent">agent</option><option value="repo">repo</option><option value="other">other</option></select></div>
  <div class="field"><label>Name</label><input name="name" maxlength="80" required></div><div class="field"><label>Description</label><textarea name="description" maxlength="500"></textarea></div>
  <div class="field"><label>Contact <span class="muted">(email or @handle)</span></label><input name="contact"></div>
  <div class="field"><label><input type="checkbox" name="claim" style="width:auto" ${SESSION?.wallet ? 'checked' : 'disabled'}> Claim ownership with my account's wallet</label><div class="hint">${SESSION ? (SESSION.wallet ? short(SESSION.wallet) : 'Connect a wallet to your account to claim ownership.') : 'Sign in to claim ownership.'} You'll prove it later via DNS TXT, /.well-known/botiny.json or a repo file.</div></div>
  <button class="btn">Submit suggestion</button><div id="fout" class="mt"></div>`;
  form.onsubmit = async ev => {
    ev.preventDefault(); clearFieldErrors(form); const f = new FormData(form); const out = $('#fout');
    const body = { url: f.get('url'), type: f.get('type'), name: f.get('name') };
    if (f.get('description')) body.description = f.get('description'); if (f.get('contact')) body.contact = f.get('contact');
    if (SESSION && !f.get('claim')) body.claim_wallet = null;
    else if (SESSION?.kind === 'email' && SESSION.wallet) body.claim_wallet = SESSION.wallet;   // the stored wallet, never the email principal
    try { out.innerHTML = loading('Submitting…'); const s = await api('/v1/suggestions', { method: 'POST', body }); out.innerHTML = `<div class="note blue">${st(s.state)} ${SUGG_COPY[s.state]?.(s.detail, s) || ''}</div>`; form.reset(); loadList(); }
    catch (e) { out.innerHTML = fieldError(form, e, { claim_wallet: 'claim' }) ? '' : errorBox(e, false); }
  };
  async function loadList() {
    if (!SESSION) { list.innerHTML = '<h2>My suggestions</h2>' + empty('Sign in to track your suggestions', 'You can still submit anonymously; signing in lets you follow state changes and claim ownership.', '<a class="btn ghost" href="signin.html">Sign in</a>'); return; }
    list.innerHTML = '<h2>My suggestions</h2>' + loading();
    try {
      const r = await api('/v1/suggestions?limit=50');
      list.innerHTML = `<div class="row sp"><h2>My suggestions</h2><span class="muted">${r.suggestions.length}${r.next_cursor ? '+' : ''}</span></div>` + (r.suggestions.length ? `<div class="tw"><table><tr><th>URL / type</th><th>State</th><th>Detail</th><th>Claim</th><th>Submitted</th></tr>${r.suggestions.map(s => `<tr><td><b class="mono">${esc(s.url)}</b><div class="muted">${esc(s.name)} · ${esc(s.type)}</div></td><td>${st(s.state)}</td><td class="sub">${SUGG_COPY[s.state]?.(s.detail, s) || ''}</td><td>${s.claim ? st(s.claim.status) : '<span class="muted">—</span>'}</td><td class="m muted">${when(s.submitted_at)}</td></tr>`).join('')}</table></div>` : '<p class="muted">No suggestions yet.</p>') + '<p class="legend mt">submitted → (admin accepts) → queued → crawling → indexed | needs_review · or rejected / duplicate</p>';
    } catch (e) { list.innerHTML = '<h2>My suggestions</h2>' + errorBox(e); }
  }
  loadList();
};

PAGES.agents = async m => {
  m.innerHTML = header('My agents', 'An agent is a distinct X-Agent-Id among requests paid by your wallet(s). Requests without an X-Agent-Id are grouped as “Unnamed agent”.') + loading();
  if (!needSession(m)) return m.querySelector('[aria-busy]').remove();
  try {
    const r = await api('/v1/agents/me'); m.querySelector('[aria-busy]').remove();
    if (!r.agents.length) { m.innerHTML += empty('No agents yet', r.wallets.length ? `No requests paid by ${esc(r.wallets.map(short).join(', '))} so far.` : 'There is no wallet on your account yet. Agents are found by the wallet that pays for their requests: connect that wallet (it signs once to prove it is yours) and its agents appear here.', '<a class="btn ghost" href="../docs/quickstart.html">Read the docs</a>'); return; }
    m.innerHTML += `<div class="card"><div class="tw"><table><tr><th>Agent</th><th>Paying wallets</th><th>Chains</th><th>Queries 30d</th><th>Spend 30d</th><th>Incentives</th><th>Last seen</th><th>Ban status</th><th></th></tr>${r.agents.map(b => `<tr><td class="m"><b>${esc(agentLabel(b))}</b>${b.agent_id ? '' : '<div class="muted">no X-Agent-Id</div>'}</td><td class="m">${b.paying_wallets.map(short).join('<br>')}</td><td>${esc(b.chains.join(', '))}</td><td>${num(b.queries_30d)}</td><td>${usdc(b.spend_30d_atomic, 3)}</td><td>${usdc(b.incentives_earned_atomic, 3)}</td><td class="m muted">${when(b.last_seen)}</td><td>${st(b.ban.status)}${b.ban.status === 'banned' ? `<div class="muted" style="font-size:12px">${esc(b.ban.reason || b.ban.kind)}${b.ban.appeal ? ' · appeal ' + esc(b.ban.appeal.status || 'open') : ` · <a href="#" data-appeal="${esc(agentPath(b))}" style="color:var(--blue)">appeal</a>`}</div>` : ''}</td><td><a class="btn ghost sm" href="agent-detail.html?agent=${encodeURIComponent(agentPath(b))}">Open</a></td></tr>`).join('')}</table></div></div>
    <div class="note blue mt"><b>Wallet${r.wallets.length > 1 ? 's' : ''}:</b> ${esc(r.wallets.join(', '))}. Data is read for the wallet stored on your account${r.wallets.length > 1 ? ' (and wallets linked to it before)' : ''}, not for the wallet connected in your browser.</div>`;
    m.querySelectorAll('[data-appeal]').forEach(a => a.onclick = async ev => { ev.preventDefault(); const msg = prompt('Appeal message (10–2000 chars)'); if (!msg) return; try { await api(`/v1/agents/${encodeURIComponent(a.dataset.appeal)}/appeal`, { method: 'POST', body: { message: msg } }); a.outerHTML = 'appeal open'; } catch (e) { alert(e.message + (e.code ? ` (${e.code})` : '')); } });
  } catch (e) { m.querySelector('[aria-busy]')?.remove(); m.innerHTML += errorBox(e); }
};

PAGES['agent-detail'] = async m => {
  const id = qs.get('agent') || '_none'; const label = id === '_none' ? 'Unnamed agent' : id; const range = qs.get('range') || '30d';
  m.innerHTML = header(esc(label), id === '_none' ? 'Requests sent without an X-Agent-Id header.' : 'Agent detail', `<a class="btn ghost" id="csv" href="#">Download request log (CSV)</a>`, `<div class="crumb"><a href="agents.html">My agents</a> / ${esc(label)}</div>`) + loading();
  if (!needSession(m)) return m.querySelector('[aria-busy]').remove();
  const P = encodeURIComponent(id);
  try {
    const [s, rq] = await Promise.all([api(`/v1/agents/me/${P}/stats?range=${range}`), api(`/v1/agents/me/${P}/requests?limit=25`)]);
    m.querySelector('[aria-busy]').remove();
    if (id === '_none' && !s.queries && !rq.requests.length) { m.innerHTML += empty('No unnamed-agent requests', 'None of your wallets has sent requests without an X-Agent-Id header. Requests that carry an X-Agent-Id appear under their own agent.', '<a class="btn ghost" href="agents.html">All agents</a>'); return; }
    const E = s.earnings?.totals || {}, mix = s.results_mix || {}, mt = (mix.organic + mix.promoted + mix.incentive) || 1;
    m.innerHTML += `${s.ban?.status === 'banned' || s.earnings?.frozen ? '<div class="note red mb"><b>Banned:</b> earnings are frozen. ' + esc(s.ban?.reason || '') + '</div>' : ''}<div class="grid g4">${kpi(`Queries (${range})`, num(s.queries), 'paid per query', 1)}${kpi('Spend', usdc(s.series.reduce((a, x) => a + Number(x.spend_atomic), 0), 3), s.chains.map(c => c.network).join(' · ') || '—', 2)}${kpi('Clicks · CTR', `${num(s.clicks.total)} · ${pct(s.clicks.ctr_pct)}`, `${num(s.clicks.links)} result links`, 3)}${kpi('Earnings (per wallet)', usdc(E.vested, 3), `pending ${usdc(E.pending, 3)} · vesting ${usdc(E.vesting, 3)}`, 4)}</div>
    <div class="grid g21 mt"><div class="card"><div class="row sp"><h2>Queries over time</h2><div class="tabs" style="margin:0;border:0">${['30d', '7d', '24h'].map(r => `<a class="${r === range ? 'on' : ''}" href="?agent=${P}&range=${r}">${r}</a>`).join('')}</div></div>${chart([s.series.map(x => x.queries)], ['#2F6BFF'], s.series.map(x => String(x.t).slice(5, s.bucket === 'hour' ? 13 : 10)))}</div>
    <div class="card"><h2>Chains used</h2>${s.chains.length ? s.chains.map(c => `<div class="mb"><div class="row sp"><span>${esc(c.network)}</span><b>${num(c.queries)}</b></div><div class="bar"><i style="width:${100 * c.queries / Math.max(1, s.queries)}%"></i></div></div>`).join('') : '<p class="muted">None</p>'}<h2 class="mt">Results mix</h2><div class="legend"><span><i style="background:var(--green)"></i>organic ${num(mix.organic)}</span><span><i style="background:var(--yellow)"></i>promoted ${num(mix.promoted)}</span><span><i style="background:var(--red)"></i>incentive ${num(mix.incentive)}</span></div><div class="bar mt" style="display:flex"><i style="width:${100 * mix.organic / mt}%;background:var(--green);border-radius:0"></i><i style="width:${100 * mix.promoted / mt}%;background:var(--yellow);border-radius:0"></i><i style="width:${100 * mix.incentive / mt}%;background:var(--red);border-radius:0"></i></div></div></div>
    <div class="grid g2 mt"><div class="card"><h2>Clicks by rank and click class</h2><div class="tw"><table><tr><th>Rank</th><th>Links</th><th>Human</th><th>Automated</th><th>Tracked</th><th>Paid</th><th>CTR</th></tr>${s.clicks.by_rank.map(r => `<tr><td class="m">#${r.rank}</td><td class="m">${num(r.links)}</td><td class="m">${num(r.clicks.human)}</td><td class="m">${num(r.clicks.agent)}</td><td class="m">${num(r.clicks.tracked)}</td><td class="m">${num(r.clicks.paid)}</td><td class="m">${pct(r.ctr_pct)}</td></tr>`).join('')}</table></div></div>
    <div class="card"><h2>Incentive earnings <span class="muted" style="font:400 12px Inter">per paying wallet</span></h2><table><tr><th>State</th><th>Amount</th></tr>${['pending', 'vesting', 'vested', 'clawed_back', 'paid'].map(k => `<tr><td>${st(k)}</td><td class="m">${usdc(E[k], 6)}</td></tr>`).join('')}</table><div id="ew"></div><p class="hint">The click-server ledger is keyed by wallet, so these totals cover every agent paid by the same wallet(s).</p></div></div>
    <div class="card mt"><div class="row sp"><h2>Request log</h2><form id="qf" class="row"><input name="q" style="width:260px" placeholder="request_id or query text"><button class="btn ghost sm">Filter</button></form></div><div id="log"></div><div class="row mt"><button class="btn ghost sm" id="more" style="display:none">Load more</button></div><p class="muted mt" style="font-size:12px">Replay calls the public, read-only GET /v1/requests/:id/replay and compares the logged and replayed hashes.</p></div>`;
    api('/v1/agents/me/earnings').then(e => { const t = sumEarn(e); if (!t) return; $('#ew').innerHTML = `<h3 class="mt">Per wallet</h3><div class="tw"><table><tr><th>agent_wallet</th><th>review</th><th>held 14d</th><th>vested</th><th>clawed back</th><th>paid</th></tr>${t.wallets.map(w => `<tr><td class="m">${short(w.agent_wallet)}</td>${['review', 'held', 'vested', 'clawed_back', 'paid'].map(k => `<td class="m">${usdc(w[k], 6)}</td>`).join('')}</tr>`).join('')}</table></div>`; }).catch(e => $('#ew').innerHTML = errorBox(e, false));
    let cursor = rq.next_cursor, q = '';
    const row = x => `<tr><td class="m"><a style="color:var(--blue)" href="${esc(API + (x.detail_url || '/v1/requests/' + x.request_id))}" target="_blank">${esc(x.request_id)}</a></td><td class="m muted">${when(x.received_at)}</td><td>${esc(x.query)}</td><td class="m">${x.k}</td><td class="m">${x.results.organic}/${x.results.promoted}/${x.results.incentive}</td><td class="m">${short(x.response_hash)}</td><td class="m">${!x.payment ? '—' : `${esc(x.payment.network)}<br>${usdc(x.payment.amount_atomic, 4)}<br><span class="muted">${short(x.payment.tx)}</span>`}</td><td class="m">${esc(x.tos_version ?? '—')}</td><td style="min-width:220px"><button class="btn ghost sm" data-rp="${esc(x.request_id)}">Replay</button><div class="replay-out" style="margin-top:6px;font-weight:400;line-height:1.5"></div></td></tr>`;
    const table = rs => rs.length ? `<div class="tw"><table id="lt"><tr><th>request_id</th><th>Time</th><th>Query</th><th>k</th><th>Org/promo/inc</th><th>response_hash</th><th>Payment</th><th>ToS</th><th>Replay</th></tr>${rs.map(row).join('')}</table></div>` : '<p class="muted">No requests match.</p>';
    $('#log').innerHTML = table(rq.requests); $('#more').style.display = cursor ? '' : 'none';
    $('#more').onclick = async () => { const r = await api(`/v1/agents/me/${P}/requests?limit=25&cursor=${encodeURIComponent(cursor)}${q ? '&q=' + encodeURIComponent(q) : ''}`); $('#lt').insertAdjacentHTML('beforeend', r.requests.map(row).join('')); cursor = r.next_cursor; $('#more').style.display = cursor ? '' : 'none'; };
    $('#qf').onsubmit = async ev => { ev.preventDefault(); q = new FormData(ev.target).get('q'); $('#log').innerHTML = loading(); try { const r = await api(`/v1/agents/me/${P}/requests?limit=25&q=${encodeURIComponent(q)}`); $('#log').innerHTML = table(r.requests); cursor = r.next_cursor; $('#more').style.display = cursor ? '' : 'none'; } catch (e) { $('#log').innerHTML = errorBox(e, false); } };
    m.addEventListener('click', async ev => { const b = ev.target.closest('[data-rp]'); if (!b) return; const o = b.nextElementSibling; o.innerHTML = '<span class="muted">replaying…</span>'; try { const r = await api(`/v1/requests/${encodeURIComponent(b.dataset.rp)}/replay`); o.innerHTML = `<span class="mono">logged&nbsp;&nbsp; ${short(r.logged_hash)}<br>replayed ${short(r.replayed_hash)}</span><br><b style="color:${r.match ? '#14804f' : '#d22b1c'}">${r.match ? '✓ MATCH' : '✗ MISMATCH'}</b>`; } catch (e) { o.innerHTML = `<span style="color:#d22b1c">error: ${esc(e.message)}</span>`; } });
    $('#csv').onclick = async ev => { ev.preventDefault(); const r = await api(`/v1/agents/me/${P}/requests?format=csv&limit=5000`, { raw: true }); if (!r.ok) return alert('CSV export failed: HTTP ' + r.status); download(await r.blob(), `botiny-${id}-requests.csv`); };
  } catch (e) { m.querySelector('[aria-busy]')?.remove(); m.innerHTML += e.code === 'not_found' ? empty(id === '_none' ? 'No unnamed-agent requests' : 'Agent not found', id === '_none' ? 'None of your wallets has sent requests without an X-Agent-Id header.' : 'This agent id has no requests paid by your wallet(s).', '<a class="btn ghost" href="agents.html">All agents</a>') : errorBox(e); }
};
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

const PACE_NOTE = rule => `<div class="note blue"><b>Pacing.</b> Straight line from start to expiry; lag = expected share used − actual share used. on_track &lt; 10 pts · behind ≥ 10 · at_risk ≥ 30, or ≤ 20% time left with ≥ 50% unused. Boost = lag/2, capped at +0.20 relevance, only in promoted slots and only above the relevance threshold.${rule ? `<div class="hint mono">${esc(typeof rule === 'string' ? rule : JSON.stringify(rule))}</div>` : ''}</div>`;
const STATE_NOTE = '<div class="note mt"><b>Two separate fields.</b> <i>Delivery state</i> (active · paused · paused_no_balance · expired · none) says whether the campaign can serve now; <b>paused_no_balance</b> = your shared advertiser balance is empty (top up). <i>Pacing status</i> (on_track · behind · at_risk · expired · no_budget · inactive) describes the incentive offer; <b>no_budget</b> = the offer has no budget set. They are independent.</div>';
const NOREF = '<div class="note"><b>No refunds.</b> Top-ups to the shared prepaid balance are non-refundable. Every campaign draws from that one balance.</div>';
PAGES.campaigns = async m => {
  m.innerHTML = header('Campaigns', 'A campaign is one listing\'s promotion bid plus its single, versioned incentive offer, funded from your shared prepaid balance.', '<a class="btn ghost" href="topup.html">Top up</a><a class="btn" href="campaign-new.html">+ Create campaign</a>') + loading();
  if (!needSession(m) || !needAdv(m)) return m.querySelector('[aria-busy]').remove();
  try {
    const [r, CATS] = await Promise.all([api('/v1/advertisers/me/campaigns' + (qs.get('all') ? '?all=1' : '')), getCats()]); m.querySelector('[aria-busy]').remove(); const K = r.kpis;
    m.innerHTML += `<div class="grid g4 mb">${kpi('Shared advertiser balance', usdc(K.balance_atomic, 2), 'prepaid · funds every campaign', 1)}${kpi('In offer pools', usdc(K.in_pools_atomic, 2), 'escrowed for incentives', 2)}${kpi('Spend (30d)', usdc(K.spend_30d_atomic, 2), 'impressions + incentives', 3)}${kpi('Clicks (30d)', num(K.clicks_30d), 'verified', 4)}</div>`;
    if (!r.campaigns.length) { m.innerHTML += empty('No campaigns yet', 'Pick one of your listings, set a promotion bid and (optionally) a click-incentive offer.', '<a class="btn" href="campaign-new.html">Create campaign</a>'); }
    else m.innerHTML += `<div class="card"><div class="row sp"><div class="tabs" style="margin:0">${['all', 'on_track', 'behind', 'at_risk', 'no_budget', 'inactive', 'expired'].map((t, i) => `<a href="#" data-f="${t}" class="${i ? '' : 'on'}">${t.replace('_', ' ')}</a>`).join('')}</div><a class="muted" href="?all=${qs.get('all') ? '' : 1}">${qs.get('all') ? 'hide listings without a campaign' : 'show all listings'}</a></div><div class="tw"><table id="ct"><tr><th>Campaign</th><th>Listing</th><th>Delivery state</th><th>Pacing status</th><th>Impr. cost</th><th>Show / click</th><th>Offer</th><th>Time · budget used</th><th>Lag · boost</th><th>Expires</th><th></th></tr>${r.campaigns.map(c => { const p = c.pacing; return `<tr data-s="${p?.status || 'inactive'}"><td><b>${esc(c.name)}</b><div class="muted">${esc(CATS[c.category] || '')}</div></td><td class="m">${esc(c.listing_id)}</td><td>${st(c.state)}</td><td>${p ? st(p.status) : '<span class="muted">no offer</span>'}</td><td class="m">${usdc(c.impression_cost_atomic, 4)}</td><td class="m">${c.incentive ? `${usdc(c.incentive.show_atomic, 3)} / ${usdc(c.incentive.click_atomic, 3)}` : '—'}</td><td class="m">${p ? 'v' + p.offer_seq : '—'}</td><td style="width:130px">${p ? `<span class="muted" style="font-size:12px">t ${(p.t_ppm / 1e4).toFixed(0)}%</span><div class="bar"><i style="width:${c.consumed_pct ?? 0}%"></i></div><span class="muted" style="font-size:12px">${pct(c.consumed_pct)}</span>` : '—'}</td><td class="m">${p ? `${ppmPts(p.lag_ppm)}<br>${boostTxt(p.boost_ppm)}` : '—'}</td><td class="m muted">${c.incentive?.expires_at ? when(c.incentive.expires_at) : '—'}</td><td><a class="btn ghost sm" href="campaign-detail.html?lid=${encodeURIComponent(c.listing_id)}">Open</a></td></tr>`; }).join('')}</table></div></div>`;
    m.querySelectorAll('[data-f]').forEach(a => a.onclick = ev => { ev.preventDefault(); m.querySelectorAll('[data-f]').forEach(x => x.classList.toggle('on', x === a)); m.querySelectorAll('#ct tr[data-s]').forEach(tr => tr.style.display = a.dataset.f === 'all' || tr.dataset.s === a.dataset.f ? '' : 'none'); });
    m.innerHTML += `<div class="grid g2 mt">${NOREF}${PACE_NOTE(r.pacing_rule)}</div>${STATE_NOTE}`;
    m.querySelectorAll('[data-f]').forEach(a => a.onclick = ev => { ev.preventDefault(); m.querySelectorAll('[data-f]').forEach(x => x.classList.toggle('on', x === a)); m.querySelectorAll('#ct tr[data-s]').forEach(tr => tr.style.display = a.dataset.f === 'all' || tr.dataset.s === a.dataset.f ? '' : 'none'); });
  } catch (e) { m.querySelector('[aria-busy]')?.remove(); m.innerHTML += errorBox(e); }
};

PAGES['campaign-new'] = async m => {
  m.innerHTML = header('Create / edit campaign', 'One listing: a promotion bid plus its single incentive offer. “Save draft” is a dry-run preview kept in this browser; nothing is stored server-side.', '', '<div class="crumb"><a href="campaigns.html">Campaigns</a> / New</div>') + loading();
  if (!needSession(m) || !needAdv(m)) return m.querySelector('[aria-busy]').remove();
  try {
    const [r, price, CATS] = await Promise.all([api('/v1/advertisers/me/campaigns?all=1'), api('/v1/pricing/impression-base'), getCats()]);
    m.querySelector('[aria-busy]').remove();
    if (!r.campaigns.length) { m.innerHTML += empty('No listings to promote', 'Add your business website first and pick its category (we check the site is public, robots.txt allows us and the URL answers).', '<a class="btn" href="advertiser-signup.html#listing">Add a listing</a>'); return; }
    const draft = JSON.parse(localStorage.getItem('botiny.draft') || 'null');
    const pre = qs.get('lid') || draft?.listing_id || r.campaigns[0].listing_id;
    m.innerHTML += `<div class="grid g21"><form class="card" id="cf"><h2>1 · Pick a listing <span class="muted" style="font-weight:400;font-size:13px">(its category decides which questions it is shown for)</span></h2>${r.campaigns.map(c => `<label class="role" style="display:flex;gap:10px;align-items:center;margin-bottom:8px"><input type="radio" name="lid" value="${esc(c.listing_id)}" ${c.listing_id === pre ? 'checked' : ''} style="width:auto"><span class="mono" style="font-weight:600">${esc(c.listing_id)} · ${esc(c.name)}${c.category ? ' (' + esc(CATS[c.category] || c.category) + ')' : ''}</span><span class="muted" style="margin-left:auto;font-size:12px">${c.pacing ? `offer_seq ${c.pacing.offer_seq} → Edit offer (new version)` : 'no offer → New offer (v1)'}</span></label>`).join('')}
    <h2 class="mt">2 · Promotion bid</h2><div class="grid g3"><div class="field"><label>Fixed base price</label><input class="mono" value="${usdc(price.fixed_cpi_atomic, 6)}" disabled></div><div class="field"><label>Your bid (atomic)</label><input class="mono" name="bid" type="number" min="0" max="${price.max_bid_atomic}" value="0"><div class="hint">max ${price.max_bid_atomic} (= ${usdc(price.max_bid_atomic, 4)})</div></div><div class="field"><label>Impression cost</label><input class="mono" id="ic" disabled></div></div>
    <div class="field mt"><label>Spend cap (test USDC, optional)</label><input class="mono" name="cap" type="number" min="0" step="0.0001" placeholder="no cap"><div class="hint">Total impression spend (base + bid) after which this campaign pauses itself. Your prepaid balance is always a hard limit as well.</div></div>
    <div class="row sp mt"><h2 style="margin:0" id="oh">3 · Offer</h2><span class="st s-blue" id="ob"></span></div><div class="grid g2 mt"><div class="field"><label>Budget (atomic)</label><input class="mono" name="budget" type="number" min="0"><div class="hint" id="bmin"></div></div><div class="field"><label>Expires at</label><input name="exp" type="date"><div class="hint">Default 30 days</div></div><div class="field"><label>Per show (atomic)</label><input class="mono" name="show" type="number" min="0"></div><div class="field"><label>Per verified click (atomic)</label><input class="mono" name="click" type="number" min="0"></div></div>
    <label class="row"><input type="checkbox" name="noinc" style="width:auto"> Bid only (no incentive offer change)</label>
    <div class="row mt"><button class="btn ghost" type="button" id="dry">Preview / save draft</button><button class="btn" id="go">Launch / save offer</button></div><div id="cout" class="mt"></div></form>
    <div><div class="card" id="sum"><h2>Summary</h2><p class="muted">Run a preview to see the server-computed summary.</p></div><div class="mt">${NOREF}</div><div class="mt">${PACE_NOTE()}</div></div></div>`;
    const f = $('#cf');
    const fill = () => { const lid = new FormData(f).get('lid'); const c = r.campaigns.find(x => x.listing_id === lid); const p = c.pacing, inc = c.incentive;
      f.bid.value = draft?.listing_id === lid ? draft.bid_atomic : (c.bid_atomic ?? 0);
      f.cap.value = c.spend_cap ? c.spend_cap.spend_cap_atomic / 1e6 : ''; f.budget.value = inc?.budget_atomic ?? ''; f.show.value = inc?.show_atomic ?? ''; f.click.value = inc?.click_atomic ?? ''; f.exp.value = inc?.expires_at ? String(inc.expires_at).slice(0, 10) : '';
      $('#oh').textContent = p ? `3 · Edit offer (current offer_seq ${p.offer_seq}; saving creates a new version)` : '3 · New click-incentive offer (v1, optional)'; $('#ob').textContent = p ? `offer_seq ${p.offer_seq} → new` : 'new offer';
      $('#bmin').textContent = p ? `Can't go below the escrowed pool: ${p.pool} (${usdc(p.pool, 4)})` : ''; f.budget.min = p?.pool ?? 0; ic(); };
    const ic = () => $('#ic').value = usdc(price.fixed_cpi_atomic + Number(f.bid.value || 0), 6);
    f.onchange = e => e.target.name === 'lid' ? fill() : ic(); f.bid.oninput = ic; fill();
    const body = dry => { const d = new FormData(f); const b = { listing_id: d.get('lid'), bid_atomic: Number(d.get('bid') || 0) }; const cur = r.campaigns.find(x => x.listing_id === b.listing_id); if (d.get('cap')) b.spend_cap_atomic = Math.round(Number(d.get('cap')) * 1e6); else if (cur?.spend_cap) b.spend_cap_atomic = null; if (!d.get('noinc') && d.get('budget')) { b.incentive = { budget_atomic: Number(d.get('budget')), show_atomic: Number(d.get('show') || 0), click_atomic: Number(d.get('click') || 0) }; if (d.get('exp')) b.incentive.expires_at = new Date(d.get('exp') + 'T23:59:59Z').toISOString(); } if (dry) b.dry_run = true; return b; };
    const showSum = s => { const short_ = s.sufficient_balance === false; $('#go').disabled = short_; $('#go').title = short_ ? 'Insufficient balance' : ''; $('#go').style.opacity = short_ ? .45 : 1; $('#sum').innerHTML = `${short_ ? `<div class="note red mb"><b>Insufficient balance: short ${usdc(s.shortfall_atomic, 4)}.</b> This needs ${usdc(s.required_atomic, 4)} but your shared balance is ${usdc(s.balance_before_atomic, 4)}. Launch is disabled. <a class="btn sm mt" href="topup.html">Top up</a></div>` : ''}<h2>Summary</h2><table>${[['Impression cost', usdc(s.impression_cost_atomic, 6)], ['Base + bid', `${s.base_price_atomic} + ${s.bid_atomic}`], ['Offer pool', usdc(s.pool_atomic, 4)], ['Expires in', (s.expires_in_days ?? '—') + ' days'], ['Daily pacing target', usdc(s.daily_pacing_target_atomic, 4)], ['Max clicks', num(s.max_clicks)], ['Required', usdc(s.required_atomic, 4)], ['Shared balance', `${usdc(s.balance_before_atomic, 4)} → ${usdc(s.balance_after_atomic, 4)}`], ['Sufficient', s.sufficient_balance === false ? '✗ no' : '✓ yes']].map(([a, b]) => `<tr><td class="muted">${a}</td><td class="m">${b}</td></tr>`).join('')}</table>${(s.rules || []).map(x => `<p class="hint">• ${esc(x)}</p>`).join('')}`; };
    const CMAP = { listing_id: 'lid', bid_atomic: 'bid', spend_cap_atomic: 'cap', 'incentive.budget_atomic': 'budget', 'incentive.show_atomic': 'show', 'incentive.click_atomic': 'click', 'incentive.expires_at': 'exp' };
    const fail = e => { clearFieldErrors(f); if (fieldError(f, e, CMAP)) { $('#cout').innerHTML = ''; return; } $('#cout').innerHTML = e.code === 'insufficient_balance' ? `<div class="note red"><b>Insufficient shared balance.</b> <a class="btn sm" href="topup.html">Top up</a></div>` : errorBox(e, false); if (e.body?.summary) showSum(e.body.summary); };
    $('#dry').onclick = async () => { clearFieldErrors(f); try { $('#cout').innerHTML = loading('Previewing (dry run)…'); const x = await api('/v1/advertisers/me/campaigns', { method: 'POST', body: body(true) }); showSum(x.summary); if (x.summary.would_fail) { $('#cout').innerHTML = `<div class="note red">${st('draft')} Preview only: a launch would fail (${esc(x.summary.would_fail)}).</div>`; } const b = body(false); localStorage.setItem('botiny.draft', JSON.stringify({ ...b, saved_at: Date.now() })); if (!x.summary.would_fail) $('#cout').innerHTML = `<div class="note blue">${st('draft')} Preview OK. Draft saved in this browser only.</div>`; } catch (e) { fail(e); } };
    f.onsubmit = async ev => { ev.preventDefault(); clearFieldErrors(f);
      try { const pre = await api('/v1/advertisers/me/campaigns', { method: 'POST', body: body(true) }); showSum(pre.summary); if (pre.summary.would_fail) { $('#cout').innerHTML = '<div class="note red">Launch blocked: insufficient balance. Top up first.</div>'; return; } } catch (e) { return fail(e); }
      if (!confirm('Launch / save this campaign? Spend comes out of your shared, non-refundable balance.')) return; try { $('#cout').innerHTML = loading('Saving…'); const x = await api('/v1/advertisers/me/campaigns', { method: 'POST', body: body(false) }); localStorage.removeItem('botiny.draft'); showSum(x.summary); $('#cout').innerHTML = `<div class="note blue">${st('active')} Launched. <a class="btn sm" href="campaign-detail.html?lid=${encodeURIComponent(x.campaign?.listing_id || body().listing_id)}">Open campaign</a></div>`; } catch (e) { fail(e); } };
  } catch (e) { m.querySelector('[aria-busy]')?.remove(); m.innerHTML += errorBox(e); }
};

PAGES['campaign-detail'] = async m => {
  const lid = qs.get('lid'); const range = qs.get('range') || '30d';
  m.innerHTML = header(lid ? esc(lid) : 'Campaign detail', '', '', '<div class="crumb"><a href="campaigns.html">Campaigns</a> / detail</div>') + loading();
  if (!needSession(m) || !needAdv(m)) return m.querySelector('[aria-busy]').remove();
  if (!lid) { m.querySelector('[aria-busy]').remove(); m.innerHTML += empty('Pick a campaign', 'Open a campaign from the list.', '<a class="btn" href="campaigns.html">Campaigns</a>'); return; }
  try {
    const [d, CATS] = await Promise.all([api(`/v1/advertisers/me/listings/${encodeURIComponent(lid)}/stats?range=${range}`), getCats()]); m.querySelector('[aria-busy]').remove();
    const c = d.campaign, p = d.pacing, pc = d.pacing_card, A = d.accounting, K = d.kpis;
    m.querySelector('.top').outerHTML = header(esc(c.name), `Listing <span class="mono">${esc(lid)}</span>${c.category ? ' · ' + esc(CATS[c.category] || c.category) : ''}${p ? ` · offer <b>v${p.offer_seq}</b> · start ${when(p.start_ms)} · expires ${when(p.expires_ms)}` : ' · no incentive offer'} · ${dstate(c.state)} ${pstat(p)}`, `<button class="btn ghost" id="csv">⤓ Export CSV</button><a class="btn ghost" href="campaign-new.html?lid=${encodeURIComponent(lid)}">${p ? 'Edit offer (new version)' : 'Add offer'}</a><a class="btn" href="topup.html">Top up shared balance</a>`, '<div class="crumb"><a href="campaigns.html">Campaigns</a> / ' + esc(c.name) + '</div>');
    m.innerHTML += `<div class="grid g4">${kpi('Shared advertiser balance', usdc(d.advertiser_balance_atomic, 2), 'funds all campaigns', 1)}${kpi('Impressions', num(K.impressions), 'spend ' + usdc(K.impression_spend_atomic, 3), 2)}${kpi('Clicks', num(K.clicks), 'CTR ' + pct(K.ctr_pct), 3)}${kpi('Offer pool', usdc(K.pool_atomic, 3), pct(K.consumed_pct) + ' consumed', 4)}</div>
    <div class="grid g21 mt"><div class="card"><div class="row sp"><h2>Daily timeline</h2><div class="tabs" style="margin:0;border:0">${['30d', '7d', '24h'].map(r => `<a class="${r === range ? 'on' : ''}" href="?lid=${encodeURIComponent(lid)}&range=${r}">${r}</a>`).join('')}</div></div><div class="legend"><span><i style="background:#2F6BFF"></i>impressions</span><span><i style="background:#22B573"></i>clicks</span><span><i style="background:#FF4D3D"></i>incentive spend (atomic/1000)</span></div>${chart([d.series.map(x => x.impressions), d.series.map(x => x.clicks), d.series.map(x => x.incentive_spend_atomic / 1000)], ['#2F6BFF', '#22B573', '#FF4D3D'], d.series.map(x => String(x.t).slice(5, d.bucket === 'hour' ? 13 : 10)), 220)}</div>
    <div class="card">${p ? pacingCard(p, pc) : '<h2>Pacing</h2><p class="muted">No incentive offer on this listing, so there is no pacing. Add one to get a pacing boost when behind.</p>'}</div></div>
    <div class="grid g2 mt"><div class="card"><h2>${p ? `Offer v${p.offer_seq} · pacing object` : 'Pacing object'}</h2>${p ? `<div class="tw"><table><tr><th>Field</th><th>Value</th><th>≈</th></tr>${[['status', p.status, ''], ['t_ppm', p.t_ppm, (p.t_ppm / 1e4).toFixed(1) + '% time'], ['lag_ppm', p.lag_ppm, ppmPts(p.lag_ppm)], ['boost_ppm', p.boost_ppm, boostTxt(p.boost_ppm) + ' relevance'], ...['budget_atomic', 'consumed', 'remaining', 'pool', 'funded', 'pool_draw', 'returned', 'expired_revenue', 'show_atomic', 'click_atomic'].map(k => [k, p[k], usdc(p[k], 4)]), ['start_ms', p.start_ms, when(p.start_ms)], ['expires_ms', p.expires_ms, when(p.expires_ms)]].map(([a, b, x]) => `<tr><td class="m">${a}</td><td class="m">${esc(b)}</td><td class="muted">${x}</td></tr>`).join('')}</table></div>` : '<p class="muted">—</p>'}</div>
    <div class="card"><h2>Incentive accounting</h2>${A ? `<table>${Object.entries(A).map(([k, v]) => `<tr><td class="m">${k}</td><td class="m">${usdc(v, 6)}</td></tr>`).join('')}</table>` : '<p class="muted">No offer.</p>'}<h2 class="mt">Settings</h2><table><tr><td class="muted">Impression cost</td><td class="m">${c.base_price_atomic} base + ${c.bid_atomic} bid = ${usdc(c.impression_cost_atomic, 6)}</td></tr><tr><td class="muted">Bid paused</td><td class="m">${c.paused ? 'yes' : 'no'}</td></tr></table></div></div>
    <div class="grid g2 mt">${NOREF}${PACE_NOTE(pc?.thresholds)}</div>${STATE_NOTE}`;
    $('#csv').onclick = async () => { const r = await api('/v1/advertisers/me/incentives/report?format=csv', { raw: true }); if (!r.ok) return alert('CSV export failed: HTTP ' + r.status); download(await r.blob(), 'botiny-incentives-report.csv'); };
  } catch (e) { m.querySelector('[aria-busy]')?.remove(); m.innerHTML += errorBox(e); }
};
function pacingCard(p, pc) {
  const cap = 200000, b = Math.min(p.boost_ppm, cap);
  return `<div class="row sp"><h2 style="margin:0">Pacing</h2>${st(p.status)}</div><div class="row sp mt"><span class="sub">Time elapsed (expected share)</span><b>${pct(pc?.time_elapsed_pct ?? p.t_ppm / 1e4)}</b></div><div class="bar mt"><i style="width:${pc?.time_elapsed_pct ?? p.t_ppm / 1e4}%;background:var(--mute)"></i></div><div class="row sp mt"><span class="sub">Actual share used</span><b>${pct(pc?.consumed_pct)}</b></div><div class="bar mt"><i style="width:${pc?.consumed_pct ?? 0}%;background:var(--red)"></i></div>
  <div class="grid g2 mt"><div class="card kpi k2" style="padding:12px"><div class="l">Lag</div><div class="v" style="font-size:22px">${ppmPts(p.lag_ppm)}</div><div class="d mono">lag_ppm ${p.lag_ppm}</div></div><div class="card kpi k1" style="padding:12px"><div class="l">Pacing boost</div><div class="v" style="font-size:22px">${boostTxt(b)}</div><div class="d">${b >= cap ? '<b>cap reached</b>' : 'of +0.20 cap'}</div></div></div>
  <div class="row sp mt"><span class="sub" style="font-size:12.5px">Boost vs cap</span><b>${Math.round(100 * b / cap)}%</b></div><div class="bar mt"><i style="width:${100 * b / cap}%"></i></div>
  ${pc ? `<p class="sub mt" style="font-size:12.5px">Rate ${usdc(pc.current_rate_atomic_per_day, 3)}/day vs target ${usdc(pc.target_rate_atomic_per_day, 3)}/day${pc.projected_empty_at ? ` · projected empty ${when(pc.projected_empty_at)}` : ''}.</p>` : ''}<p class="hint">Additive, only in promoted slots, only above the relevance threshold.</p>`;
}

PAGES.topup = async m => {
  m.innerHTML = header('Top up shared balance', 'Fund your advertiser balance with testnet USDC via x402. Non-refundable.') + loading();
  if (!needSession(m) || !needAdv(m)) return m.querySelector('[aria-busy]').remove();
  try {
    const [ch, tos, me, su] = await Promise.all([api('/v1/chains'), api('/v1/tos/advertiser/latest'), api('/v1/advertisers/me').catch(() => null), api('/v1/advertisers/signup').catch(() => null)]);
    const MIN = me?.created_via === 'self_serve' ? (su?.min_prepay_atomic ?? 1000) : 1000;
    m.querySelector('[aria-busy]').remove();
    const chains = ch.chains.filter(c => c.testnet && c.enabled);
    m.innerHTML += `<div class="steps"><div class="cur" id="s1">1 · Amount</div><div id="s2">2 · 402 · chain · ToS</div><div id="s3">3 · Sign payment</div><div id="s4">4 · Confirmed</div></div>
    <div class="grid g2"><div class="card"><h2>1 · Amount</h2><div class="field"><label>Amount (test USDC)</label><input id="amt" name="amt" class="mono" type="number" min="${MIN / 1e6}" max="0.1" step="0.001" value="${Math.max(0.005, MIN / 1e6)}"><div class="hint">Testnet limit: ${MIN / 1e6}–0.1 USDC per top-up (amount_atomic ${MIN}..100000).${MIN > 1000 ? ' Minimum prepay for self-serve accounts.' : ''}</div></div>
    <h2 class="mt">Terms</h2><label class="row" style="font-weight:500"><input type="checkbox" id="tos" style="width:auto"> I accept the <a style="color:var(--blue)" target="_blank" href="${esc(tos.url)}">Advertiser ToS v${esc(tos.version)}</a>, including no refunds.</label><div class="hint mono">sha256 ${short(tos.sha256)} · bound into the payment nonce</div>
    <button class="btn mt" id="start">Request payment (402)</button></div><div><div class="card" id="pay"><h2>Payment</h2><table>${me ? [['Shared balance', me.balance_atomic], ['On-chain top-ups', me.topups_onchain_atomic], ['Admin credits', me.admin_credits_atomic], ['Spent', me.spend_atomic]].map(([a, v]) => `<tr><td class="muted">${a}</td><td class="m">${usdc(v, 4)}</td></tr>`).join('') : '<tr><td class="muted">Balance unavailable</td></tr>'}</table><p class="hint">Supported testnets: ${esc(chains.map(c => c.label).join(', '))}. Only chains whose relayer has gas are offered in the 402.</p></div>${SESSION.kind === 'email' ? PREPAY_NOTE : ''}<div class="note red mt"><b>Non-refundable.</b> Balance can only be spent on impressions and incentive offers.</div></div></div>`;
    $('#start').onclick = async () => {
      const pay = $('#pay'); if (!$('#tos').checked) { pay.innerHTML = '<div class="note">Accept the Advertiser ToS first.</div>'; return; }
      const amount_atomic = Math.round(Number($('#amt').value) * 1e6);
      if (!(amount_atomic >= MIN && amount_atomic <= 100000)) { pay.innerHTML = `<div class="note red">Amount must be ${MIN / 1e6}–0.1 USDC.</div>`; return; }
      try {
        pay.innerHTML = loading('Requesting payment terms…');
        const r = await api('/v1/advertisers/me/topup', { method: 'POST', body: { amount_atomic }, raw: true });
        const req = await r.json().catch(() => ({}));
        if (r.status !== 402) throw new ApiError(r.status, req);
        if (!req.accepts?.length) throw new ApiError(402, { error: 'no_chain_available', message: req.message || 'No testnet relayer has gas right now.' });
        $('#s1').className = 'done'; $('#s2').className = 'cur';
        const tosA = req.accepts[0].extra?.tos;
        if (tosA && tosA.sha256.toLowerCase() !== tos.sha256.toLowerCase()) pay.insertAdjacentHTML('beforeend', '<div class="note">ToS changed since page load; using the version from the 402.</div>');
        pay.innerHTML = `<h2>2 · Payment required (402)</h2><label>Pay on</label><div class="chips mb" id="acc">${req.accepts.map((a, i) => `<span class="chip${i ? '' : ' on'}" data-i="${i}">${esc(chains.find(c => c.chainId === a.extra?.chainId)?.label || a.network)}${a.extra?.chainId === 84532 ? ' ★' : ''}</span>`).join('')}</div><pre id="accj"></pre><button class="btn ink mt" id="sign">Sign with wallet (EIP-3009)</button><div id="sout" class="mt"></div>`;
        let sel = req.accepts[0]; const show = () => $('#accj').textContent = JSON.stringify({ network: sel.network, maxAmountRequired: sel.maxAmountRequired, payTo: sel.payTo, asset: sel.asset, maxTimeoutSeconds: sel.maxTimeoutSeconds, tos: sel.extra?.tos }, null, 2); show();
        pay.querySelectorAll('#acc .chip').forEach(x => x.onclick = () => { pay.querySelectorAll('#acc .chip').forEach(y => y.classList.remove('on')); x.classList.add('on'); sel = req.accepts[+x.dataset.i]; show(); });
        $('#sign').onclick = () => signAndPay(sel, amount_atomic, sel.extra?.tos || tos, chains);
      } catch (e) { const card = $('#amt').closest('.card'); clearFieldErrors(card); if (fieldError(card, e, { amount_atomic: 'amt' })) pay.innerHTML = ''; else pay.innerHTML = errorBox(e, false); }
    };
  } catch (e) { m.querySelector('[aria-busy]')?.remove(); m.innerHTML += errorBox(e); }
};
// ToS binding (contract §6): requestHash = keccak256(utf8(canonicalJSON({route:"/v1/advertisers/me/topup", params:{advertiser_id, amount_atomic}})))
// nonce = keccak256(concat(tosHash, requestHash, salt)) and that nonce IS the EIP-3009 authorization.nonce.
async function topupNonce(viem, tosSha, advertiser_id, amount_atomic, salt) {
  const requestHash = viem.keccak256(viem.stringToHex(canonical({ route: '/v1/advertisers/me/topup', params: { advertiser_id, amount_atomic } })));
  return viem.keccak256(viem.concat([tosSha, requestHash, salt]));
}
async function signAndPay(acc, amount_atomic, tos, chains) {
  const out = $('#sout');
  try {
    const wal = await walletForAddress(SESSION?.address); if (!wal) throw new Error('No browser wallet found. Open this page in a browser with your wallet extension, or inside your wallet app.');
    const eth = wal.provider;
    if (!SESSION?.advertiser_id) throw new ApiError(403, { error: 'role_required', message: 'advertiser_id missing from session' });
    const viem = await import('https://esm.sh/viem@2.21.0');
    const [from] = await eth.request({ method: 'eth_requestAccounts' });
    const chainId = acc.extra.chainId;
    const salt = viem.toHex(crypto.getRandomValues(new Uint8Array(32)));
    const nonce = await topupNonce(viem, tos.sha256, SESSION.advertiser_id, amount_atomic, salt);
    const now = Math.floor(Date.now() / 1000);
    const authorization = { from, to: acc.payTo, value: String(acc.maxAmountRequired), validAfter: String(now - 60), validBefore: String(now + (acc.maxTimeoutSeconds || 120)), nonce };
    const typed = { domain: { name: acc.extra.name, version: acc.extra.version, chainId, verifyingContract: acc.asset }, types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }], TransferWithAuthorization: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }] }, primaryType: 'TransferWithAuthorization', message: authorization };
    await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x' + chainId.toString(16) }] }).catch(() => { });
    out.innerHTML = loading('Waiting for signature…');
    const signature = await eth.request({ method: 'eth_signTypedData_v4', params: [from, JSON.stringify(typed)] });
    $('#s2').className = 'done'; $('#s3').className = 'cur';
    const xpay = btoa(JSON.stringify({ x402Version: 1, scheme: acc.scheme || 'exact', network: acc.network, payload: { signature, authorization } }));
    out.innerHTML = loading('Settling on-chain…');
    const res = await api('/v1/advertisers/me/topup', { method: 'POST', body: { amount_atomic }, headers: { 'X-PAYMENT': xpay, 'X-TOS-ACCEPT': tos.sha256.toLowerCase(), 'X-TOS-SALT': salt } });
    $('#s3').className = 'done'; $('#s4').className = 'done';
    const ex = chains.find(c => c.chainId === chainId)?.explorer;
    $('#pay').innerHTML = `<h2 style="color:#14804f">4 · Top-up confirmed</h2><table><tr><td class="muted">Settle tx</td><td class="m">${ex && res.settle_tx ? `<a style="color:var(--blue)" target="_blank" href="${esc(ex)}/tx/${esc(res.settle_tx)}">${short(res.settle_tx)} ↗</a>` : esc(res.settle_tx || '—')}</td></tr><tr><td class="muted">Network</td><td class="m">${esc(res.network)} · via ${esc(res.settle_via)}</td></tr><tr><td class="muted">Credited</td><td class="m">${usdc(res.credited_atomic, 4)}</td></tr><tr><td class="muted">New balance</td><td class="m">${usdc(res.balance_atomic, 4)}</td></tr><tr><td class="muted">ToS</td><td class="m">v${esc(res.tos?.version)} · seq ${esc(res.seq)}</td></tr></table><a class="btn mt" href="campaigns.html">Back to campaigns</a>`;
  } catch (e) {
    const tosCodes = { tos_missing: 'ToS headers missing.', tos_stale: 'The ToS was updated; reload and accept the new version.', tos_mismatch: 'ToS hash mismatch.', tos_unbound: 'Payment nonce is not bound to the ToS acceptance.' };
    out.innerHTML = e.code === 4001 ? '<div class="note">Signature cancelled.</div>' : errorBox(Object.assign(e, tosCodes[e.code] ? { message: tosCodes[e.code] + ' ' + e.message } : {}), false);
  }
}
function canonical(v) { if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']'; if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}'; return JSON.stringify(v); }
function utf8hex(s) { return '0x' + [...new TextEncoder().encode(s)].map(b => b.toString(16).padStart(2, '0')).join(''); }
function toChecksum(a) { return a; } // wallets return checksummed or lowercase; server verifies by recovered signer


// ---------- advertiser self-serve ----------
const stepBar = (n, labels) => `<div class="steps">${labels.map((l, i) => `<div class="${i + 1 < n ? 'done' : i + 1 === n ? 'cur' : ''}">${i + 1} · ${l}</div>`).join('')}</div>`;
const SU_STEPS = ['Sign in', 'Accept terms', 'Add listing', 'Prepay', 'Campaign'];
const txLink = (ex, tx) => tx ? (ex ? `<a style="color:var(--blue)" target="_blank" rel="noopener" href="${esc(ex)}/tx/${esc(tx)}">${short(tx)} ↗</a>` : `<span class="mono">${short(tx)}</span>`) : '—';
async function explorer() { try { const ch = await api('/v1/chains'); return (ch.chains.find(c => c.chainId === (SESSION?.chain_id || 84532) && c.testnet) || ch.chains.find(c => c.testnet))?.explorer || ''; } catch { return ''; } }
let _cats; const getCats = async () => (_cats ||= (await api('/v1/categories')).categories.reduce((a, k) => (a[k.id] = k.label, a), {}));
const catLabel = (su, id) => su.categories.find(k => k.id === id)?.label || 'No category';
PAGES['advertiser-signup'] = async m => {
  m.innerHTML = header('Advertiser sign-up', 'Create your advertiser account with a wallet or an email address. No API key. Then add a listing, prepay testnet USDC and launch a campaign.') + loading();
  const su = await api('/v1/advertisers/signup').catch(e => { m.querySelector('[aria-busy]')?.remove(); m.innerHTML += errorBox(e); return null; });
  if (!su) return;
  m.querySelector('[aria-busy]').remove();
  if (!SESSION) {   // step 1: email sign-in as Advertiser (wallet sign-in is retired)
    m.innerHTML += stepBar(1, SU_STEPS) + '<div class="card" style="max-width:560px"><h2>Step 1 · Sign in or create an account</h2><p class="sub">Use your email. Choose <b>Advertiser</b> on the sign-in page; that opens your advertiser dashboard and this sign-up.</p><a class="btn" href="signin.html?next=advertiser-signup.html">Sign in or create an account</a></div>';
    return;
  }
  if (!SESSION.advertiser_id && SESSION.kind === 'email') {   // email account: tick-box ToS, no wallet, no signature
    const ctx = { api, esc, loading, errorBox };
    m.innerHTML += stepBar(2, SU_STEPS) + '<div class="grid g2">' + emailTosCard(su, SESSION, ctx)
      + '<div class="card"><h2>What you get</h2><p class="sub">No API key to store or leak: every write is authorised by your email session (1 hour, sign in again any time). A wallet is only needed to prepay.</p><table><tr><td class="muted">Minimum prepay</td><td class="m">' + usdc(su.min_prepay_atomic, 3) + '</td></tr><tr><td class="muted">Listings per account</td><td class="m">' + su.max_listings + '</td></tr><tr><td class="muted">Payment</td><td class="m">x402, test USDC on Base Sepolia, signed by any wallet</td></tr></table></div></div>';
    $('#mk').onclick = () => createEmailAdvertiser(su, ctx);
    return;
  }
  if (!SESSION.advertiser_id) {
    m.innerHTML += stepBar(2, SU_STEPS) + `<div class="grid g2"><div class="card" id="acct"><h2>Step 2 · Create your advertiser account</h2>
      <p class="sub">Wallet <span class="mono">${esc(short(SESSION.address))}</span> will own the account. Accepting the terms is a signature (no transaction); it is stored with the account, and every prepay later binds the same terms into the payment itself.</p>
      <div class="field"><label>Account name (optional)</label><input name="name" id="aname" maxlength="60" placeholder="e.g. Harbour View Hotel"></div>
      <label class="row" style="font-weight:500"><input type="checkbox" id="atos" style="width:auto"> I accept the <a style="color:var(--blue)" target="_blank" rel="noopener" href="${esc(su.tos.url)}">Advertiser ToS v${esc(su.tos.version)}</a> (testnet, draft, no refunds).</label>
      <div class="hint mono">sha256 ${short(su.tos.sha256)}</div>
      <button class="btn mt" id="mk">Sign &amp; create account</button><div id="aout" class="mt"></div></div>
      <div class="card"><h2>What you get</h2><p class="sub">No API key to store or leak: every write is authorised by your wallet session (1 hour, sign in again any time).</p><table><tr><td class="muted">Minimum prepay</td><td class="m">${usdc(su.min_prepay_atomic, 3)}</td></tr><tr><td class="muted">Listings per account</td><td class="m">${su.max_listings}</td></tr><tr><td class="muted">Payment</td><td class="m">x402, test USDC on Base Sepolia</td></tr></table></div></div>`;
    $('#mk').onclick = async () => {
      const out = $('#aout'); if (!$('#atos').checked) { out.innerHTML = '<div class="note">Tick the box to accept the terms first.</div>'; return; }
      const w = await walletForAddress(SESSION.address); if (!w) { out.innerHTML = noWalletHtml(); return; }
      try {
        out.innerHTML = loading('Waiting for wallet…');
        const [addr] = await w.provider.request({ method: 'eth_requestAccounts' });
        if (addr.toLowerCase() !== SESSION.address.toLowerCase()) throw Object.assign(new Error(`Switch your wallet to ${short(SESSION.address)} (the signed-in wallet).`), { code: 'wrong_wallet' });
        const issued_at = new Date().toISOString();
        const message = su.message_template.replace('<wallet>', SESSION.address.toLowerCase()).replace('<ISO time>', issued_at);
        const signature = await w.provider.request({ method: 'personal_sign', params: [utf8hex(message), addr] });
        const r = await api('/v1/advertisers/signup', { method: 'POST', body: { name: $('#aname').value.trim() || undefined, tos_sha256: su.tos.sha256, issued_at, signature } });
        out.innerHTML = `<div class="note blue"><b>Account created</b> ${esc(r.advertiser_id)}.</div>`; setTimeout(() => location.reload(), 600);
      } catch (e) { out.innerHTML = e.code === 4001 ? '<div class="note">Signature cancelled.</div>' : errorBox(e, false); }
    };
    return;
  }
  // account exists: listing -> prepay -> campaign checklist
  const [me, camps, ex] = await Promise.all([api('/v1/advertisers/me'), api('/v1/advertisers/me/campaigns?all=1'), explorer()]);
  const rows = camps.campaigns, bal = me.balance_atomic, launched = rows.some(c => c.state === 'active' || c.state === 'paused' || c.state === 'paused_no_balance');
  const step = !rows.length ? 3 : bal < su.min_prepay_atomic && !launched ? 4 : 5;
  m.innerHTML += stepBar(step, SU_STEPS) + `<div class="grid g2"><div class="card" id="lcard"><h2>Step 3 · Add your listing</h2>
    <p class="sub">Add the website or page you want people to find: a hotel, a shop, a restaurant, a course, an app, any business. Pick the category that fits, so Botiny shows it for the right questions. We check the site is public, that its robots.txt allows us, and that the URL answers.</p>
    <form id="lf"><div class="field"><label>Website URL</label><input name="url" type="url" placeholder="https://your-business.com/" required></div>
    <div class="grid g2"><div class="field"><label>Name</label><input name="name" maxlength="120" placeholder="e.g. Harbour View Hotel (default: the page title)"></div><div class="field"><label>Category</label><select name="category" id="lcat" required><option value="">Choose a category…</option>${su.categories.map(k => `<option value="${esc(k.id)}">${esc(k.label)}</option>`).join('')}</select><div class="hint" id="lcat-h">Pick the industry your business is in, for example ${esc(su.categories[0].example)}.</div></div></div>
    <div class="field"><label>Description (10–500 chars)</label><textarea name="description" maxlength="500" rows="3" placeholder="What you offer, in plain words (default: the page's meta description)"></textarea></div>
    <div class="field"><label>Keywords (comma separated, up to 8, optional)</label><input name="tags" placeholder="e.g. seaside, family friendly, breakfast"></div>
    <button class="btn" id="la">Check &amp; add listing</button></form><div id="lout" class="mt"></div></div>
    <div><div class="card"><h2>Your account</h2><table><tr><td class="muted">Advertiser</td><td class="m">${esc(me.advertiser_id)}</td></tr><tr><td class="muted">Balance</td><td class="m">${usdc(bal, 4)}</td></tr><tr><td class="muted">Listings</td><td class="m">${rows.length} / ${su.max_listings}</td></tr></table>
    ${rows.length ? `<h2 class="mt">Your listings</h2>${rows.map(c => `<div class="row sp" style="margin:6px 0"><span><b>${esc(c.name)}</b> <span class="muted">· ${esc(catLabel(su, c.category))}</span><br><span class="muted mono" style="font-size:12px">${esc(c.address)}</span><br><select class="catsel" data-lid="${esc(c.listing_id)}" style="font-size:12px;padding:2px 4px;margin-top:4px" aria-label="Category of ${esc(c.name)}">${su.categories.map(k => `<option value="${esc(k.id)}" ${k.id === c.category ? 'selected' : ''}>${esc(k.label)}</option>`).join('')}</select> <button class="btn ghost sm catsave" data-lid="${esc(c.listing_id)}">Change category</button></span><span>${st(c.state)} <a class="btn ghost sm" href="campaign-new.html?lid=${encodeURIComponent(c.listing_id)}">Campaign</a></span></div>`).join('')}` : ''}
    <div class="row mt"><a class="btn ${step === 4 ? '' : 'ghost'}" href="topup.html">Step 4 · Prepay</a><a class="btn ${step === 5 ? '' : 'ghost'}" href="campaign-new.html${rows[0] ? '?lid=' + encodeURIComponent(rows[0].listing_id) : ''}">Step 5 · Campaign</a><a class="btn ghost" href="advertiser.html">Dashboard</a></div></div></div></div>`;
  const f = $('#lf');
  $('#lcat').onchange = e => { const k = su.categories.find(x => x.id === e.target.value); $('#lcat-h').textContent = k ? `${k.label}: for example ${k.example}.` : `Pick the industry your business is in, for example ${su.categories[0].example}.`; };
  f.onsubmit = async ev => {
    ev.preventDefault(); clearFieldErrors(f); const d = new FormData(f), out = $('#lout');
    const body = { url: d.get('url').trim(), category: d.get('category'), tags: d.get('tags').split(',').map(x => x.trim()).filter(Boolean) };
    if (d.get('name').trim()) body.name = d.get('name').trim(); if (d.get('description').trim()) body.description = d.get('description').trim();
    try { out.innerHTML = loading('Checking the URL (DNS, robots.txt, live fetch)…'); const r = await api('/v1/advertisers/me/listings', { method: 'POST', body });
      out.innerHTML = `<div class="note blue"><b>Listing added.</b> ${esc(r.name)} <span class="mono">${esc(r.listing_id)}</span> · robots.txt ${esc(r.robots)}.<div class="row mt"><a class="btn sm" href="topup.html">Prepay</a><a class="btn ghost sm" href="campaign-new.html?lid=${encodeURIComponent(r.listing_id)}">Set up campaign</a></div></div>`; }
    catch (e) { out.innerHTML = ''; if (!fieldError(f, e)) out.innerHTML = errorBox(e, false); }
  };
  document.querySelectorAll('.catsave').forEach(b => b.onclick = async () => {
    const lid = b.dataset.lid, sel = document.querySelector(`.catsel[data-lid="${lid}"]`), out = $('#lout');
    try { b.disabled = true; await api('/v1/advertisers/me/listings/' + encodeURIComponent(lid), { method: 'PUT', body: { category: sel.value } }); out.innerHTML = '<div class="note blue"><b>Category updated.</b> Your listing, bid and spend cap carry over to the new version.</div>'; setTimeout(() => location.reload(), 900); }
    catch (e) { b.disabled = false; out.innerHTML = errorBox(e, false); }
  });
  if (location.hash === '#listing') f.scrollIntoView();
};
PAGES.advertiser = async m => {
  m.innerHTML = header('Advertiser dashboard', 'Balance, impressions, clicks, spend and settled prepayments for your account.', '<a class="btn ghost" href="advertiser-signup.html">Add listing</a><a class="btn" href="topup.html">Prepay</a>') + loading();
  if (!needSession(m) || !needAdv(m)) return m.querySelector('[aria-busy]')?.remove();
  try {
    const [me, camps, ex, CAT_LABELS] = await Promise.all([api('/v1/advertisers/me'), api('/v1/advertisers/me/campaigns?all=1'), explorer(), getCats()]);
    m.querySelector('[aria-busy]').remove();
    const rows = camps.campaigns, K = camps.kpis, imp = rows.reduce((a, c) => a + c.impressions_30d, 0), spon = rows.reduce((a, c) => a + c.sponsored_impressions_30d, 0);
    m.innerHTML += `<div class="grid g4">${kpi('Balance', usdc(me.balance_atomic, 4), me.created_via === 'self_serve' ? (me.wallet ? 'self-serve · wallet ' + short(me.wallet) : 'self-serve · email account') : 'API-key account', 1)}${kpi('Impressions (30d)', num(imp), num(spon) + ' sponsored', 2)}${kpi('Clicks (30d)', num(K.clicks_30d), 'verified, tracked links', 3)}${kpi('Spend (30d)', usdc(K.spend_30d_atomic, 4), 'lifetime ' + usdc(me.spend_atomic, 4), 4)}</div>
    <div class="card mt"><div class="row sp"><h2>Campaigns</h2><a class="btn ghost sm" href="campaigns.html">Manage</a></div>${rows.length ? `<table><tr><th>Listing</th><th>Category</th><th>State</th><th>Bid</th><th>Impressions</th><th>Clicks</th><th>Spend (30d)</th><th>Cap</th></tr>${rows.map(c => `<tr><td><a href="campaign-detail.html?lid=${encodeURIComponent(c.listing_id)}"><b>${esc(c.name)}</b></a><div class="muted mono" style="font-size:11px">${esc(c.address)}</div></td><td>${esc(CAT_LABELS[c.category] || '—')}</td><td>${st(c.state)}</td><td class="m">${c.bid_atomic}</td><td class="m">${num(c.impressions_30d)}</td><td class="m">${num(c.clicks_30d)}</td><td class="m">${usdc(c.spend_30d_atomic, 4)}</td><td class="m">${c.spend_cap ? usdc(c.spend_cap.spend_cap_atomic, 4) + (c.spend_cap.reached_at ? ' · reached' : '') : '—'}</td></tr>`).join('')}</table>` : empty('No listings yet', 'Add a listing to start.', '<a class="btn" href="advertiser-signup.html#listing">Add a listing</a>')}</div>
    <div class="card mt"><h2>Ledger</h2>${me.ledger.length ? `<table><tr><th>When</th><th>Kind</th><th>Amount</th><th>Transaction</th></tr>${me.ledger.map(l => `<tr><td class="muted">${when(l.created_at)}</td><td>${esc(String(l.kind).replaceAll('_', ' '))}</td><td class="m">${l.delta_atomic >= 0 ? '+' : ''}${usdc(l.delta_atomic, 4)}</td><td class="m">${txLink(ex, l.settle_tx)}</td></tr>`).join('')}</table>` : '<p class="muted">No ledger entries yet.</p>'}</div>`;
    m.insertAdjacentHTML('beforeend', '<div class="card mt" id="apikey-card"></div>'); await mountApiKeyCard($('#apikey-card'), { api, esc, when, role: 'advertiser' });   // BE-18
  } catch (e) { m.querySelector('[aria-busy]')?.remove(); m.innerHTML += errorBox(e); }
};

// ---------- boot ----------
(async () => {
  if (MODE === 'sample') {   // fallback: keep the static mockup content, add a banner
    const t = document.querySelector('main.main') || document.querySelector('.auth .l');
    t?.insertAdjacentHTML('afterbegin', `<div class="note mb"><b>Sample data mode.</b> Nothing here comes from the API. <button class="btn sm" data-live>Switch to live API</button></div>`);
    return;
  }
  if (PAGE === 'signin') {
    addEventListener('hashchange', () => { if (emailLinkInHash()) location.reload(); });   // a link opened in the tab that already shows sign-in
    const link = takeEmailLink();   // #verify= / #reset= from the emailed link (stripped from the URL at once)
    if (link) {
      const l = $('#signin-copy') || $('.auth .l > div:last-of-type'), r = $('#signin-preview') || $('.auth .r > div:last-of-type');
      renderEmailLink(l, r, link, { ...emailCtx(s => afterSignIn(s)), roleHtml: roleChooser, getRole: chosenRole, needRole, wireRole: wireRoleChooser }); return;
    }
    try { await loadSession(); } catch (e) { console.error(e); }
    if (SESSION) { location.replace(homeFor(SESSION)); return; }
    return PAGES.signin().catch(e => console.error(e));
  }
  const m = main();
  try { await loadSession(); } catch (e) { m.innerHTML = errorBox(e); return; }
  if (!roleGuard(m)) return;
  try { await PAGES[PAGE]?.(m); } catch (e) { console.error(e); m.innerHTML += errorBox(e); }
  try { await WB_HOOKS[PAGE]?.(m); } catch (e) { console.error(e); }
  walletBanner(m).catch(e => console.error(e));
})();

// ---------- workbench (test agents, publisher activity, trends, reach) ----------
const wbCtx = () => ({ api, esc, when, loading, errorBox, header, role: sessRole(SESSION) === 'advertiser' ? 'advertiser' : 'publisher' });
const slot = (m, where, id, pos = 'afterend') => { const t = typeof where === 'string' ? m.querySelector(where) : where; const html = '<div id="' + id + '" class="mt"></div>'; if (t) t.insertAdjacentHTML(pos, html); else m.insertAdjacentHTML('beforeend', html); return document.getElementById(id); };
PAGES['test-agent'] = async m => {
  m.innerHTML = '';
  if (!needSession(m)) return;
  if (sessRole(SESSION) === 'advertiser' && !isAdv()) return needAdv(m);
  await renderTestAgentPage(m, wbCtx());
};
const WB_HOOKS = {
  overview: async m => { if (SESSION && sessRole(SESSION) !== 'advertiser') await mountPublisherActivity(slot(m, '.grid', 'wb-pub'), wbCtx()); },
  agents: async m => { if (SESSION && sessRole(SESSION) !== 'advertiser') await mountPublisherActivity(slot(m, '.top', 'wb-pub'), wbCtx()); },
  advertiser: async m => { if (!isAdv()) return; const r = slot(m, '.grid.g4', 'wb-reach'); const t = slot(m, r, 'wb-trend'); await Promise.all([mountReach(r, wbCtx()), mountTrending(t, wbCtx())]); },
  campaigns: async m => { if (!isAdv()) return; const r = slot(m, '.top', 'wb-reach'); const t = slot(m, null, 'wb-trend'); await Promise.all([mountReach(r, wbCtx()), mountTrending(t, wbCtx())]); },
  'campaign-new': async m => {
    if (!isAdv() || !m.querySelector('#cf')) return;
    const [r, CATS] = await Promise.all([api('/v1/advertisers/me/campaigns?all=1'), getCats()]);
    mountAudienceEstimate(slot(m, m.querySelector('#cf').closest('.grid') || '#cf', 'wb-aud'), wbCtx(), r.campaigns, CATS);
  },
};
