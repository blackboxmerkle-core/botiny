// Botiny portal: browser-wallet discovery (EIP-6963, with a window.ethereum fallback) shared by sign-in,
// advertiser sign-up and top-up. Plain ES module, no dependencies.
const found = new Map();            // uuid -> { uuid, name, icon, rdns, provider }
const subs = new Set();
const SS = 'botiny.wallet';
const imgOk = s => typeof s === 'string' && /^data:image\/(png|svg\+xml|jpeg|webp|gif);/i.test(s) && s.length < 200000;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const notify = () => subs.forEach(f => { try { f(listWallets()); } catch (e) { console.error(e); } });

function onAnnounce(ev) {
  const d = ev?.detail; if (!d?.info?.uuid || typeof d?.provider?.request !== 'function') return;
  const i = d.info;
  for (const k of [...found.keys()]) if (k.startsWith('legacy:')) found.delete(k);   // real announcements replace the guess
  found.set(String(i.uuid), { uuid: String(i.uuid), name: String(i.name || 'Browser wallet').slice(0, 40), icon: imgOk(i.icon) ? i.icon : '', rdns: String(i.rdns || ''), provider: d.provider });
  notify();
}
function legacy() {   // wallets that only set window.ethereum (no EIP-6963). Used only when nothing announced itself.
  if ([...found.keys()].some(k => !k.startsWith('legacy:'))) return;
  const e = window.ethereum; if (!e || typeof e.request !== 'function') return;
  const list = Array.isArray(e.providers) && e.providers.length ? e.providers : [e];
  let changed = false;
  list.forEach((p, n) => {
    const id = 'legacy:' + n; if (found.get(id)?.provider === p) return;
    const name = p.isRabby ? 'Rabby' : p.isCoinbaseWallet ? 'Coinbase Wallet' : p.isMetaMask ? 'MetaMask' : p.isTrust ? 'Trust Wallet' : 'Browser wallet';
    found.set(id, { uuid: id, name, icon: '', rdns: '', provider: p }); changed = true;
  });
  if (changed) notify();
}
window.addEventListener('eip6963:announceProvider', onAnnounce);
window.addEventListener('ethereum#initialized', legacy);
const ask = () => window.dispatchEvent(new Event('eip6963:requestProvider'));
ask();
// Extensions can inject late: ask again and re-check window.ethereum a few times.
[150, 600, 1500, 3500].forEach(ms => setTimeout(() => { ask(); legacy(); }, ms));

