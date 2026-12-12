import { state, on, api, navigate } from '../store.js';
import { icon } from '../icons.js';
import { esc, instanceIcon, loaderBadge, timeAgo, formatDuration, formatMemory, toast, errorToast, confirmDialog, fileUrl, debounce, formatBytes } from '../ui.js';
import { playButtonHtml, bindPlayButtons, statusText } from '../components/play.js';
import { openInstanceDialog } from '../components/newInstance.js';
import { instanceMenu } from './instances.js';
import { mountConsole } from './console.js';

const CONTENT_TABS = [
  { type: 'mod', label: 'Mods', icon: 'puzzle' },
  { type: 'resourcepack', label: 'Resource packs', icon: 'image' },
  { type: 'shader', label: 'Shaders', icon: 'sparkles' },
];

export function render(root, params) {
  const id = params.id;
  let tab = params.tab || 'content';
  let contentType = params.contentType || 'mod';
  let unmountConsole = null;
  let contentItems = [];
  let contentFilter = '';
  let updates = [];

  const inst = () => state.instances.find((i) => i.id === id);

  const header = () => {
    const i = inst();
    return `
    <button class="btn ghost sm" data-back style="margin-bottom:6px">${icon('arrowLeft')}Library</button>
    <div class="inst-head">
      ${instanceIcon(i, 'xl')}
      <div class="info">
        <h1>${esc(i.name)} <button class="btn ghost icon sm" data-edit title="Edit">${icon('edit')}</button></h1>
        <div class="meta"><span class="badge">${icon('cube')}Minecraft ${esc(i.mcVersion)}</span>${loaderBadge(i)}
        ${i.modpack ? `<span class="badge info">${icon('package')}${esc(i.modpack.title || 'Modpack')}${i.modpack.versionNumber ? ` ${esc(i.modpack.versionNumber)}` : ''}</span>` : ''}</div>
        <div class="small muted" style="margin-top:8px" data-status>${esc(statusText(i))}</div>
      </div>
      <div class="row">
        <button class="btn icon" data-folder title="Open folder">${icon('folder')}</button>
        <button class="btn icon" data-more title="More">${icon('more')}</button>
        <span data-play-slot>${playButtonHtml(i)}</span>
      </div>
    </div>
    <div class="stat-row">
      <div class="stat"><div class="k">Played</div><div class="v">${esc(formatDuration(i.playTime))}</div></div>
      <div class="stat"><div class="k">Last played</div><div class="v">${esc(timeAgo(i.lastPlayed))}</div></div>
      <div class="stat"><div class="k">Memory</div><div class="v">${esc(formatMemory(i.memoryMax || state.settings.memoryMax))}</div></div>
      <div class="stat"><div class="k">Created</div><div class="v">${esc(new Date(i.created).toLocaleDateString())}</div></div>
    </div>
    <div class="tabs">
      <button data-tab="content" class="${tab === 'content' ? 'active' : ''}">${icon('layers')}Content</button>
      <button data-tab="worlds" class="${tab === 'worlds' ? 'active' : ''}">${icon('map')}Worlds</button>
      <button data-tab="logs" class="${tab === 'logs' ? 'active' : ''}">${icon('terminal')}Logs</button>
      <button data-tab="settings" class="${tab === 'settings' ? 'active' : ''}">${icon('settings')}Settings</button>
    </div>
    <div data-tab-body></div>`;
  };

  // ------------------------------------------------------------ content tab
  function contentShell() {
    const i = inst();
    const needsLoader = contentType === 'mod' && i.loader === 'vanilla';
    return `
      <div class="toolbar">
        <div class="segmented" data-ctypes>${CONTENT_TABS.map((t) => `<button data-ctype="${t.type}" class="${t.type === contentType ? 'active' : ''}">${icon(t.icon)}${t.label}</button>`).join('')}</div>
        <div class="spacer"></div>
        <div class="input-icon" style="width:220px">${icon('search')}<input class="input" placeholder="Filter" data-cfilter value="${esc(contentFilter)}"></div>
        <button class="btn" data-check-updates title="Check Modrinth for newer versions">${icon('refresh')}Updates</button>
        <button class="btn" data-add-files>${icon('upload')}Add files</button>
        <button class="btn primary" data-browse>${icon('search')}Browse Modrinth</button>
      </div>
      ${needsLoader ? `<div class="callout warn" style="margin-bottom:12px">${icon('alert')}<div>This is a vanilla instance, so mods won't load. <a href="#" data-edit>Change the mod loader</a> to Fabric, Quilt, Forge or NeoForge.</div></div>` : ''}
      <div data-updates></div>
      <div class="list" data-content-list><div class="skeleton" style="height:60px"></div><div class="skeleton" style="height:60px"></div></div>
      <div class="dropzone" data-drop style="margin-top:12px">${icon('upload')} Drop ${contentType === 'mod' ? '.jar' : '.zip'} files here to add them</div>`;
  }

  function paintContentList() {
    const listEl = root.querySelector('[data-content-list]');
    if (!listEl) return;
    const q = contentFilter.toLowerCase();
    const items = contentItems.filter((it) => !q || it.title.toLowerCase().includes(q) || it.file.toLowerCase().includes(q));
    if (!contentItems.length) {
      const label = CONTENT_TABS.find((t) => t.type === contentType).label.toLowerCase();
      listEl.innerHTML = `<div class="empty">${icon(CONTENT_TABS.find((t) => t.type === contentType).icon)}<h3>No ${label} yet</h3><p>Find ${label} on Modrinth and install them with one click.</p><button class="btn primary" data-browse>${icon('search')}Browse ${label}</button></div>`;
      return;
    }
    const upd = new Map(updates.map((u) => [u.file, u]));
    listEl.innerHTML =
      items
        .map((it) => {
          const u = upd.get(it.file);
          return `<div class="list-item ${it.enabled ? '' : 'disabled'}" data-file="${esc(it.file)}">
          <div class="thumb">${it.iconUrl ? `<img src="${esc(it.iconUrl)}" alt="" loading="lazy">` : icon(it.isDir ? 'folder' : 'file')}</div>
          <div class="grow" style="min-width:0">
            <div class="title ellipsis">${esc(it.title)} ${it.versionNumber ? `<span class="muted small">${esc(it.versionNumber)}</span>` : ''}</div>
            <div class="sub ellipsis" title="${esc(it.file)}">${esc(it.file)}${it.size ? ` · ${esc(formatBytes(it.size))}` : ''}</div>
          </div>
          ${u ? `<button class="btn sm" data-update-one="${esc(it.file)}" title="${esc(u.from || '')} → ${esc(u.to)}">${icon('download')}Update</button>` : ''}
          ${it.slug ? `<button class="btn ghost icon sm" data-mr="${esc(it.slug)}" title="Open on Modrinth">${icon('external')}</button>` : ''}
          <label class="switch" title="${it.enabled ? 'Disable' : 'Enable'}"><input type="checkbox" data-toggle="${esc(it.file)}" ${it.enabled ? 'checked' : ''}><span></span></label>
          <button class="btn ghost icon sm" data-remove="${esc(it.file)}" title="Delete">${icon('trash')}</button>
        </div>`;
        })
        .join('') || `<div class="empty small">Nothing matches “${esc(contentFilter)}”.</div>`;
  }

  function paintUpdates() {
    const el = root.querySelector('[data-updates]');
    if (!el) return;
    el.innerHTML = updates.length
      ? `<div class="callout" style="margin-bottom:12px">${icon('download')}<div class="grow">${updates.length} update${updates.length === 1 ? '' : 's'} available</div><button class="btn primary sm" data-update-all>Update all</button></div>`
      : '';
  }

  async function loadContent() {
    try {
      contentItems = await api.content(id, contentType);
    } catch (err) {
      contentItems = [];
      errorToast(err);
    }
    paintContentList();
  }

  // ------------------------------------------------------------ worlds tab
  async function paintWorlds(body) {
    body.innerHTML = `<div class="toolbar"><div class="spacer"></div><button class="btn" data-open-sub="saves">${icon('folder')}Open saves folder</button></div><div class="list" data-worlds><div class="skeleton" style="height:58px"></div></div>`;
    const worlds = await api.worlds(id).catch(() => []);
    const el = body.querySelector('[data-worlds]');
    if (!el) return;
    el.innerHTML = worlds.length
      ? worlds
          .map(
            (w) => `<div class="list-item"><div class="thumb">${w.icon ? `<img src="${esc(fileUrl(w.icon))}" alt="" style="image-rendering:pixelated">` : icon('globe')}</div>
            <div class="grow"><div class="title">${esc(w.name)}</div><div class="sub">Last played ${esc(timeAgo(w.lastPlayed))}</div></div>
            <button class="btn ghost sm" data-open-sub="saves/${esc(w.name)}">${icon('folder')}Open</button></div>`
          )
          .join('')
      : `<div class="empty">${icon('map')}<h3>No worlds yet</h3><p>Worlds you create in this instance will show up here.</p></div>`;
  }

  // ------------------------------------------------------------ settings tab
  function paintSettings(body) {
    const i = inst();
    const total = state.info.totalMemory;
    const maxSlider = Math.max(1024, Math.floor((total * 0.85) / 256) * 256);
    const res = i.resolution || {};
    body.innerHTML = `
      <div class="card">
        <div class="setting"><div class="s-text"><div class="s-title">${icon('cpu')}Custom memory</div><div class="s-desc">Override the global memory setting (${esc(formatMemory(state.settings.memoryMax))}) for this instance.</div></div>
          <div class="s-control"><label class="switch"><input type="checkbox" data-mem-on ${i.memoryMax ? 'checked' : ''}><span></span></label></div></div>
        <div class="setting stack ${i.memoryMax ? '' : 'hidden'}" data-mem-row>
          <div class="row"><input type="range" min="1024" max="${maxSlider}" step="256" value="${i.memoryMax || state.settings.memoryMax}" data-mem><div class="mem-display" data-mem-val>${esc(formatMemory(i.memoryMax || state.settings.memoryMax))}</div></div>
          <div class="mem-scale"><span>1 GB</span><span>${esc(formatMemory(maxSlider))} (of ${esc(formatMemory(total))})</span></div>
        </div>
        <div class="setting stack"><div class="s-text"><div class="s-title">${icon('coffee')}Java executable</div><div class="s-desc">Leave empty to use the Java runtime Lodestone downloads automatically (recommended).</div></div>
          <div class="row"><input class="input mono" data-java placeholder="Automatic" value="${esc(i.javaPath)}"><button class="btn" data-pick-java>Browse…</button></div></div>
        <div class="setting stack"><div class="s-text"><div class="s-title">${icon('code')}Extra JVM arguments</div><div class="s-desc">Added after the global JVM arguments, e.g. <span class="mono">-XX:+UseG1GC</span></div></div>
          <input class="input mono" data-jvm placeholder="None" value="${esc(i.jvmArgs)}"></div>
        <div class="setting stack"><div class="s-text"><div class="s-title">${icon('terminal')}Extra game arguments</div></div>
          <input class="input mono" data-gameargs placeholder="None" value="${esc(i.gameArgs)}"></div>
        <div class="setting"><div class="s-text"><div class="s-title">${icon('monitor')}Window size</div><div class="s-desc">Initial game window size for this instance.</div></div>
          <div class="s-control"><select class="select" data-res-mode style="width:150px">
            <option value="default" ${!i.resolution ? 'selected' : ''}>Use global</option>
            <option value="custom" ${i.resolution && !i.resolution.fullscreen ? 'selected' : ''}>Custom</option>
            <option value="fullscreen" ${i.resolution && i.resolution.fullscreen ? 'selected' : ''}>Fullscreen</option></select>
            <input class="input ${i.resolution && !i.resolution.fullscreen ? '' : 'hidden'}" data-res-w type="number" min="320" style="width:90px" value="${esc(res.width || 1280)}">
            <input class="input ${i.resolution && !i.resolution.fullscreen ? '' : 'hidden'}" data-res-h type="number" min="240" style="width:90px" value="${esc(res.height || 720)}"></div></div>
        <div class="setting"><div class="s-text"><div class="s-title">${icon('server')}Join server on launch</div><div class="s-desc">Connect straight to a server, e.g. <span class="mono">play.example.net</span> or <span class="mono">host:25565</span>.</div></div>
          <div class="s-control"><input class="input" data-server placeholder="Off" style="width:240px" value="${esc(i.autoJoin)}"></div></div>
        <div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn primary" data-save-settings>${icon('save')}Save changes</button></div>
      </div>
      <div class="card" style="margin-top:16px;border-color:rgba(248,113,113,.25)">
        <div class="card-head"><h3>${icon('shield')}Maintenance</h3></div>
        <div class="setting"><div class="s-text"><div class="s-title">Repair game files</div><div class="s-desc">Re-verify every library, asset and the Java runtime, re-downloading anything corrupted.</div></div><div class="s-control"><button class="btn" data-repair>${icon('wrench')}Repair</button></div></div>
        <div class="setting"><div class="s-text"><div class="s-title">Reinstall mod loader</div><div class="s-desc">Re-run the ${esc(i.loader)} installer for this version.</div></div><div class="s-control"><button class="btn" data-reinstall ${i.loader === 'vanilla' ? 'disabled' : ''}>${icon('refresh')}Reinstall</button></div></div>
        <div class="setting"><div class="s-text"><div class="s-title">Delete instance</div><div class="s-desc">Permanently removes this instance and all of its worlds.</div></div><div class="s-control"><button class="btn danger" data-delete>${icon('trash')}Delete</button></div></div>
      </div>`;
    const memOn = body.querySelector('[data-mem-on]');
    const mem = body.querySelector('[data-mem]');
    memOn.addEventListener('change', () => body.querySelector('[data-mem-row]').classList.toggle('hidden', !memOn.checked));
    mem.addEventListener('input', () => (body.querySelector('[data-mem-val]').textContent = formatMemory(Number(mem.value))));
    const resMode = body.querySelector('[data-res-mode]');
    resMode.addEventListener('change', () => {
      const custom = resMode.value === 'custom';
      body.querySelector('[data-res-w]').classList.toggle('hidden', !custom);
      body.querySelector('[data-res-h]').classList.toggle('hidden', !custom);
    });
    body.querySelector('[data-pick-java]').addEventListener('click', async () => {
      try {
        const j = await api.pickJava();
        if (j) {
          body.querySelector('[data-java]').value = j.path;
          toast(`Java ${j.version} selected`, 'success');
        }
      } catch (err) {
        errorToast(err);
      }
    });
    body.querySelector('[data-save-settings]').addEventListener('click', async () => {
      const mode = resMode.value;
      const server = body.querySelector('[data-server]').value.trim();
      if (server && !/^[\w.-]+(:\d{1,5})?$/.test(server)) return toast('Server address should look like host or host:port', 'error');
      const patch = {
        memoryMax: memOn.checked ? Number(mem.value) : null,
        javaPath: body.querySelector('[data-java]').value.trim(),
        jvmArgs: body.querySelector('[data-jvm]').value.trim(),
        gameArgs: body.querySelector('[data-gameargs]').value.trim(),
        resolution: mode === 'default' ? null : mode === 'fullscreen' ? { fullscreen: true } : { width: Number(body.querySelector('[data-res-w]').value) || 1280, height: Number(body.querySelector('[data-res-h]').value) || 720 },
        autoJoin: server,
      };
      try {
        await api.updateInstance(id, patch);
        toast('Settings saved', 'success');
      } catch (err) {
        errorToast(err);
      }
    });
    body.querySelector('[data-repair]').addEventListener('click', () => api.repairInstance(id).catch(errorToast));
    body.querySelector('[data-reinstall]').addEventListener('click', async () => {
      try {
        await api.updateInstance(id, { versionId: null, installed: false });
        await api.installInstance(id);
      } catch (err) {
        errorToast(err);
      }
    });
    body.querySelector('[data-delete]').addEventListener('click', async () => {
      const i2 = inst();
      const ok = await confirmDialog({ title: `Delete ${i2.name}?`, message: 'This permanently deletes the instance folder, including its worlds, mods and settings.', confirm: 'Delete forever', danger: true });
      if (!ok) return;
      try {
        await api.deleteInstance(id);
        toast(`Deleted ${i2.name}`, 'success');
        navigate('instances');
      } catch (err) {
        errorToast(err);
      }
    });
  }

  // ------------------------------------------------------------ painting
  function paintTab() {
    const body = root.querySelector('[data-tab-body]');
    if (unmountConsole) {
      unmountConsole();
      unmountConsole = null;
    }
    if (tab === 'content') {
      body.innerHTML = contentShell();
      paintUpdates();
      loadContent();
    } else if (tab === 'worlds') paintWorlds(body);
    else if (tab === 'logs') {
      body.innerHTML = '<div data-console-host></div>';
      unmountConsole = mountConsole(body.querySelector('[data-console-host]'), id, { compact: true });
    } else if (tab === 'settings') paintSettings(body);
  }

  function paint() {
    if (!inst()) {
      root.innerHTML = `<div class="empty">${icon('alert')}<h3>Instance not found</h3><button class="btn" data-back>Back to library</button></div>`;
      return;
    }
    root.innerHTML = header();
    paintTab();
  }

  const updateLive = () => {
    const i = inst();
    if (!i) return paint();
    const slot = root.querySelector('[data-play-slot]');
    if (slot) slot.innerHTML = playButtonHtml(i);
    const st = root.querySelector('[data-status]');
    if (st) st.textContent = statusText(i);
  };

  // ------------------------------------------------------------ events
  bindPlayButtons(root);
  root.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-back]')) return navigate('instances');
    if (t.closest('[data-edit]')) {
      e.preventDefault();
      return openInstanceDialog({ instance: inst() });
    }
    if (t.closest('[data-folder]')) return api.openPath('instance', id).catch(errorToast);
    const more = t.closest('[data-more]');
    if (more) return instanceMenu({ currentTarget: more }, inst());
    const tb = t.closest('[data-tab]');
    if (tb) {
      tab = tb.dataset.tab;
      root.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b === tb));
      return paintTab();
    }
    const ct = t.closest('[data-ctype]');
    if (ct) {
      contentType = ct.dataset.ctype;
      updates = [];
      return paintTab();
    }
    if (t.closest('[data-browse]')) return navigate('browse', { instanceId: id, type: contentType });
    if (t.closest('[data-add-files]')) {
      try {
        const added = await api.importContent(id, contentType);
        if (added.length) toast(`Added ${added.length} file${added.length === 1 ? '' : 's'}`, 'success');
      } catch (err) {
        errorToast(err);
      }
      return;
    }
    const sub = t.closest('[data-open-sub]');
    if (sub) return api.openPath('instance', id, sub.dataset.openSub).catch(errorToast);
    const mr = t.closest('[data-mr]');
    if (mr) return api.openExternal(`https://modrinth.com/project/${mr.dataset.mr}`);
    const rm = t.closest('[data-remove]');
    if (rm) {
      const item = contentItems.find((x) => x.file === rm.dataset.remove);
      const ok = await confirmDialog({ title: 'Delete file?', message: `Delete ${item ? item.title : rm.dataset.remove} from this instance?`, confirm: 'Delete', danger: true });
      if (ok) await api.removeContent(id, contentType, rm.dataset.remove).catch(errorToast);
      return;
    }
    if (t.closest('[data-check-updates]')) {
      const btn = t.closest('[data-check-updates]');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span>Checking…';
      try {
        updates = await api.checkUpdates(id, contentType);
        toast(updates.length ? `${updates.length} update${updates.length === 1 ? '' : 's'} available` : 'Everything is up to date', updates.length ? 'info' : 'success');
        paintUpdates();
        paintContentList();
      } catch (err) {
        errorToast(err);
      } finally {
        btn.disabled = false;
        btn.innerHTML = `${icon('refresh')}Updates`;
      }
      return;
    }
    if (t.closest('[data-update-all]')) {
      const list = updates;
      updates = [];
      paintUpdates();
      return api.updateContent(id, contentType, list).catch(errorToast);
    }
    const one = t.closest('[data-update-one]');
    if (one) {
      const u = updates.find((x) => x.file === one.dataset.updateOne);
      updates = updates.filter((x) => x !== u);
      paintUpdates();
      if (u) api.updateContent(id, contentType, [u]).catch(errorToast);
    }
  });
  root.addEventListener('change', async (e) => {
    const tg = e.target.closest('[data-toggle]');
    if (tg) {
      try {
        await api.setContentEnabled(id, contentType, tg.dataset.toggle, tg.checked);
      } catch (err) {
        tg.checked = !tg.checked;
        errorToast(err);
      }
    }
  });
  root.addEventListener(
    'input',
    debounce((e) => {
      if (e.target.matches('[data-cfilter]')) {
        contentFilter = e.target.value;
        paintContentList();
      }
    }, 120)
  );
  // Drag & drop files into the content list.
  root.addEventListener('dragover', (e) => {
    const dz = root.querySelector('[data-drop]');
    if (!dz || tab !== 'content') return;
    e.preventDefault();
    dz.classList.add('over');
  });
  root.addEventListener('dragleave', (e) => {
    const dz = root.querySelector('[data-drop]');
    if (dz && !root.contains(e.relatedTarget)) dz.classList.remove('over');
  });
  root.addEventListener('drop', async (e) => {
    const dz = root.querySelector('[data-drop]');
    if (!dz || tab !== 'content') return;
    e.preventDefault();
    dz.classList.remove('over');
    const files = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
    if (!files.length) return;
    try {
      const added = await api.importContent(id, contentType, files);
      toast(added.length ? `Added ${added.length} file${added.length === 1 ? '' : 's'}` : 'No supported files were dropped', added.length ? 'success' : 'error');
    } catch (err) {
      errorToast(err);
    }
  });

  paint();
  const offs = [
    on('instances', () => {
      const i = inst();
      if (!i) return paint();
      // Header details may have changed (name, loader, play time).
      const title = root.querySelector('.inst-head h1');
      if (!title || !title.textContent.includes(i.name) || paint.sig !== `${i.mcVersion}|${i.loader}|${i.loaderVersion}|${i.icon}|${i.playTime}`) {
        paint.sig = `${i.mcVersion}|${i.loader}|${i.loaderVersion}|${i.icon}|${i.playTime}`;
        const keepTab = tab;
        tab = keepTab;
        paint();
      } else updateLive();
    }),
    on('running', updateLive),
    on('tasks', updateLive),
    on('content', (p) => {
      if (p && p.instanceId === id && tab === 'content') loadContent();
    }),
  ];
  paint.sig = inst() ? `${inst().mcVersion}|${inst().loader}|${inst().loaderVersion}|${inst().icon}|${inst().playTime}` : '';
  return () => {
    offs.forEach((f) => f());
    if (unmountConsole) unmountConsole();
  };
}
