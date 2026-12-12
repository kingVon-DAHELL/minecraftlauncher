import { state, on, api } from '../store.js';
import { icon } from '../icons.js';
import { esc, copyText, errorToast, toast, confirmDialog } from '../ui.js';

const MAX_RENDER = 6000;

function lineHtml(l, q) {
  let text = esc(l.text);
  if (q) {
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    text = text.replace(re, (m) => `<mark>${m}</mark>`);
  }
  return `<div class="ln ${esc(l.level || 'INFO')}">${text}</div>`;
}

function matches(l, q, level) {
  if (level === 'warn' && !['WARN', 'ERROR', 'FATAL', 'STDERR'].includes(l.level)) return false;
  if (level === 'error' && !['ERROR', 'FATAL'].includes(l.level)) return false;
  return !q || l.text.toLowerCase().includes(q.toLowerCase());
}

/**
 * Mount a live log console for an instance (or the launcher log when instanceId === '__launcher').
 * Returns an unmount function.
 */
export function mountConsole(host, instanceId, { compact = false } = {}) {
  let q = '';
  let level = 'all';
  let follow = true;
  const isLauncher = instanceId === '__launcher';
  const dev = state.settings.developerMode;

  host.innerHTML = `
    <div class="console-wrap" style="${compact ? 'height:calc(100vh - 430px);min-height:320px' : ''}">
      <div class="toolbar">
        <div class="input-icon" style="width:240px">${icon('search')}<input class="input" placeholder="Search log" data-q></div>
        <div class="segmented" data-levels>
          <button data-level="all" class="active">All</button><button data-level="warn">Warnings</button><button data-level="error">Errors</button>
        </div>
        <label class="row small" style="gap:6px;cursor:pointer"><input type="checkbox" data-follow checked>Auto-scroll</label>
        <div class="spacer"></div>
        ${!isLauncher && dev ? `<button class="btn dev sm" data-cmd title="Developer Mode">${icon('code')}Copy launch command</button>` : ''}
        ${!isLauncher ? `<button class="btn sm" data-logs-folder>${icon('folder')}Logs folder</button>` : ''}
        <button class="btn sm" data-copy>${icon('copy')}Copy</button>
        <button class="btn sm" data-clear>${icon('trash')}Clear</button>
        ${!isLauncher ? `<button class="btn danger sm hidden" data-kill>${icon('stop')}Kill game</button>` : ''}
      </div>
      <div class="console" data-out></div>
    </div>`;
  const out = host.querySelector('[data-out]');

  const source = () => {
    if (isLauncher) return state.launcherLog.map((l) => ({ text: `[${new Date(l.time).toTimeString().slice(0, 8)}] ${l.text}`, level: l.level === 'ERROR' ? 'ERROR' : 'LAUNCHER' }));
    const e = state.logs.get(instanceId);
    return e ? e.lines : [];
  };

  const paintAll = () => {
    const lines = source().filter((l) => matches(l, q, level));
    const shown = lines.slice(-MAX_RENDER);
    out.innerHTML = shown.length
      ? (lines.length > shown.length ? `<div class="ln DEBUG">… ${lines.length - shown.length} earlier lines hidden</div>` : '') + shown.map((l) => lineHtml(l, q)).join('')
      : `<div class="console-empty">${isLauncher ? 'Launcher activity will appear here.' : 'No output yet. Launch the game to see its log here.'}</div>`;
    if (follow) out.scrollTop = out.scrollHeight;
  };

  const append = (lines) => {
    const fresh = lines.filter((l) => matches(l, q, level));
    if (!fresh.length) return;
    const empty = out.querySelector('.console-empty');
    if (empty) empty.remove();
    out.insertAdjacentHTML('beforeend', fresh.map((l) => lineHtml(l, q)).join(''));
    while (out.childElementCount > MAX_RENDER + 200) out.firstElementChild.remove();
    if (follow) out.scrollTop = out.scrollHeight;
  };

  const updateKill = () => {
    const k = host.querySelector('[data-kill]');
    if (k) k.classList.toggle('hidden', !state.running.some((r) => r.instanceId === instanceId));
  };

  host.querySelector('[data-q]').addEventListener('input', (e) => {
    q = e.target.value;
    paintAll();
  });
  host.querySelector('[data-levels]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-level]');
    if (!b) return;
    level = b.dataset.level;
    host.querySelectorAll('[data-level]').forEach((x) => x.classList.toggle('active', x === b));
    paintAll();
  });
  host.querySelector('[data-follow]').addEventListener('change', (e) => {
    follow = e.target.checked;
    if (follow) out.scrollTop = out.scrollHeight;
  });
  out.addEventListener('wheel', (e) => {
    if (e.deltaY < 0 && follow) {
      follow = false;
      host.querySelector('[data-follow]').checked = false;
    }
  });
  host.querySelector('[data-copy]').addEventListener('click', () => copyText(source().map((l) => l.text).join('\n')));
  host.querySelector('[data-clear]').addEventListener('click', () => {
    if (isLauncher) state.launcherLog.length = 0;
    else {
      const e = state.logs.get(instanceId);
      if (e) e.lines.length = 0;
    }
    paintAll();
  });
  const lf = host.querySelector('[data-logs-folder]');
  if (lf) lf.addEventListener('click', () => api.openPath('instance', instanceId, 'logs').catch(errorToast));
  const kill = host.querySelector('[data-kill]');
  if (kill)
    kill.addEventListener('click', async () => {
      if (await confirmDialog({ title: 'Kill Minecraft?', message: 'Force-close the game immediately? Unsaved progress will be lost.', confirm: 'Kill', danger: true })) api.kill(instanceId);
    });
  const cmd = host.querySelector('[data-cmd]');
  if (cmd)
    cmd.addEventListener('click', async () => {
      cmd.disabled = true;
      try {
        const name = state.settings.lastOfflineName || undefined;
        const text = await api.launchCommand(instanceId, name ? { offlineName: name } : {});
        await copyText(text);
        toast('Launch command copied (access token removed)', 'success');
      } catch (err) {
        errorToast(err);
      } finally {
        cmd.disabled = false;
      }
    });

  // Load the stored session log if the renderer missed it (e.g. after a reload).
  if (!isLauncher && !state.logs.has(instanceId)) {
    api.sessionLog(instanceId).then((s) => {
      if (s && !state.logs.has(instanceId)) {
        state.logs.set(instanceId, { lines: s.lines, state: s.state, sessionId: s.sessionId });
        paintAll();
      }
    });
  }

  paintAll();
  updateKill();
  const offs = [
    on('game-log', (p) => {
      if (!isLauncher && p.instanceId === instanceId) append(p.lines);
    }),
    on('launcher-log', (l) => {
      if (isLauncher) append([{ text: `[${new Date(l.time).toTimeString().slice(0, 8)}] ${l.text}`, level: l.level === 'ERROR' ? 'ERROR' : 'LAUNCHER' }]);
    }),
    on('running', updateKill),
  ];
  return () => offs.forEach((f) => f());
}

