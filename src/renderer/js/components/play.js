import { state, api, navigate, selectedAccount } from '../store.js';
import { icon } from '../icons.js';
import { esc, toast, errorToast, confirmDialog } from '../ui.js';

/** Live state of an instance: running game, install/launch task in progress, or idle. */
export function instanceState(inst) {
  if (!inst) return { kind: 'none' };
  const running = state.running.find((r) => r.instanceId === inst.id);
  if (running) return { kind: 'running', running };
  const task = state.tasks.find((t) => t.instanceId === inst.id && t.status === 'running');
  if (task || inst.busy) return { kind: 'busy', task };
  return { kind: inst.installed ? 'ready' : 'install' };
}

export function playButtonHtml(inst, { size = 'big' } = {}) {
  const st = instanceState(inst);
  if (size === 'big') {
    if (st.kind === 'running') return `<button class="play-btn stop" data-play="${esc(inst.id)}">${icon('stop')}Stop</button>`;
    if (st.kind === 'busy') {
      const pct = st.task && st.task.progress != null ? Math.round(st.task.progress * 100) : null;
      return `<button class="play-btn" disabled><span class="spinner" style="width:20px;height:20px"></span>${pct != null ? `${pct}%` : 'Working'}<span class="bar" style="width:${pct ?? 0}%"></span></button>`;
    }
    return `<button class="play-btn" data-play="${esc(inst.id)}">${icon('play')}Play</button>`;
  }
  if (st.kind === 'running') return `<button class="btn danger sm" data-play="${esc(inst.id)}" title="Stop">${icon('stop')}Stop</button>`;
  if (st.kind === 'busy') return `<button class="btn sm" disabled><span class="spinner" style="width:13px;height:13px"></span></button>`;
  return `<button class="btn primary sm" data-play="${esc(inst.id)}" title="Play">${icon('play')}Play</button>`;
}

export function statusText(inst) {
  const st = instanceState(inst);
  if (st.kind === 'running') return `Running as ${st.running.username}`;
  if (st.kind === 'busy') return st.task ? `${st.task.message}${st.task.detail ? ` · ${st.task.detail}` : ''}` : 'Working…';
  if (st.kind === 'install') return 'Files will be downloaded on first launch';
  return '';
}

/** Play (or stop) an instance, handling account problems gracefully. */
export async function play(inst, { offlineName } = {}) {
  const st = instanceState(inst);
  if (st.kind === 'running') {
    const ok = await confirmDialog({ title: 'Stop Minecraft?', message: `Force-close ${inst.name}? Unsaved progress since the last autosave will be lost.`, confirm: 'Stop game', danger: true });
    if (ok) await api.kill(inst.id);
    return;
  }
  if (st.kind === 'busy') return;
  const dev = state.settings.developerMode;
  // In developer mode, play buttons outside Home use the remembered "Play as" name.
  if (dev && offlineName === undefined) offlineName = state.settings.lastOfflineName || '';
  offlineName = dev ? String(offlineName || '').trim() : '';
  if (!offlineName && !selectedAccount()) {
    toast(dev ? 'Add an account or type a username to play as.' : 'Add a Microsoft account to play.', 'info', 5000);
    navigate('accounts');
    return;
  }
  try {
    const who = offlineName || (selectedAccount() && selectedAccount().username);
    toast(`Starting ${inst.name} as ${who}${offlineName ? ' (offline)' : ''}…`, 'info', 3000);
    await api.launch(inst.id, { offlineName: dev ? offlineName : undefined });
  } catch (err) {
    if (err.code === 'REAUTH') {
      toast('Your Microsoft session expired. Please sign in again.', 'error', 6000);
      navigate('accounts');
      return;
    }
    if (err.code === 'NO_ACCOUNT') {
      navigate('accounts');
      return;
    }
    errorToast(err, 'Launch failed: ');
  }
}

/** Delegated click handler for any [data-play] button inside root. */
export function bindPlayButtons(root, getOfflineName) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-play]');
    if (!b) return;
    e.stopPropagation();
    const inst = state.instances.find((i) => i.id === b.dataset.play);
    if (inst) play(inst, { offlineName: getOfflineName ? getOfflineName() : undefined });
  });
}
