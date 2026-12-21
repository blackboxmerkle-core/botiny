// Botiny portal: email sign-up / sign-in UI, the only way to sign in (BE-17). Plain ES module.
// ctx = { api, esc, loading, errorBox, done(session), getRole(), needRole() }; link pages also get roleHtml(pre) and wireRole().
// Every sign-in sends the role chosen on the page ('advertiser' | 'publisher'); nothing is defaulted. The confirmation / reset links are NEVER shown here: the server emails them
// (or, in preview/test mode with no mail sender, the sign-up answer carries the token and the form offers a one-click confirm).
const NEXT_KEY = 'botiny.email.next', ROLE_KEY = 'botiny.email.role';
const ERR = {
  bad_credentials: 'Email or password is incorrect.',
  email_unverified: 'Confirm your email first: open the link we sent. If you can\'t find it, create the account again with the same email and password to get a new link.',
  weak_password: null, validation: null,
  password_mismatch: 'That is not the password you chose when this link was requested. Try again.',
  token_invalid: 'This link has expired or was already used. Create the account again, or use "Forgot password", to get a new one.',
  email_disabled: 'Email sign-up is not switched on for this server.',
  rate_limited: 'Too many attempts. Wait a few minutes and try again.',
  csrf: 'The request was blocked. Reload the page and try again.',
  role_required: 'Choose Advertiser or Publisher first.'
};
const nextPage = () => { const p = new URLSearchParams(location.search).get('next'); return /^[a-z-]+\.html$/.test(p || '') ? p : null; };
export const emailLinkInHash = () => { const m = /^#(verify|reset)=([A-Za-z0-9_-]{20,80})$/.exec(location.hash); return m ? { kind: m[1], token: m[2] } : null; };
export function takeEmailLink() { const l = emailLinkInHash(); if (l) history.replaceState(null, '', location.pathname + location.search); return l; }   // strip the token from the URL at once
export const redirectAfterEmail = s => {
  let nx = nextPage(); try { const k = localStorage.getItem(NEXT_KEY); if (!nx && /^[a-z-]+\.html$/.test(k || '')) nx = k; localStorage.removeItem(NEXT_KEY); } catch { }
  return nx || (s.advertiser_id ? 'advertiser.html' : 'overview.html');
};
const fieldErr = (form, e, ctx) => {
  form.querySelectorAll('.ferr').forEach(x => x.remove());
  const known = ERR[e.code]; const msg = known || e.message || 'Something went wrong.';
  const f = e.body?.field && form.querySelector('[name="' + e.body.field + '"]');
  if (f) { f.setAttribute('aria-invalid', 'true'); f.insertAdjacentHTML('afterend', '<div class="ferr hint" style="color:var(--red)">' + ctx.esc(msg) + '</div>'); return ''; }
  return '<div class="note red" role="alert">' + ctx.esc(msg) + (e.retryAfter ? ' Try again in ' + ctx.esc(e.retryAfter) + ' s.' : '') + '</div>';
};
const pwField = (name, label, id, hint = '') => '<div class="field"><label for="' + id + '">' + label + '</label><input id="' + id + '" name="' + name + '" type="password" autocomplete="' + (name === 'password' ? 'current-password' : 'new-password') + '" required maxlength="200">' + (hint ? '<div class="hint">' + hint + '</div>' : '') + '</div>';

/** Draws the email card into slot (an element with data-email-slot). Returns the config, or null when email is off. */
export async function mountEmail(slot, ctx, { startedFrom = null } = {}) {
  let cfg = null;
  try { cfg = await ctx.api('/v1/auth/email/config'); } catch { cfg = null; }
  if (!cfg || !cfg.enabled) {
    slot.removeAttribute('data-email-signin'); slot.className = 'muted mt'; slot.style.fontSize = '13px';
    slot.innerHTML = '<div class="note red" role="alert">Email sign-in is not switched on for this server, so nobody can sign in here yet. Ask the operator to configure an email sender (or test mode).</div>';
    return null;
  }
  slot.setAttribute('data-email-signin', ''); slot.className = 'card mt'; slot.style.cssText = 'padding:16px';
  const test = cfg.test_mode ? '<div class="note" role="status" data-email-test><b>Preview mode: no email is sent.</b> Create an account, then confirm it right here with one click (testnet preview only).</div>' : '';
  slot.innerHTML = '<h2 style="margin:0 0 4px">Email</h2><p class="sub" style="margin:0 0 10px">Email and password. We email you a link once to confirm the address. After you sign in you connect your wallet once; it is stored against this email.</p>' + test
    + '<div class="chips mb mt" id="em-tabs" role="tablist"><span class="chip on" role="tab" data-tab="login">Sign in</span><span class="chip" role="tab" data-tab="signup">Create account</span><span class="chip" role="tab" data-tab="forgot">Forgot password</span></div>'
    + '<div id="em-body"></div>';
  const body = slot.querySelector('#em-body'), tabs = slot.querySelectorAll('#em-tabs .chip');
  const emailField = '<div class="field"><label for="em-email">Email</label><input id="em-email" name="email" type="email" autocomplete="email" required maxlength="254"></div>';
  const view = {
    login: () => '<form id="em-form" novalidate>' + emailField + pwField('password', 'Password', 'em-pw') + '<button class="btn" type="submit">Sign in</button><div id="em-out" class="mt" aria-live="polite"></div></form>',
    signup: () => '<form id="em-form" novalidate>' + emailField + pwField('password', 'Choose a password', 'em-pw', 'At least ' + cfg.password_min + ' characters. You will type it again when you confirm the email.') + '<button class="btn" type="submit">Create account</button><div id="em-out" class="mt" aria-live="polite"></div></form>',
    forgot: () => '<form id="em-form" novalidate>' + emailField + '<button class="btn" type="submit">Email me a reset link</button><div id="em-out" class="mt" aria-live="polite"></div></form>'
  };
  const sent = (out, text) => { out.innerHTML = '<div class="note blue" role="status"><b>Check your inbox.</b> ' + text + (cfg.test_mode ? ' <b>Test mode: no email was actually sent.</b>' : '') + '</div>'; };
  const show = name => {
    tabs.forEach(t => t.classList.toggle('on', t.dataset.tab === name)); body.innerHTML = view[name]();
    const form = body.querySelector('#em-form'), out = body.querySelector('#em-out');
    if (name === 'signup') body.querySelector('#em-pw').setAttribute('autocomplete', 'new-password');
    form.onsubmit = async ev => {
      ev.preventDefault(); const d = new FormData(form), email = String(d.get('email') || '').trim(), password = String(d.get('password') || '');
      form.querySelectorAll('.ferr').forEach(x => x.remove()); const btn = form.querySelector('button'); btn.disabled = true; out.innerHTML = ctx.loading('Working…');
      try {
        if (name === 'login') {
          const role = ctx.getRole?.(); if (!role) { out.innerHTML = '<div class="note red" role="alert">Choose <b>Advertiser</b> or <b>Publisher</b> above, then sign in.</div>'; ctx.needRole?.(); btn.disabled = false; return; }
          const s = await ctx.api('/v1/auth/email/login', { method: 'POST', body: { email, password, role } }); sessionStorage.setItem('botiny.bts', s.session_token); out.innerHTML = ctx.loading('Signed in…'); ctx.done(s); return; }
        if (name === 'signup') {
          const r = await ctx.api('/v1/auth/email/signup', { method: 'POST', body: { email, password } });
          if (startedFrom) try { localStorage.setItem(NEXT_KEY, startedFrom); } catch { }
          try { const r0 = ctx.getRole?.(); if (r0) localStorage.setItem(ROLE_KEY, r0); else localStorage.removeItem(ROLE_KEY); } catch { }   // shown (not silently used) on the confirm-link page
          if (r && r.preview_confirm && r.preview_confirm.token) {   // preview / test mode only: no email can be sent, so confirm right here
            out.innerHTML = '<div class="note blue" role="status" data-preview-confirm><b>Preview mode: no email is sent on this testnet server.</b> Your account is ready to confirm. Choose <b>Advertiser</b> or <b>Publisher</b> above, then confirm to open your dashboard.</div><button class="btn mt" type="button" id="em-preview-confirm">Confirm account now (preview mode)</button><div id="em-pc-out" class="mt"></div>';
            btn.disabled = false;
            out.querySelector('#em-preview-confirm').onclick = async ev => {
              const pc = out.querySelector('#em-pc-out'), role = ctx.getRole?.();
              if (!role) { pc.innerHTML = '<div class="note red" role="alert">Choose <b>Advertiser</b> or <b>Publisher</b> above first.</div>'; ctx.needRole?.(); return; }
              ev.target.disabled = true; pc.innerHTML = ctx.loading('Confirming…');
              try { const s = await ctx.api('/v1/auth/email/verify', { method: 'POST', body: { token: r.preview_confirm.token, password, role } }); try { localStorage.removeItem(ROLE_KEY); } catch { } sessionStorage.setItem('botiny.bts', s.session_token); pc.innerHTML = ctx.loading('Confirmed. Opening your dashboard…'); ctx.done(s); }
              catch (e) { ev.target.disabled = false; pc.innerHTML = fieldErr(form, e, ctx) || ''; }
            };
            return;
          }
          sent(out, 'If the address can be used, we sent a link to confirm it. Open it in this browser and type your password again to finish. It works once and lasts 24 hours.'); form.reset(); btn.disabled = false; return;
        }
        await ctx.api('/v1/auth/email/reset/request', { method: 'POST', body: { email } });
        sent(out, 'If that address has an account, we sent a link to choose a new password. It works once and lasts 30 minutes.'); form.reset();
      } catch (e) { out.innerHTML = fieldErr(form, e, ctx); }
      btn.disabled = false;
    };
  };
  tabs.forEach(t => t.onclick = () => show(t.dataset.tab));
  show('login');
  return cfg;
}

const remembered = () => { try { const r = localStorage.getItem(ROLE_KEY); return r === 'advertiser' || r === 'publisher' ? r : null; } catch { return null; } };
/** Full-page handling of #verify= / #reset= links: replaces the sign-in copy (left) and clears the preview (right). */
export function renderEmailLink(left, right, link, ctx) {
  if (right) right.innerHTML = '';
  const isVerify = link.kind === 'verify';
  left.innerHTML = '<span class="net">testnet · base-sepolia</span><h1 style="font-size:30px;margin:14px 0 8px">' + (isVerify ? 'Confirm your email' : 'Choose a new password') + '</h1>'
    + '<p class="sub mb">' + (isVerify ? 'Type the password you chose when you created the account. This keeps anyone else from using your address.' : 'Pick a new password. You will be signed out everywhere else.') + '</p>'
    + '<form id="em-link-form" novalidate>' + (ctx.roleHtml ? ctx.roleHtml(remembered()) : '') + (isVerify ? pwField('password', 'Your password', 'lk-pw') : pwField('password', 'New password', 'lk-pw', 'At least 10 characters.') + pwField('confirm', 'New password again', 'lk-pw2'))
    + '<button class="btn" type="submit">' + (isVerify ? 'Confirm and sign in' : 'Set password and sign in') + '</button><div id="em-out" class="mt" aria-live="polite"></div></form>'
    + '<p class="muted mt" style="font-size:13px"><a href="signin.html" style="color:var(--blue)">Back to sign in</a></p>';
  const form = left.querySelector('#em-link-form'), out = left.querySelector('#em-out');
  ctx.wireRole?.();
  if (!isVerify) form.querySelector('#lk-pw').setAttribute('autocomplete', 'new-password');
  form.onsubmit = async ev => {
    ev.preventDefault(); const d = new FormData(form), password = String(d.get('password') || ''); form.querySelectorAll('.ferr').forEach(x => x.remove());
    if (!isVerify && password !== String(d.get('confirm') || '')) { out.innerHTML = '<div class="note red" role="alert">The two passwords are different.</div>'; return; }
    const role = ctx.getRole?.(); if (!role) { out.innerHTML = '<div class="note red" role="alert">Choose <b>Advertiser</b> or <b>Publisher</b> first.</div>'; ctx.needRole?.(); return; }
    const btn = form.querySelector('button[type="submit"]'); btn.disabled = true; out.innerHTML = ctx.loading('Working…');
    try {
      const s = await ctx.api(isVerify ? '/v1/auth/email/verify' : '/v1/auth/email/reset', { method: 'POST', body: { token: link.token, password, role } });
      try { localStorage.removeItem(ROLE_KEY); } catch { }
      sessionStorage.setItem('botiny.bts', s.session_token); out.innerHTML = ctx.loading('Signed in…'); ctx.done(s);
    } catch (e) {
      out.innerHTML = fieldErr(form, e, ctx); btn.disabled = false;
      if (e.code === 'token_invalid') { form.querySelectorAll('input,button').forEach(x => x.disabled = true); }   // dead link: nothing left to retry
    }
  };
}

/** Advertiser sign-up step 2 for an email session: tick box, no wallet and no signature. */
export function emailTosCard(su, S, ctx) {
  return '<div class="card" id="acct"><h2>Step 2 · Create your advertiser account</h2>'
    + '<p class="sub">Account <b>' + ctx.esc(S.email || '') + '</b> will own it. Accepting the terms is a tick box and a button, recorded against your confirmed email account. Every prepay later binds the same terms into the payment itself, signed by the wallet that pays.</p>'
    + '<div class="field"><label>Account name (optional)</label><input name="name" id="aname" maxlength="60" placeholder="e.g. Harbour View Hotel"></div>'
    + '<label class="row" style="font-weight:500"><input type="checkbox" id="atos" style="width:auto"> I accept the <a style="color:var(--blue)" target="_blank" rel="noopener" href="' + ctx.esc(su.tos.url) + '">Advertiser ToS v' + ctx.esc(su.tos.version) + '</a> (testnet, draft, no refunds).</label>'
    + '<div class="hint mono">sha256 ' + ctx.esc(String(su.tos.sha256).slice(0, 10)) + '…' + ctx.esc(String(su.tos.sha256).slice(-4)) + '</div>'
    + '<button class="btn mt" id="mk">Accept &amp; create account</button><div id="aout" class="mt"></div></div>';
}
export async function createEmailAdvertiser(su, ctx) {
  const out = document.querySelector('#aout');
  if (!document.querySelector('#atos').checked) { out.innerHTML = '<div class="note" role="alert">Tick the box to accept the terms first.</div>'; return; }
  try {
    out.innerHTML = ctx.loading('Creating account…');
    const r = await ctx.api('/v1/advertisers/signup', { method: 'POST', body: { name: document.querySelector('#aname').value.trim() || undefined, tos_sha256: su.tos.sha256, accept_tos: true } });
    out.innerHTML = '<div class="note blue"><b>Account created</b> ' + ctx.esc(r.advertiser_id) + '.</div>'; setTimeout(() => location.reload(), 600);
  } catch (e) { out.innerHTML = e.code === 'tos_stale' ? '<div class="note red" role="alert">The terms changed. Reload the page to read the new version.</div>' : e.code === 'email_unverified' ? '<div class="note red" role="alert">Confirm your email first.</div>' : ctx.errorBox(e, false); }
}
export const PREPAY_NOTE = '<div class="note blue mb" id="prepay-email-note"><b>You signed in with email.</b> To prepay you sign a testnet USDC payment with any wallet that holds test USDC. It does not have to be linked to your account, and nothing is charged until you sign. Advertisers receive no payouts.</div>';
