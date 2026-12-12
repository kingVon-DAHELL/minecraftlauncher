import { state, on, api, set, navigate, refreshInstances } from '../store.js';
import { icon, logo } from '../icons.js';
import { esc, formatMemory, toast, errorToast, confirmDialog } from '../ui.js';

const SECTIONS = [
  { id: 'general', label: 'General', icon: 'settings' },
  { id: 'java', label: 'Java & Memory', icon: 'coffee' },
  { id: 'game', label: 'Game', icon: 'monitor' },
  { id: 'downloads', label: 'Downloads', icon: 'download' },
  { id: 'developer', label: 'Developer', icon: 'code' },
  { id: 'about', label: 'About', icon: 'info' },
];

const ACCENTS = [
  ['emerald', '#34d399'],
  ['amber', '#fbbf24'],
  ['sky', '#38bdf8'],
  ['rose', '#fb7185'],
  ['violet', '#a78bfa'],
];

let lastSection = 'general';

function row(title, desc, control, { ic = '', cls = '' } = {}) {
  return `<div class="setting ${cls}"><div class="s-text"><div class="s-title">${ic ? icon(ic) : ''}${title}</div>${desc ? `<div class="s-desc">${desc}</div>` : ''}</div><div class="s-control">${control}</div></div>`;
}

function toggle(key, checked, extra = '') {
  return `<label class="switch ${extra}"><input type="checkbox" data-toggle="${key}" ${checked ? 'checked' : ''}><span></span></label>`;
}