export const listWallets = () => [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
export const onWallets = f => { subs.add(f); return () => subs.delete(f); };
export const isMobile = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
export const rememberWallet = w => { try { sessionStorage.setItem(SS, w.uuid); } catch { } };
export const rememberedWallet = () => { try { return found.get(sessionStorage.getItem(SS) || '') || null; } catch { return null; } };
/** Resolves once discovery has had a short moment (wallets announce within a few ms of the request). */
export const discover = (ms = 350) => { ask(); legacy(); return new Promise(r => setTimeout(() => { legacy(); r(listWallets()); }, ms)); };

/** The wallet that holds this address (no prompt: eth_accounts), else the remembered one, else the first found. */
export async function walletForAddress(address) {
  const ws = listWallets(); if (!ws.length) return null;
  const want = String(address || '').toLowerCase();
  if (want) for (const w of ws) { try { const a = await w.provider.request({ method: 'eth_accounts' }); if ((a || []).some(x => String(x).toLowerCase() === want)) return w; } catch { } }
  return rememberedWallet() || ws[0];
}

/** Email is added by the email sign-up flow: it puts an element with data-email-signin on the page. */
export const emailEnabled = () => !!document.querySelector('[data-email-signin]');
const emailLine = () => 'You are signed in with email, so you can still open your dashboard: it shows data for the wallet stored on your account.';

/** Plain explanation shown when no wallet is found. */
export function noWalletHtml() {
  const here = location.host + location.pathname + location.search;
  const mobile = isMobile();
  return '<div class="note red" role="alert" id="no-wallet"><b>No wallet detected.</b> ' + (mobile
    ? 'Phone browsers usually have no wallet extension, so there is nothing to sign with here. Open this page inside your wallet app (its built-in browser), or use a desktop browser with a wallet extension such as MetaMask, Rabby or Coinbase Wallet.'
    + '<div class="row mt" style="gap:14px;flex-wrap:wrap"><a style="color:var(--blue);font-weight:600" href="https://metamask.app.link/dapp/' + esc(here) + '">Open in MetaMask</a><a style="color:var(--blue);font-weight:600" href="https://go.cb-w.com/dapp?cb_url=' + encodeURIComponent(location.href) + '">Open in Coinbase Wallet</a></div>'
    : 'Install a browser wallet extension (MetaMask, Rabby or Coinbase Wallet), then reload this page.')
    + ' Nothing was signed.<div class="mt" data-email-hint>' + emailLine() + '</div></div>';
}

/** Draw the wallet buttons into el and call pick(wallet) on click. Redraws as late wallets announce themselves. */
export function renderWalletList(el, pick) {
  let settled = false;
  const draw = ws => {
    if (!ws.length) { el.innerHTML = settled ? noWalletHtml() : '<p class="muted" id="wallet-wait">Looking for browser wallets…</p>'; return; }
    el.innerHTML = ws.map(w => '<button type="button" class="wallet" data-wallet-id="' + esc(w.uuid) + '">' + (w.icon ? '<img src="' + esc(w.icon) + '" alt="" width="28" height="28" style="border-radius:8px">' : '<div class="dot" style="background:var(--blue)"></div>') + esc(w.name) + '<span>browser wallet</span></button>').join('');
  };
  draw(listWallets());
  setTimeout(() => { settled = true; draw(listWallets()); }, 1200);
  el.onclick = e => { const b = e.target.closest('[data-wallet-id]'); if (!b) return; const w = found.get(b.dataset.walletId); if (w) pick(w); };
  const off = onWallets(draw);
  return { draw, off };
}

// ---------- BE-17: the one wallet stored against an email account ----------
const FOR = 'botiny.wallet.for.';   // localStorage: which wallet app (rdns/name) holds a stored address, so a later sign-in tries it first
export function rememberWalletFor(address, w) { try { localStorage.setItem(FOR + String(address).toLowerCase(), JSON.stringify({ rdns: w.rdns || '', name: w.name || '' })); } catch { } rememberWallet(w); }
function hintedWallet(address) {
  let h = null; try { h = JSON.parse(localStorage.getItem(FOR + String(address).toLowerCase()) || 'null'); } catch { }
  const ws = listWallets(); if (!h) return null;
  return ws.find(w => h.rdns && w.rdns === h.rdns) || ws.find(w => h.name && w.name === h.name) || null;
}
/** Is the stored wallet connected in this browser? Never changes anything on the server.
 *  prompt=false: silent (eth_accounts only). prompt=true: if not already exposed, ask the wallet app that held it last time (or the
 *  only wallet found) to connect. Result state: 'match' | 'mismatch' (address = what the browser wallet offers) | 'not_connected'
 *  | 'no_wallet' (no extension) | 'cancelled' | 'choose' (several wallets, none known). */
export async function checkStoredWallet(stored, { prompt = false } = {}) {
  const want = String(stored || '').toLowerCase();
  let ws = listWallets(); if (!ws.length) ws = await discover(prompt ? 900 : 500);
  if (!ws.length) return { state: 'no_wallet' };
  let offered = null;
  for (const w of ws) {
    try { const a = ((await w.provider.request({ method: 'eth_accounts' })) || []).map(x => String(x).toLowerCase());
      if (a.includes(want)) { rememberWallet(w); return { state: 'match', wallet: w, address: want }; }
      if (a.length && !offered) offered = { wallet: w, address: a[0] };
    } catch { }
  }
  if (!prompt) return offered ? { state: 'mismatch', ...offered } : { state: 'not_connected' };
  const w = hintedWallet(want) || rememberedWallet() || (ws.length === 1 ? ws[0] : null);
  if (!w) return offered ? { state: 'mismatch', ...offered } : { state: 'choose' };
  return connectAndCompare(w, want);
}
export async function connectAndCompare(w, want) {
  try {
    const [a] = (await w.provider.request({ method: 'eth_requestAccounts' })) || [];
    if (!a) return { state: 'not_connected' };
    const got = String(a).toLowerCase();
    if (got === want) { rememberWalletFor(want, w); return { state: 'match', wallet: w, address: got }; }
    return { state: 'mismatch', wallet: w, address: got };
  } catch (e) { return { state: e?.code === 4001 ? 'cancelled' : 'not_connected', error: e?.message }; }
}
