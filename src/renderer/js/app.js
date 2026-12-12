import { state, set, on, api, refreshInstances, refreshAccounts, selectedAccount, navigate, emit } from './store.js';
import { icon, logo } from './icons.js';
import { esc, $, avatar, toast, modal, errorToast, copyText } from './ui.js';
import * as Home from './views/home.js';
import * as Instances from './views/instances.js';
import * as Instance from './views/instance.js';
import * as Browse from './views/browse.js';
import * as Accounts from './views/accounts.js';
import * as Settings from './views/settings.js';
import * as Console from './views/console.js';

const VIEWS = {
  home: { mod: Home, title: 'Home', nav: 'home' },
  instances: { mod: Instances, title: 'Library', nav: 'instances' },
  instance: { mod: Instance, title: 'Instance', nav: 'instances' },
  browse: { mod: Browse, title: 'Mods', nav: 'browse' },
  accounts: { mod: Accounts, title: 'Accounts', nav: 'accounts' },
  settings: { mod: Settings, title: 'Settings', nav: 'settings' },
  console: { mod: Console, title: 'Console', nav: 'console' },
};

let cleanup = null;

// ---------------------------------------------------------------- sidebar

function renderSidebar() {
  const nav = (VIEWS[state.route.name] || VIEWS.home).nav;
  const dev = state.settings && state.settings.developerMode;
  const acc = selectedAccount();
  const runningCount = state.running.length;
  const item = (id, ic, label, extra = '', cls = '') =>
    `<button class="nav-item ${nav === id ? 'active' : ''} ${cls}" data-nav="${id}">${icon(ic)}<span>${label}</span>${extra}</button>`;
  $('#sidebar').innerHTML = `
    <div class="brand">${logo('brand-logo')}<div><div class="brand-name">Lodestone</div><div class="brand-sub">Launcher</div></div></div>
    <nav class="nav">
      ${item('home', 'home', 'Home')}
      ${item('instances', 'grid', 'Library', runningCount ? `<span class="badge accent"><span class="dot pulse"></span>${runningCount}</span>` : '')}
      ${item('browse', 'puzzle', 'Mods')}
      <div class="nav-section">Launcher</div>
      ${item('accounts', 'users', 'Accounts')}
      ${item('console', 'terminal', 'Console', dev ? '<span class="badge dev">DEV</span>' : '', dev ? 'dev' : '')}
      ${item('settings', 'settings', 'Settings')}
    </nav>
    <div class="sidebar-foot">
      ${dev ? `<div class="callout dev" style="padding:8px 10px;font-size:12px">${icon('code')}<div><b>Developer Mode</b><br><span class="faint" style="color:inherit;opacity:.8">Any username, offline play</span></div></div>` : ''}
      <button class="account-chip" data-nav="accounts" title="Manage accounts">
        ${avatar(acc)}
        <div class="meta"><div class="name">${acc ? esc(acc.username) : 'No account'}</div>
        <div class="type">${acc ? (acc.type === 'microsoft' ? 'Microsoft account' : 'Offline · Developer') : 'Click to sign in'}</div></div>
        ${icon('chevronRight')}
      </button>
    </div>`;
}

document.addEventListener('click', (e) => {
  const navBtn = e.target.closest('[data-nav]');
  if (navBtn) {
    navigate(navBtn.dataset.nav);
  }
});

// ---------------------------------------------------------------- routing

function renderRoute() {
  const route = state.route;
  const def = VIEWS[route.name] || VIEWS.home;
  if (cleanup) {
    try {
      cleanup();
    } catch (err) {
      console.error(err);
    }
    cleanup = null;
  }
  const view = $('#view');
  view.className = 'view';
  void view.offsetWidth; // restart the enter animation
  view.className = 'view view-enter';
  view.scrollTop = 0;
  view.innerHTML = '';
  // Each view gets a fresh container so its event listeners die with it.
  const container = document.createElement('div');
  container.className = 'view-root';
  view.appendChild(container);
  $('#crumb').innerHTML = `<b>${esc(def.title)}</b>`;
  try {
    cleanup = def.mod.render(container, route.params || {}) || null;
  } catch (err) {
    console.error(err);
    view.innerHTML = `<div class="empty">${icon('alert')}<h3>Something went wrong</h3><p class="selectable">${esc(err.message)}</p></div>`;
  }
  renderSidebar();
}

