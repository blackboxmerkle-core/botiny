// BE-18: the user's single API key card (dashboard). One key per user; its role follows the role the user signed in as:
// Advertiser key -> advertiser API, Publisher key -> publisher API (and the key the user's agents send as X-Botiny-Key).
// The key is shown once at creation; Botiny stores only a hash.
const LABEL = { advertiser: 'Advertiser', publisher: 'Publisher' };
const UNLOCK = {
  advertiser: 'Opens the advertiser API (<code>/v1/advertisers/me/…</code>: listings, bids, campaigns, top-up). Send <code>Authorization: Bearer &lt;key&gt;</code>.',
  publisher: 'Opens the publisher API (<code>/v1/agents/me/…</code>: your agents, stats, earnings) with <code>Authorization: Bearer &lt;key&gt;</code>. Your agents send it as <code>X-Botiny-Key</code> on every search, beside their x402 payment or search-credit key.',
};
export async function mountApiKeyCard(el, { api, esc, when, role: fixedRole = null }) {
  if (!el) return;
  let shown = null, choice = fixedRole;
  const render = async () => {
    let st;
    try { st = await api('/v1/me/api-key'); } catch (e) { el.innerHTML = '<h2>API key</h2><p class="muted">' + esc(e.message) + '</p>'; return; }
    const roles = st.roles || [], k = st.key;
    if (!choice) choice = k?.role && roles.includes(k.role) ? k.role : roles.length === 1 ? roles[0] : null;
    const pill = r => '<span class="st s-' + (r === 'advertiser' ? 'blue' : 'green') + '">' + LABEL[r] + '</span>';
    let h = '<div class="row sp"><h2>API key</h2>' + (k ? pill(k.role) : '') + '</div>';
    if (shown) h += '<div class="note mb" data-testid="apikey-once"><b>Copy your ' + LABEL[shown.key.role] + ' API key now.</b> It is shown only once; Botiny keeps only a hash.' + (shown.replaced_previous ? ' Your previous key stopped working.' : '')
      + '<div class="row" style="gap:8px;margin-top:8px"><input class="m" readonly value="' + esc(shown.api_key) + '" style="flex:1;min-width:0;padding:8px;border:1px solid var(--line);border-radius:8px" data-key><button class="btn sm" data-copy>Copy</button></div></div>';
    if (k) h += '<table><tr><td class="muted">Key</td><td class="m">' + esc(k.key_hint) + '</td></tr><tr><td class="muted">Created</td><td>' + when(k.created_at) + '</td></tr><tr><td class="muted">Last used</td><td>' + (k.last_used_at ? when(k.last_used_at) : 'never') + ' · ' + Number(k.calls || 0).toLocaleString('en-GB') + ' uses</td></tr></table>'
      + '<p class="muted" style="margin-top:8px">' + UNLOCK[k.role] + '</p>';
    else h += '<p class="muted">You have no API key yet. You get one key: generating a new one replaces the old one.</p>';
    const pick = !fixedRole && roles.length > 1;
    if (pick) h += '<div class="row" style="gap:12px;margin:8px 0"><span class="muted">Key for</span>' + roles.map(r => '<label><input type="radio" name="apikey-role" value="' + r + '"' + (choice === r ? ' checked' : '') + '> ' + LABEL[r] + '</label>').join('') + '</div>';
    else if (!k && choice) h += '<p class="muted">' + UNLOCK[choice] + '</p>';
    if (!roles.length) h += '<p class="muted">Sign in as an Advertiser or a Publisher to get a key.</p>';
    else h += '<div class="row" style="gap:8px;margin-top:8px"><button class="btn" data-gen>' + (k ? 'Regenerate key' : 'Generate API key') + '</button>' + (k ? '<button class="btn ghost" data-revoke>Revoke</button>' : '') + '</div>';
    if (st.agent_key_required && (choice === 'publisher' || k?.role === 'publisher')) h += '<p class="muted" style="margin-top:8px">Agent searches currently <b>require</b> a publisher key.</p>';
    el.innerHTML = h;
    el.querySelectorAll('input[name=apikey-role]').forEach(i => i.addEventListener('change', () => { choice = i.value; }));
    el.querySelector('[data-copy]')?.addEventListener('click', async ev => { const v = el.querySelector('[data-key]').value; try { await navigator.clipboard.writeText(v); ev.target.textContent = 'Copied'; } catch { el.querySelector('[data-key]').select(); } });
    el.querySelector('[data-gen]')?.addEventListener('click', async () => {
      if (pick && !choice) return alert('Choose Advertiser or Publisher first.');
      if (k && !confirm('Generate a new key? Your current key (' + k.key_hint + ') stops working immediately.')) return;
      try { shown = await api('/v1/me/api-key', { method: 'POST', body: choice ? { role: choice } : {} }); await render(); }
      catch (e) { alert(e.message + (e.code ? ' (' + e.code + ')' : '')); }
    });
    el.querySelector('[data-revoke]')?.addEventListener('click', async () => {
      if (!confirm('Revoke your API key (' + k.key_hint + ')? Anything using it stops working.')) return;
      try { await api('/v1/me/api-key', { method: 'DELETE' }); shown = null; await render(); } catch (e) { alert(e.message); }
    });
  };
  await render();
}
