import { state, on, api, navigate, set } from '../store.js';
import { icon } from '../icons.js';
import { esc, instanceIcon, loaderBadge, timeAgo, contextMenu, confirmDialog, toast, errorToast, formatDuration } from '../ui.js';
import { playButtonHtml, bindPlayButtons, instanceState } from '../components/play.js';
import { openInstanceDialog } from '../components/newInstance.js';

export function instanceMenu(e, inst) {
  contextMenu(e, [
    { label: 'Play', icon: 'play', action: () => document.querySelector(`[data-play="${CSS.escape(inst.id)}"]`)?.click() },
    { label: 'Open details', icon: 'eye', action: () => navigate('instance', { id: inst.id }) },
    { label: 'Edit version & loader', icon: 'edit', action: () => openInstanceDialog({ instance: inst }) },
    { label: 'Browse mods for this instance', icon: 'puzzle', action: () => navigate('browse', { instanceId: inst.id }) },
    '-',
    { label: 'Open folder', icon: 'folder', action: () => api.openPath('instance', inst.id).catch(errorToast) },
    {
      label: 'Duplicate',
      icon: 'copy',
      action: () =>
        api
          .duplicateInstance(inst.id)
          .then((c) => toast(`Created ${c.name}`, 'success'))
          .catch(errorToast),
    },
    {
      label: 'Repair files',
      icon: 'wrench',
      action: () => api.repairInstance(inst.id).catch(errorToast),
    },
    '-',
    {
      label: 'Delete',
      icon: 'trash',
      danger: true,
      action: async () => {
        const ok = await confirmDialog({
          title: `Delete ${inst.name}?`,
          message: 'This permanently deletes the instance folder, including its worlds, mods, screenshots and settings.',
          confirm: 'Delete forever',
          danger: true,
        });
        if (!ok) return;
        try {
          await api.deleteInstance(inst.id);
          toast(`Deleted ${inst.name}`, 'success');
        } catch (err) {
          errorToast(err);
        }
      },
    },
  ]);
}

export function render(root) {
  let filter = '';
  let loaderFilter = 'all';

  const paint = () => {
    const q = filter.toLowerCase();
    const list = state.instances.filter(
      (i) => (loaderFilter === 'all' || i.loader === loaderFilter) && (!q || i.name.toLowerCase().includes(q) || i.mcVersion.includes(q))
    );
    const loaders = ['all', ...new Set(state.instances.map((i) => i.loader))];
    const grid = root.querySelector('[data-grid]');
    const cards = list
      .map((i) => {
        const st = instanceState(i);
        return `<div class="inst-card" data-id="${esc(i.id)}" tabindex="0">
          ${st.kind === 'running' ? '<span class="state badge accent"><span class="dot pulse"></span>Running</span>' : st.kind === 'busy' ? '<span class="state badge info"><span class="spinner" style="width:10px;height:10px"></span>Working</span>' : ''}
          <div class="top">${instanceIcon(i, 'lg')}<div class="grow"><div class="title ellipsis" title="${esc(i.name)}">${esc(i.name)}</div>
          <div class="sub">Minecraft ${esc(i.mcVersion)}</div><div class="sub">${i.lastPlayed ? `Played ${esc(timeAgo(i.lastPlayed))}` : 'Never played'}${i.playTime ? ` · ${esc(formatDuration(i.playTime))}` : ''}</div></div></div>
          <div class="foot">${loaderBadge(i)}<div class="row" style="gap:6px"><span class="quick-play ${st.kind === 'running' || st.kind === 'busy' ? 'show' : ''}">${playButtonHtml(i, { size: 'sm' })}</span>
          <button class="btn ghost icon sm" data-menu="${esc(i.id)}" title="More">${icon('more')}</button></div></div>
        </div>`;
      })
      .join('');
    grid.innerHTML = `${cards}<div class="inst-card new" data-new tabindex="0">${icon('plus')}<b>New instance</b></div>`;
    root.querySelector('[data-loaders]').innerHTML = loaders
      .map((l) => `<button class="chip ${loaderFilter === l ? 'active' : ''}" data-loader="${l}">${l === 'all' ? 'All' : esc(l === 'neoforge' ? 'NeoForge' : l[0].toUpperCase() + l.slice(1))}</button>`)
      .join('');
  };

  root.innerHTML = `
    <div class="page-head"><div><h1>Library</h1><p>${state.instances.length} instance${state.instances.length === 1 ? '' : 's'} · each has its own mods, worlds and settings</p></div>
      <div class="row"><button class="btn" data-import>${icon('upload')}Import .mrpack</button><button class="btn primary" data-new>${icon('plus')}New instance</button></div></div>
    <div class="toolbar">
      <div class="input-icon" style="width:280px">${icon('search')}<input class="input" placeholder="Filter instances" data-filter></div>
      <div class="chips" data-loaders></div>
    </div>
    <div class="inst-grid" data-grid></div>`;

  root.querySelector('[data-filter]').addEventListener('input', (e) => {
    filter = e.target.value;
    paint();
  });
  bindPlayButtons(root);
  root.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-new]')) return openInstanceDialog();
    if (t.closest('[data-import]')) {
      try {
        const inst = await api.importModpack();
        if (inst) toast(`Importing ${inst.name}…`, 'info');
      } catch (err) {
        errorToast(err);
      }
      return;
    }
    const lf = t.closest('[data-loader]');
    if (lf) {
      loaderFilter = lf.dataset.loader;
      return paint();
    }
    const menu = t.closest('[data-menu]');
    if (menu) {
      e.stopPropagation();
      const inst = state.instances.find((i) => i.id === menu.dataset.menu);
      if (inst) instanceMenu({ currentTarget: menu }, inst);
      return;
    }
    const card = t.closest('.inst-card[data-id]');
    if (card && !t.closest('[data-play]')) {
      set('settings', await api.setSettings({ selectedInstance: card.dataset.id }));
      navigate('instance', { id: card.dataset.id });
    }
  });
  root.addEventListener('contextmenu', (e) => {
    const card = e.target.closest('.inst-card[data-id]');
    if (!card) return;
    e.preventDefault();
    const inst = state.instances.find((i) => i.id === card.dataset.id);
    if (inst) instanceMenu(e, inst);
  });
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const card = e.target.closest('.inst-card');
    if (card) card.click();
  });

  paint();
  const offs = [on('instances', paint), on('running', paint), on('tasks', () => {
    // Only repaint when a task for an instance starts or stops.
    const key = state.tasks.filter((t) => t.instanceId && t.status === 'running').map((t) => t.instanceId).join();
    if (key !== paint.lastKey) {
      paint.lastKey = key;
      paint();
    }
  })];
  return () => offs.forEach((f) => f());
}