on('route', renderRoute);
on('accounts', renderSidebar);
on('running', renderSidebar);
on('settings', (s) => {
  document.body.classList.toggle('dev-mode', !!s.developerMode);
  document.body.classList.toggle('reduce-motion', !!s.reduceMotion);
  document.body.dataset.accent = s.accent || 'emerald';
  renderSidebar();
});

// ---------------------------------------------------------------- tasks panel

function renderTasks() {
  const root = $('#tasks');
  const tasks = state.tasks;
  const ids = new Set(tasks.map((t) => t.id));
  for (const el of [...root.children]) if (!ids.has(el.dataset.id)) el.remove();
  for (const t of tasks) {
    let el = root.querySelector(`[data-id="${t.id}"]`);
    if (!el) {
      el = document.createElement('div');
      el.dataset.id = t.id;
      root.appendChild(el);
    }
    el.className = `task ${t.status}`;
    const pct = t.progress != null ? Math.round(t.progress * 100) : null;
    const statusIcon =
      t.status === 'running' ? '<span class="spinner t-icon" style="width:15px;height:15px"></span>' : t.status === 'done' ? icon('checkCircle', 't-icon') : icon('alertCircle', 't-icon');
    el.innerHTML = `
      <div class="t-head">${statusIcon}<div class="t-title ellipsis" title="${esc(t.title)}">${esc(t.title)}</div>
        ${t.status === 'running' && t.cancellable ? `<button class="btn ghost sm" data-cancel="${t.id}">Cancel</button>` : `<button class="btn ghost icon sm" data-dismiss="${t.id}" title="Dismiss">${icon('x')}</button>`}
      </div>
      <div class="t-msg">${esc(t.message)}</div>
      ${t.status === 'running' ? `<div class="progress ${pct == null ? 'indeterminate' : ''}"><div style="width:${pct ?? 30}%"></div></div>` : ''}
      ${t.detail && t.status === 'running' ? `<div class="t-detail">${esc(t.detail)}${pct != null ? ` · ${pct}%` : ''}</div>` : ''}
      ${t.status === 'error' ? `<div class="row" style="margin-top:8px"><button class="btn sm" data-copy-error="${t.id}">${icon('copy')}Copy error</button></div>` : ''}`;
  }
}

$('#tasks').addEventListener('click', (e) => {
  const c = e.target.closest('[data-cancel]');
  if (c) api.cancelTask(c.dataset.cancel);
  const d = e.target.closest('[data-dismiss]');
  if (d) api.dismissTask(d.dataset.dismiss);
  const ce = e.target.closest('[data-copy-error]');
  if (ce) {
    const t = state.tasks.find((x) => x.id === ce.dataset.copyError);
    if (t) copyText(`${t.title}\n${t.message}`);
  }
});
on('tasks', renderTasks);

// ---------------------------------------------------------------- game events

function showCrash(p) {
  const m = modal({
    title: `${p.name} crashed`,
    size: 'wide',
    body: `
      <div class="callout danger">${icon('alertCircle')}<div>Minecraft exited unexpectedly with code <b>${esc(p.code)}</b>.
      ${p.crashReport ? 'A crash report was written.' : ''} Common causes are incompatible mods, too little memory, or outdated graphics drivers.</div></div>
      <div class="label">Last log lines</div>
      <div class="console" style="max-height:260px;flex:none">${p.tail.map((l) => `<div class="ln">${esc(l)}</div>`).join('')}</div>`,
    footer: `
      ${p.crashReport ? `<button class="btn" data-report>${icon('file')}Open crash report</button>` : ''}
      <button class="btn" data-copy>${icon('copy')}Copy log</button>
      <button class="btn" data-console>${icon('terminal')}Open console</button>
      <button class="btn primary" data-close>Close</button>`,
  });
  const report = m.el.querySelector('[data-report]');
  if (report) report.addEventListener('click', () => api.openPath('file', p.crashReport));
  m.el.querySelector('[data-copy]').addEventListener('click', () => copyText(p.tail.join('\n')));
  m.el.querySelector('[data-console]').addEventListener('click', () => {
    m.close();
    navigate('console', { instanceId: p.instanceId });
  });
}