export function render(root, params) {
  let section = SECTIONS.some((s) => s.id === params.section) ? params.section : lastSection;
  let javaProbe = null;

  async function save(patch, message) {
    try {
      const next = await api.setSettings(patch);
      set('settings', next);
      if (message) toast(message, 'success', 2200);
      return true;
    } catch (err) {
      errorToast(err);
      paintSection();
      return false;
    }
  }

  function general(s) {
    return `
      <div class="card">
        ${row('Accent colour', 'Pick a highlight colour for the launcher.', `<div class="row" style="gap:8px">${ACCENTS.map(([n, c]) => `<button class="swatch ${s.accent === n ? 'active' : ''}" data-accent="${n}" title="${n}" style="--sw:${c}"></button>`).join('')}</div>`, { ic: 'sparkles' })}
        ${row('When the game starts', 'What the launcher window does after Minecraft opens.', `<select class="select" data-select="afterLaunch" style="width:210px">
            <option value="keep" ${s.afterLaunch === 'keep' ? 'selected' : ''}>Keep the launcher open</option>
            <option value="minimize" ${s.afterLaunch === 'minimize' ? 'selected' : ''}>Minimize, restore on exit</option>
            <option value="close" ${s.afterLaunch === 'close' ? 'selected' : ''}>Close the launcher</option>
          </select>`, { ic: 'play' })}
        ${row('Reduce motion', 'Turn off most animations.', toggle('reduceMotion', s.reduceMotion), { ic: 'zap' })}
        ${row('Show snapshots', 'List snapshot and pre-release versions when creating instances.', toggle('showSnapshots', s.showSnapshots), { ic: 'layers' })}
        ${row('Show old versions', 'List old alpha and beta versions when creating instances.', toggle('showOldVersions', s.showOldVersions), { ic: 'clock' })}
      </div>
      <div class="card" style="margin-top:16px">
        <div class="setting stack">
          <div class="s-text"><div class="s-title">${icon('folder')}Data folder</div><div class="s-desc">Where instances, game files and Java runtimes are kept. Changing it does not move existing files.</div></div>
          <div class="row" style="gap:8px"><input class="input mono grow" value="${esc(s.dataDir)}" readonly data-datadir>
            <button class="btn" data-pick-datadir>${icon('folder')}Change…</button>
            <button class="btn ghost icon" data-open-data title="Open folder">${icon('external')}</button></div>
        </div>
      </div>`;
  }

  function java(s) {
    const total = state.info.totalMemory;
    const maxSlider = Math.max(1024, Math.floor((total * 0.85) / 256) * 256);
    const probe = javaProbe
      ? javaProbe.ok
        ? `<span class="badge accent">${icon('check')}Java ${esc(javaProbe.major)} (${esc(javaProbe.version)})</span>`
        : `<span class="badge danger">${icon('alert')}${esc(javaProbe.error)}</span>`
      : '';
    return `
      <div class="card">
        <div class="setting stack">
          <div class="row" style="justify-content:space-between"><div class="s-text"><div class="s-title">${icon('cpu')}Maximum memory</div><div class="s-desc">How much RAM Minecraft may use. 4–6 GB suits most modpacks; vanilla is happy with 2–4 GB.</div></div>
            <div class="mem-display" data-mem-val>${esc(formatMemory(s.memoryMax))}</div></div>
          <input type="range" min="1024" max="${maxSlider}" step="256" value="${Math.min(s.memoryMax, maxSlider)}" data-mem>
          <div class="mem-scale"><span>1 GB</span><span>Recommended zone ends at ${esc(formatMemory(Math.floor(total / 2)))}</span><span>${esc(formatMemory(maxSlider))} (of ${esc(formatMemory(total))})</span></div>
          ${s.memoryMax > total * 0.6 ? `<div class="callout warn">${icon('alert')}<div>Giving Minecraft most of your RAM can slow down your computer. Leave enough for your system and other apps.</div></div>` : ''}
        </div>
        ${row('Minimum memory', 'Memory reserved when the game starts (-Xms).', `<select class="select" data-select-num="memoryMin" style="width:130px">${[256, 512, 1024, 2048, 4096]
          .filter((v) => v <= s.memoryMax)
          .map((v) => `<option value="${v}" ${s.memoryMin === v ? 'selected' : ''}>${esc(formatMemory(v))}</option>`)
          .join('')}</select>`)}
      </div>
      <div class="card" style="margin-top:16px">
        <div class="setting stack">
          <div class="s-text"><div class="s-title">${icon('coffee')}Java</div><div class="s-desc">Leave empty and Lodestone downloads the right Java for each Minecraft version automatically (recommended).</div></div>
          <div class="row" style="gap:8px"><input class="input mono grow" data-java placeholder="Automatic" value="${esc(s.javaPath)}" spellcheck="false">
            <button class="btn" data-pick-java>${icon('folder')}Browse…</button>
            <button class="btn ghost" data-test-java ${s.javaPath ? '' : 'disabled'}>Test</button>
            ${s.javaPath ? `<button class="btn ghost icon" data-clear-java title="Use automatic Java">${icon('x')}</button>` : ''}</div>
          <div>${probe}</div>
        </div>
        <div class="setting stack">
          <div class="s-text"><div class="s-title">${icon('terminal')}JVM arguments</div><div class="s-desc">Extra arguments for every instance (instances can add their own). Memory flags are set above. Example: <code>-XX:+UseZGC</code></div></div>
          <textarea class="input mono" rows="3" data-jvm spellcheck="false" placeholder="No extra arguments">${esc(s.jvmArgs)}</textarea>
        </div>
      </div>`;
  }

  function game(s) {
    const r = s.resolution;
    const custom = !!r;
    return `
      <div class="card">
        ${row('Custom window size', 'Start the game at a specific size, or fullscreen. Off uses the game default (854×480).', toggle('resolution', custom), { ic: 'monitor' })}
        <div class="setting ${custom ? '' : 'hidden'}" data-res-row>
          <div class="s-text"><div class="s-title">Window</div></div>
          <div class="s-control">
            <input class="input" type="number" min="320" max="7680" style="width:96px" data-res-w value="${esc(r && r.width ? r.width : 1280)}" ${r && r.fullscreen ? 'disabled' : ''}>
            <span class="muted">×</span>
            <input class="input" type="number" min="240" max="4320" style="width:96px" data-res-h value="${esc(r && r.height ? r.height : 720)}" ${r && r.fullscreen ? 'disabled' : ''}>
            <div class="row small" style="gap:8px;margin-left:8px"><label class="switch"><input type="checkbox" data-res-full ${r && r.fullscreen ? 'checked' : ''}><span></span></label>Fullscreen</div>
          </div>
        </div>
      </div>
      <div class="callout" style="margin-top:16px">${icon('info')}<div>Each instance can override memory, Java, arguments and window size in its own <b>Settings</b> tab.</div></div>`;
  }

  function downloads(s) {
    return `
      <div class="card">
        <div class="setting stack">
          <div class="row" style="justify-content:space-between"><div class="s-text"><div class="s-title">${icon('download')}Parallel downloads</div><div class="s-desc">How many files are downloaded at once. Lower this on slow or unstable connections.</div></div>
            <div class="mem-display" data-conc-val>${esc(s.concurrentDownloads)}</div></div>
          <input type="range" min="1" max="64" step="1" value="${esc(s.concurrentDownloads)}" data-conc>
          <div class="mem-scale"><span>1</span><span>16 (default)</span><span>64</span></div>
        </div>
      </div>
      <div class="callout" style="margin-top:16px">${icon('shield')}<div>Every game file is checked against Mojang's published SHA-1 hashes. If something looks broken, use <b>Repair</b> on the instance to re-verify all files.</div></div>`;
  }

  function developer(s) {
    return `
      <div class="card" style="${s.developerMode ? 'border-color:rgba(192,132,252,0.4)' : ''}">
        ${row(`Developer Mode ${s.developerMode ? '<span class="badge dev">On</span>' : ''}`, 'Play with any username without signing in, add offline accounts, see full launch commands and the launcher log, and open DevTools (F12).', toggle('developerMode', s.developerMode, 'dev'), { ic: 'code' })}
      </div>
      ${
        s.developerMode
          ? `<div class="callout dev" style="margin-top:16px">${icon('code')}<div><b>Developer Mode is on.</b> Type any name into <b>Play as</b> on the Home screen to launch as that player, or add an offline account in <b>Accounts</b>. Offline players can use singleplayer, LAN and offline-mode servers.</div></div>
      <div class="card" style="margin-top:16px">
        ${row('Default “Play as” name', 'Pre-filled on the Home screen. Leave empty to use your selected account.', `<input class="input" style="width:200px" maxlength="16" data-offline-default value="${esc(s.lastOfflineName)}" placeholder="Selected account" spellcheck="false">`, { ic: 'user' })}
        ${row('Developer tools', 'Inspect the launcher interface.', `<button class="btn" data-devtools>${icon('bug')}Toggle DevTools</button>`, { ic: 'bug' })}
        ${row('Launcher log', 'Everything the launcher does: downloads, installs, Java, launches.', `<button class="btn" data-launcher-log>${icon('terminal')}Open</button>`, { ic: 'terminal' })}
        ${row('Data folder', '', `<button class="btn" data-open-data>${icon('folder')}Open</button>`, { ic: 'folder' })}
        <div class="setting stack">
          <div class="s-text"><div class="s-title">${icon('key')}Custom Microsoft client ID</div><div class="s-desc">Use your own Azure app registration for Microsoft sign-in. Leave empty for the default. Existing Microsoft accounts need to sign in again after changing this.</div></div>
          <div class="row" style="gap:8px"><input class="input mono grow" data-client-id value="${esc(s.msClientId)}" placeholder="Default" spellcheck="false"><button class="btn" data-save-client>Save</button></div>
        </div>
      </div>`
          : ''
      }`;
  }

  function about() {
    const i = state.info;
    return `
      <div class="card" style="display:flex;gap:20px;align-items:center">
        <div style="width:72px;height:72px;flex:none">${logo('about-logo')}</div>
        <div>
          <div style="font-size:22px;font-weight:800">Lodestone Launcher</div>
          <div class="muted">Version ${esc(i.version)}</div>
          <div class="tiny muted" style="margin-top:4px">Electron ${esc(i.electron)} · ${esc(i.platform)} ${esc(i.arch)} · ${esc(i.cpus)} CPU threads · ${esc(formatMemory(i.totalMemory))} RAM</div>
        </div>
      </div>
      <div class="card" style="margin-top:16px">
        ${row('Mod browser', 'Mods, modpacks, resource packs and shaders are provided by Modrinth.', `<button class="btn ghost" data-ext="https://modrinth.com">${icon('external')}modrinth.com</button>`, { ic: 'puzzle' })}
        ${row('Keyboard shortcuts', '', `<div class="row small" style="gap:14px"><span><kbd>Ctrl</kbd> <kbd>K</kbd> Search mods</span><span><kbd>Ctrl</kbd> <kbd>,</kbd> Settings</span></div>`, { ic: 'hash' })}
      </div>
      <p class="tiny muted" style="margin-top:16px">Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft. Minecraft is a trademark of Mojang Synergies AB.</p>`;
  }

  const builders = { general, java, game, downloads, developer, about };

  function paintSection() {
    const s = state.settings;
    const host = root.querySelector('[data-section]');
    if (!host) return;
    host.innerHTML = `<h2 style="margin:0 0 14px">${esc(SECTIONS.find((x) => x.id === section).label)}</h2>${builders[section](s)}`;
  }

  function paint() {
    root.innerHTML = `
      <div class="page-head"><div><h1>Settings</h1><p>Global options for every instance.</p></div></div>
      <div class="settings-layout">
        <nav class="settings-nav">${SECTIONS.map((x) => `<button data-sec="${x.id}" class="${x.id === section ? 'active' : ''} ${x.id === 'developer' ? 'dev-nav' : ''}">${icon(x.icon)}${x.label}</button>`).join('')}</nav>
        <div data-section></div>
      </div>`;
    paintSection();
  }

  // ------------------------------------------------------------ events
  root.addEventListener('click', async (e) => {
    const t = e.target;
    const sec = t.closest('[data-sec]');
    if (sec) {
      section = lastSection = sec.dataset.sec;
      root.querySelectorAll('[data-sec]').forEach((b) => b.classList.toggle('active', b === sec));
      javaProbe = null;
      return paintSection();
    }
    const acc = t.closest('[data-accent]');
    if (acc && acc.classList.contains('swatch')) return save({ accent: acc.dataset.accent });
    if (t.closest('[data-open-data]')) return api.openPath('data').catch(errorToast);
    if (t.closest('[data-pick-datadir]')) {
      const dir = await api.pickDirectory('Choose a data folder').catch(errorToast);
      if (!dir || dir === state.settings.dataDir) return;
      const ok = await confirmDialog({ title: 'Change data folder', message: `Use ${dir} for instances and game files?`, detail: 'Instances in the current folder will not be moved; they stay where they are and reappear if you switch back.', confirm: 'Change folder' });
      if (ok && (await save({ dataDir: dir }, 'Data folder changed'))) await refreshInstances().catch(errorToast);
      return;
    }
    if (t.closest('[data-pick-java]')) {
      try {
        const res = await api.pickJava();
        if (!res) return;
        javaProbe = { ok: true, major: res.major, version: res.version };
        await save({ javaPath: res.path }, `Using Java ${res.major}`);
      } catch (err) {
        errorToast(err);
      }
      return;
    }
    if (t.closest('[data-clear-java]')) {
      javaProbe = null;
      return save({ javaPath: '' }, 'Using automatic Java');
    }
    if (t.closest('[data-test-java]')) {
      const p = state.settings.javaPath;
      const res = await api.probeJava(p).catch(() => null);
      javaProbe = res ? { ok: true, ...res } : { ok: false, error: 'Not a working Java executable' };
      return paintSection();
    }
    if (t.closest('[data-devtools]')) return api.toggleDevTools();
    if (t.closest('[data-launcher-log]')) return navigate('console', { instanceId: '__launcher' });
    if (t.closest('[data-save-client]')) {
      const v = root.querySelector('[data-client-id]').value.trim();
      if (/[^A-Za-z0-9-]/.test(v)) return toast('Client IDs only contain letters, numbers and dashes', 'error');
      return save({ msClientId: v }, v ? 'Custom client ID saved' : 'Using the default client ID');
    }
    const ext = t.closest('[data-ext]');
    if (ext) return api.openExternal(ext.dataset.ext);
  });

  root.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.matches('[data-toggle]')) {
      const key = t.dataset.toggle;
      if (key === 'resolution') {
        root.querySelector('[data-res-row]').classList.toggle('hidden', !t.checked);
        return save({ resolution: t.checked ? { width: 1280, height: 720, fullscreen: false } : null });
      }
      if (key === 'developerMode' && t.checked) {
        const ok = await confirmDialog({
          title: 'Turn on Developer Mode?',
          message: 'Developer Mode lets you launch the game with any username, without signing in. It is meant for testing mods, servers and builds.',
          detail: 'Offline players cannot join online-mode servers or Realms. Please support the game by owning a copy.',
          confirm: 'Turn on',
        });
        if (!ok) {
          t.checked = false;
          return;
        }
      }
      await save({ [key]: t.checked }, key === 'developerMode' ? `Developer Mode ${t.checked ? 'on' : 'off'}` : null);
      if (key === 'developerMode') paintSection();
      return;
    }
    if (t.matches('[data-select]')) return save({ [t.dataset.select]: t.value });
    if (t.matches('[data-select-num]')) return save({ [t.dataset.selectNum]: Number(t.value) });
    if (t.matches('[data-mem]')) {
      await save({ memoryMax: Number(t.value) });
      return paintSection();
    }
    if (t.matches('[data-conc]')) return save({ concurrentDownloads: Number(t.value) });
    if (t.matches('[data-jvm]')) return save({ jvmArgs: t.value.trim() }, 'JVM arguments saved');
    if (t.matches('[data-java]')) {
      javaProbe = null;
      const v = t.value.trim();
      if (v) {
        const res = await api.probeJava(v).catch(() => null);
        if (!res) {
          javaProbe = { ok: false, error: 'Not a working Java executable' };
          return paintSection();
        }
        javaProbe = { ok: true, ...res };
      }
      return save({ javaPath: v });
    }
    if (t.matches('[data-res-w], [data-res-h], [data-res-full]')) {
      const full = root.querySelector('[data-res-full]').checked;
      const w = Number(root.querySelector('[data-res-w]').value);
      const hh = Number(root.querySelector('[data-res-h]').value);
      root.querySelector('[data-res-w]').disabled = full;
      root.querySelector('[data-res-h]').disabled = full;
      if (!full && (w < 320 || hh < 240)) return toast('The window must be at least 320×240', 'error');
      return save({ resolution: { width: w || 1280, height: hh || 720, fullscreen: full } });
    }
    if (t.matches('[data-offline-default]')) {
      const v = t.value.trim();
      if (/\s/.test(v)) return toast('Usernames cannot contain spaces', 'error');
      return save({ lastOfflineName: v }, 'Saved');
    }
  });

  root.addEventListener('input', (e) => {
    const t = e.target;
    if (t.matches('[data-mem]')) root.querySelector('[data-mem-val]').textContent = formatMemory(Number(t.value));
    if (t.matches('[data-conc]')) root.querySelector('[data-conc-val]').textContent = t.value;
  });

  paint();
  const off = on('settings', () => {
    // Only repaint when focus is not inside a text field, to avoid clobbering typing.
    const a = document.activeElement;
    if (a && root.contains(a) && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type !== 'checkbox' && a.type !== 'range'))) return;
    paintSection();
  });
  return off;
}