export function render(root, params) {
  const dev = state.settings.developerMode;
  const candidates = () => {
    const withLogs = state.instances.filter((i) => state.logs.has(i.id) || state.running.some((r) => r.instanceId === i.id));
    return withLogs.length ? withLogs : state.instances;
  };
  let current = params.instanceId || (state.running[0] && state.running[0].instanceId) || (candidates()[0] && candidates()[0].id) || (dev ? '__launcher' : null);
  let unmount = null;

  const paint = () => {
    const list = candidates();
    root.innerHTML = `
      <div class="page-head" style="margin-bottom:12px"><div><h1>Console</h1><p>Live game output${dev ? ' and launcher activity' : ''}.</p></div>
        <div class="row">
          <select class="select" data-pick style="width:260px">
            ${list.map((i) => `<option value="${esc(i.id)}" ${i.id === current ? 'selected' : ''}>${esc(i.name)}${state.running.some((r) => r.instanceId === i.id) ? ' ● running' : ''}</option>`).join('')}
            ${dev ? `<option value="__launcher" ${current === '__launcher' ? 'selected' : ''}>Launcher log (developer)</option>` : ''}
          </select>
          ${dev ? `<button class="btn dev" data-devtools>${icon('bug')}DevTools</button>` : ''}
        </div>
      </div>
      <div data-host></div>`;
    if (unmount) unmount();
    if (!current) {
      root.querySelector('[data-host]').innerHTML = `<div class="empty">${icon('terminal')}<h3>Nothing here yet</h3><p>Create an instance and launch it to see its output.</p></div>`;
      return;
    }
    unmount = mountConsole(root.querySelector('[data-host]'), current);
  };
  root.addEventListener('change', (e) => {
    if (e.target.matches('[data-pick]')) {
      current = e.target.value;
      paint();
    }
  });
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-devtools]')) api.toggleDevTools();
  });
  paint();
  return () => unmount && unmount();
}