function appendLog(instanceId, lines, extra = {}) {
  let entry = state.logs.get(instanceId);
  if (!entry) {
    entry = { lines: [], state: 'running' };
    state.logs.set(instanceId, entry);
  }
  Object.assign(entry, extra);
  entry.lines.push(...lines);
  if (entry.lines.length > 20000) entry.lines.splice(0, entry.lines.length - 20000);
}

// ---------------------------------------------------------------- boot

async function boot() {
  try {
    const [info, settings, accounts, instances, tasks, running] = await Promise.all([
      api.info(),
      api.settings(),
      api.accounts(),
      api.instances(),
      api.tasks(),
      api.running(),
    ]);
    state.info = info;
    set('settings', settings);
    set('accounts', accounts);
    set('instances', instances);
    set('tasks', tasks);
    set('running', running);
  } catch (err) {
    $('#view').innerHTML = `<div class="empty">${icon('alert')}<h3>Failed to start</h3><p class="selectable">${esc(err.message)}</p></div>`;
    return;
  }

  api.on('tasks:update', (list) => set('tasks', list));
  api.on('instances:changed', () => refreshInstances());
  api.on('accounts:changed', (a) => set('accounts', a));
  api.on('settings:changed', (s) => set('settings', s));
  api.on('content:changed', (p) => emit('content', p));
  api.on('game:state', (list) => {
    set('running', list);
    refreshInstances();
  });
  api.on('game:log', ({ instanceId, sessionId, lines }) => {
    const entry = state.logs.get(instanceId);
    if (!entry || entry.sessionId !== sessionId) state.logs.set(instanceId, { lines: [], state: 'running', sessionId });
    appendLog(instanceId, lines);
    emit('game-log', { instanceId, lines });
  });
  api.on('launcher:log', (l) => {
    state.launcherLog.push(l);
    if (state.launcherLog.length > 3000) state.launcherLog.splice(0, 1000);
    emit('launcher-log', l);
  });
  api.on('game:exit', (p) => {
    const entry = state.logs.get(p.instanceId);
    if (entry) entry.state = 'exited';
    emit('game-exit', p);
    if (p.crashed) showCrash(p);
    else toast(`${p.name} closed`, 'info', 2500);
  });

  renderRoute();
  if (state.settings.firstRun) welcome();
}

function welcome() {
  const m = modal({
    title: 'Welcome to Lodestone',
    body: `
      <div class="row" style="gap:16px">${logo('brand-logo" style="width:64px;height:64px')}
      <p style="margin:0" class="muted">A fast launcher for Minecraft: Java Edition with Fabric, Quilt, Forge and NeoForge support, Modrinth mods &amp; modpacks, and a Developer Mode for testing with any username.</p></div>
      <div class="list">
        <div class="list-item"><div class="thumb">${icon('user')}</div><div class="grow"><div class="title">1. Add an account</div><div class="sub">Sign in with Microsoft to play online, or enable Developer Mode for offline testing.</div></div></div>
        <div class="list-item"><div class="thumb">${icon('plus')}</div><div class="grow"><div class="title">2. Create an instance</div><div class="sub">Pick any Minecraft version and an optional mod loader. Files download automatically, including Java.</div></div></div>
        <div class="list-item"><div class="thumb">${icon('puzzle')}</div><div class="grow"><div class="title">3. Add mods</div><div class="sub">Browse Modrinth in the Mods tab; dependencies are installed for you.</div></div></div>
      </div>`,
    footer: `<button class="btn primary" data-close>Get started</button>`,
  });
  m.done.then(() => api.setSettings({ firstRun: false }).then((s) => set('settings', s)));
}

// Global shortcuts
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === ',') {
    e.preventDefault();
    navigate('settings');
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    navigate('browse', { focus: true });
  }
});

// Prevent the window from navigating when files are dropped outside a drop zone.
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => e.preventDefault());

window.addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  errorToast(e.reason);
});

boot().then(() => refreshAccounts()).catch((err) => console.error(err));
