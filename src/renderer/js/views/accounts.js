import { state, on, api, set, navigate } from '../store.js';
import { icon } from '../icons.js';
import { esc, avatar, toast, errorToast, confirmDialog, copyText } from '../ui.js';

const VALID = /^[A-Za-z0-9_]{3,16}$/;

export function render(root) {
  let signingIn = false;
  const busy = new Set();

  function accountCard(a, selected) {
    const isSel = a.id === selected;
    const type =
      a.type === 'microsoft'
        ? `<span class="badge info">${icon('shield')}Microsoft</span>`
        : `<span class="badge dev">${icon('code')}Offline</span>`;
    const warn = a.needsReauth
      ? `<span class="badge danger" title="The sign-in expired">${icon('alert')}Sign in again</span>`
      : a.type === 'offline' && !a.standardName
        ? `<span class="badge warn" title="Names outside A-Z, 0-9 and _ (3–16 chars) may be rejected by servers">${icon('alert')}Non-standard name</span>`
        : '';
    return `<div class="acct ${isSel ? 'active' : ''}" data-acc="${esc(a.id)}">
      ${avatar(a, 'lg')}
      <div class="meta">
        <div class="name ellipsis selectable">${esc(a.username)}</div>
        <div class="row wrap" style="gap:6px;margin-top:5px">${type}${isSel ? `<span class="badge accent">${icon('check')}Active</span>` : ''}${warn}</div>
      </div>
      <div class="row" style="gap:4px">
        ${!isSel ? `<button class="btn sm" data-use="${esc(a.id)}">Use</button>` : ''}
        ${a.type === 'microsoft' ? `<button class="btn ghost icon sm" data-refresh="${esc(a.id)}" title="${a.needsReauth ? 'Sign in again' : 'Refresh sign-in'}" ${busy.has(a.id) ? 'disabled' : ''}>${busy.has(a.id) ? '<span class="spinner"></span>' : icon('refresh')}</button>` : ''}
        <button class="btn ghost icon sm" data-copy-uuid="${esc(a.uuid)}" title="Copy UUID">${icon('copy')}</button>
        <button class="btn ghost icon sm" data-remove="${esc(a.id)}" title="Remove">${icon('trash')}</button>
      </div>
    </div>`;
  }

  function paint() {
    const { accounts, selected } = state.accounts;
    const dev = !!(state.settings && state.settings.developerMode);
    const ms = accounts.filter((a) => a.type === 'microsoft');
    const off = accounts.filter((a) => a.type === 'offline');
    const effectiveSel = accounts.some((a) => a.id === selected) ? selected : accounts[0] && accounts[0].id;
    const keepName = root.querySelector('#offline-name');
    const typed = keepName ? keepName.value : '';
    const hadFocus = keepName && document.activeElement === keepName;

    root.innerHTML = `
      <div class="page-head"><div><h1>Accounts</h1><p>Choose who you play as. Your sign-in tokens are encrypted on this computer.</p></div></div>

      <div class="section-title"><h2>Your accounts</h2></div>
      ${
        accounts.length
          ? `<div class="acct-list" style="margin-bottom:28px">${[...ms, ...off].map((a) => accountCard(a, effectiveSel)).join('')}</div>`
          : `<div class="empty" style="margin-bottom:28px">${icon('users')}<h3>No accounts yet</h3><p>Sign in with Microsoft to play${dev ? ', or add an offline account below for testing' : ''}.</p></div>`
      }

      <div class="section-title"><h2>Add an account</h2></div>
      <div class="add-acct">
        <div class="add-card">
          <div class="ai" style="background:var(--surface-3)"><div class="ms-logo"><i></i><i></i><i></i><i></i></div></div>
          <div class="grow">
            <div style="font-weight:700;font-size:15px">Microsoft account</div>
            <p class="small muted" style="margin:4px 0 12px">Sign in with the Microsoft account that owns Minecraft: Java Edition. Required for online servers and Realms.</p>
            <button class="btn primary" data-ms ${signingIn ? 'disabled' : ''}>${signingIn ? '<span class="spinner"></span>Waiting for sign-in…' : `${icon('key')}Sign in with Microsoft`}</button>
          </div>
        </div>
        ${
          dev
            ? `<div class="add-card" style="border-color:rgba(192,132,252,0.35)">
          <div class="ai" style="background:var(--dev-soft);color:var(--dev)">${icon('code')}</div>
          <div class="grow">
            <div class="row" style="gap:8px"><span style="font-weight:700;font-size:15px">Offline account</span><span class="badge dev">Developer Mode</span></div>
            <p class="small muted" style="margin:4px 0 12px">Test the game with any username. Offline accounts can play singleplayer and LAN, and servers running in offline mode.</p>
            <form class="row" style="gap:8px" data-offline-form>
              <input class="input" id="offline-name" maxlength="16" placeholder="Any username" spellcheck="false" autocomplete="off">
              <button class="btn dev" type="submit">${icon('plus')}Add</button>
            </form>
            <div class="tiny" data-name-hint style="margin-top:6px;min-height:16px"></div>
          </div>
        </div>`
            : `<div class="add-card">
          <div class="ai" style="background:var(--surface-3);color:var(--muted)">${icon('code')}</div>
          <div class="grow">
            <div style="font-weight:700;font-size:15px">Offline accounts</div>
            <p class="small muted" style="margin:4px 0 12px">Turn on <b>Developer Mode</b> to test the game with any username, without signing in.</p>
            <button class="btn" data-dev-settings>${icon('settings')}Open Developer settings</button>
          </div>
        </div>`
        }
      </div>
      <div class="callout" style="margin-top:20px">${icon('info')}<div>Lodestone signs in through Microsoft's own login page. Your password is never seen or stored by the launcher.</div></div>`;

    const input = root.querySelector('#offline-name');
    if (input) {
      input.value = typed;
      updateHint();
      if (hadFocus) {
        input.focus();
        input.setSelectionRange(typed.length, typed.length);
      }
    }
  }

  function updateHint() {
    const input = root.querySelector('#offline-name');
    const hint = root.querySelector('[data-name-hint]');
    if (!input || !hint) return;
    const v = input.value.trim();
    if (!v) hint.innerHTML = '<span class="muted">1–16 characters. Letters, numbers and _ work everywhere.</span>';
    else if (/\s/.test(v)) hint.innerHTML = `<span style="color:var(--danger)">Usernames cannot contain spaces.</span>`;
    else if (!VALID.test(v)) hint.innerHTML = `<span style="color:var(--warning)">Allowed for testing, but some servers and mods reject names outside A–Z, 0–9 and _ (3–16 characters).</span>`;
    else hint.innerHTML = `<span style="color:var(--accent)">Looks good.</span>`;
  }

  async function signIn() {
    signingIn = true;
    paint();
    try {
      const acc = await api.addMicrosoft();
      toast(`Signed in as ${acc.username}`, 'success');
    } catch (err) {
      errorToast(err, 'Sign-in failed: ');
    } finally {
      signingIn = false;
      paint();
    }
  }

  root.addEventListener('input', (e) => {
    if (e.target.id === 'offline-name') updateHint();
  });
  root.addEventListener('submit', async (e) => {
    if (!e.target.matches('[data-offline-form]')) return;
    e.preventDefault();
    const input = root.querySelector('#offline-name');
    try {
      const acc = await api.addOffline(input.value);
      input.value = '';
      toast(`Now playing as ${acc.username} (offline)`, 'success');
    } catch (err) {
      errorToast(err);
    }
  });
  root.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-ms]')) return signIn();
    if (t.closest('[data-dev-settings]')) return navigate('settings', { section: 'developer' });
    const use = t.closest('[data-use]');
    if (use) return api.selectAccount(use.dataset.use).catch(errorToast);
    const cp = t.closest('[data-copy-uuid]');
    if (cp) {
      await copyText(cp.dataset.copyUuid);
      return toast('UUID copied');
    }
    const rf = t.closest('[data-refresh]');
    if (rf) {
      const id = rf.dataset.refresh;
      const acc = state.accounts.accounts.find((a) => a.id === id);
      if (acc && acc.needsReauth) return signIn();
      busy.add(id);
      paint();
      try {
        await api.refreshAccount(id);
        toast('Sign-in refreshed', 'success');
      } catch (err) {
        if (err.code === 'REAUTH') {
          toast('This sign-in expired. Please sign in again.', 'error');
        } else errorToast(err, 'Refresh failed: ');
      } finally {
        busy.delete(id);
        set('accounts', await api.accounts());
      }
      return;
    }
    const rm = t.closest('[data-remove]');
    if (rm) {
      const acc = state.accounts.accounts.find((a) => a.id === rm.dataset.remove);
      if (!acc) return;
      const ok = await confirmDialog({ title: 'Remove account', message: `Remove ${acc.username} from this launcher?`, detail: acc.type === 'microsoft' ? 'Your Microsoft account is not affected. You can sign in again at any time.' : '', confirm: 'Remove', danger: true });
      if (ok) api.removeAccount(acc.id).catch(errorToast);
      return;
    }
    const card = t.closest('[data-acc]');
    if (card && !t.closest('button')) api.selectAccount(card.dataset.acc).catch(errorToast);
  });

  paint();
  const offs = [on('accounts', paint), on('settings', paint)];
  return () => offs.forEach((f) => f());
}
