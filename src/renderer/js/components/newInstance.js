import { state, set, api, navigate, refreshInstances } from '../store.js';
import { icon, blockIcon, BLOCK_NAMES, loaderIcon } from '../icons.js';
import { esc, modal, toast, errorToast, LOADER_NAMES } from '../ui.js';

export async function loadMcVersions() {
  if (!state.mcVersions) set('mcVersions', await api.mcVersions());
  return state.mcVersions;
}

const LOADER_DESC = {
  vanilla: 'No mods',
  fabric: 'Lightweight',
  quilt: 'Fabric-compatible',
  forge: 'Classic modding',
  neoforge: 'Modern Forge',
};

/**
 * Create / edit instance dialog.
 * opts.instance: edit an existing instance (version + loader changes)
 * opts.preset: { mcVersion, loader } to preselect
 */
export function openInstanceDialog(opts = {}) {
  const editing = opts.instance || null;
  const form = {
    name: editing ? editing.name : '',
    icon: editing ? editing.icon : BLOCK_NAMES[Math.floor(Math.random() * 6)],
    mcVersion: editing ? editing.mcVersion : (opts.preset && opts.preset.mcVersion) || null,
    loader: editing ? editing.loader : (opts.preset && opts.preset.loader) || 'vanilla',
    loaderVersion: editing ? editing.loaderVersion : null,
    showSnapshots: state.settings.showSnapshots,
    showOld: state.settings.showOldVersions,
    nameTouched: !!editing,
  };
  let loaderGames = null; // supported MC versions for the chosen loader
  let loaderVersions = [];

  const m = modal({
    title: editing ? `Edit ${editing.name}` : 'New instance',
    size: 'wide',
    body: `
      <div class="row" style="align-items:flex-start;gap:18px">
        <div class="col" style="gap:8px;align-items:center">
          <div class="inst-icon xl block" data-icon-preview></div>
        </div>
        <div class="col grow">
          <div class="field"><label for="ni-name">Name</label><input class="input" id="ni-name" maxlength="64" placeholder="My world" value="${esc(form.name)}"></div>
          <div class="icon-picker" data-icons>${BLOCK_NAMES.map((n) => `<button type="button" data-icon="${n}" title="${n}">${blockIcon(n)}</button>`).join('')}</div>
        </div>
      </div>
      <div class="field"><label>Mod loader</label>
        <div class="loader-picker" data-loaders>${Object.keys(LOADER_NAMES)
          .map((l) => `<button type="button" class="loader-opt" data-loader="${l}">${loaderIcon(l)}${LOADER_NAMES[l]}<small>${LOADER_DESC[l]}</small></button>`)
          .join('')}</div>
      </div>
      <div class="grid-2">
        <div class="field"><label for="ni-version">Minecraft version</label>
          <select class="select" id="ni-version"><option>Loading…</option></select>
          <div class="row small" style="gap:14px;margin-top:4px">
            <label class="row" style="gap:6px;cursor:pointer"><input type="checkbox" id="ni-snap" ${form.showSnapshots ? 'checked' : ''}> Snapshots</label>
            <label class="row" style="gap:6px;cursor:pointer"><input type="checkbox" id="ni-old" ${form.showOld ? 'checked' : ''}> Alpha &amp; beta</label>
          </div>
        </div>
        <div class="field" data-lv-field><label for="ni-lv">Loader version</label>
          <select class="select" id="ni-lv" disabled><option>—</option></select>
          <div class="hint" data-lv-hint></div>
        </div>
      </div>
      ${editing ? `<div class="callout warn">${icon('alert')}<div>Changing the version or loader keeps your worlds and configs, but mods may not be compatible with the new version.</div></div>` : ''}`,
    footer: `
      ${editing ? '' : `<button class="btn ghost" data-import style="margin-right:auto">${icon('upload')}Import .mrpack</button>`}
      <button class="btn ghost" data-close>Cancel</button>
      <button class="btn primary" data-create>${editing ? `${icon('save')}Save` : `${icon('plus')}Create`}</button>`,
  });
  const el = m.el;
  const nameInput = el.querySelector('#ni-name');
  const versionSel = el.querySelector('#ni-version');
  const lvSel = el.querySelector('#ni-lv');
  const lvHint = el.querySelector('[data-lv-hint]');

  const paintIcon = () => {
    el.querySelector('[data-icon-preview]').innerHTML = blockIcon(BLOCK_NAMES.includes(form.icon) ? form.icon : 'grass');
    el.querySelectorAll('[data-icon]').forEach((b) => b.classList.toggle('active', b.dataset.icon === form.icon));
  };
  const paintLoaders = () => el.querySelectorAll('[data-loader]').forEach((b) => b.classList.toggle('active', b.dataset.loader === form.loader));

  const autoName = () => {
    if (form.nameTouched) return;
    const ln = form.loader !== 'vanilla' ? ` ${LOADER_NAMES[form.loader]}` : '';
    nameInput.value = form.mcVersion ? `${form.mcVersion}${ln}` : '';
  };

  async function fillVersions() {
    const data = await loadMcVersions();
    let list = data.versions;
    if (!form.showSnapshots) list = list.filter((v) => v.type !== 'snapshot');
    if (!form.showOld) list = list.filter((v) => v.type !== 'old_alpha' && v.type !== 'old_beta');
    if (form.loader !== 'vanilla' && loaderGames) {
      const supported = new Set(loaderGames);
      list = list.filter((v) => supported.has(v.id));
    }
    if (!list.length) {
      versionSel.innerHTML = '<option value="">No versions available</option>';
      form.mcVersion = null;
      return;
    }
    if (!form.mcVersion || !list.some((v) => v.id === form.mcVersion)) {
      const rel = list.find((v) => v.type === 'release');
      form.mcVersion = (rel || list[0]).id;
    }
    const label = (v) => (v.type === 'release' ? v.id : `${v.id} (${v.type.replace('old_', '')})`);
    versionSel.innerHTML = list
      .map((v) => `<option value="${esc(v.id)}" ${v.id === form.mcVersion ? 'selected' : ''}>${esc(label(v))}${v.id === data.latest.release ? ' — latest' : ''}</option>`)
      .join('');
    autoName();
  }

  async function fillLoaderVersions() {
    if (form.loader === 'vanilla') {
      lvSel.innerHTML = '<option>Not needed</option>';
      lvSel.disabled = true;
      lvHint.textContent = '';
      return;
    }
    lvSel.disabled = true;
    lvSel.innerHTML = '<option>Loading…</option>';
    try {
      loaderVersions = await api.loaderVersions(form.loader, form.mcVersion);
    } catch (err) {
      loaderVersions = [];
      lvHint.textContent = err.message;
    }
    if (!loaderVersions.length) {
      lvSel.innerHTML = `<option value="">Not available for ${esc(form.mcVersion)}</option>`;
      form.loaderVersion = null;
      return;
    }
    const keep = loaderVersions.some((v) => v.version === form.loaderVersion);
    if (!keep) form.loaderVersion = (loaderVersions.find((v) => v.recommended) || loaderVersions[0]).version;
    lvSel.innerHTML = loaderVersions
      .map(
        (v) =>
          `<option value="${esc(v.version)}" ${v.version === form.loaderVersion ? 'selected' : ''}>${esc(v.display || v.version)}${v.recommended ? ' — recommended' : v.latest ? ' — latest' : !v.stable ? ' (beta)' : ''}</option>`
      )
      .join('');
    lvSel.disabled = false;
    lvHint.textContent = `${loaderVersions.length} version${loaderVersions.length === 1 ? '' : 's'} available`;
  }

  async function onLoaderChange() {
    paintLoaders();
    loaderGames = null;
    if (form.loader !== 'vanilla') {
      versionSel.innerHTML = '<option>Loading…</option>';
      try {
        loaderGames = await api.loaderGames(form.loader);
      } catch (err) {
        errorToast(err);
      }
    }
    await fillVersions();
    await fillLoaderVersions();
  }

  el.querySelector('[data-icons]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-icon]');
    if (!b) return;
    form.icon = b.dataset.icon;
    paintIcon();
  });
  el.querySelector('[data-loaders]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-loader]');
    if (!b || b.dataset.loader === form.loader) return;
    form.loader = b.dataset.loader;
    form.loaderVersion = null;
    autoName();
    onLoaderChange();
  });
  nameInput.addEventListener('input', () => {
    form.nameTouched = nameInput.value.trim().length > 0;
    nameInput.classList.remove('invalid');
  });
  versionSel.addEventListener('change', () => {
    form.mcVersion = versionSel.value;
    autoName();
    fillLoaderVersions();
  });
  lvSel.addEventListener('change', () => (form.loaderVersion = lvSel.value));
  el.querySelector('#ni-snap').addEventListener('change', (e) => {
    form.showSnapshots = e.target.checked;
    fillVersions().then(fillLoaderVersions);
  });
  el.querySelector('#ni-old').addEventListener('change', (e) => {
    form.showOld = e.target.checked;
    fillVersions().then(fillLoaderVersions);
  });
  const importBtn = el.querySelector('[data-import]');
  if (importBtn)
    importBtn.addEventListener('click', async () => {
      m.close();
      try {
        const inst = await api.importModpack();
        if (inst) toast(`Importing ${inst.name}…`, 'info');
      } catch (err) {
        errorToast(err);
      }
    });

  el.querySelector('[data-create]').addEventListener('click', async () => {
    const name = nameInput.value.trim() || form.mcVersion;
    if (!form.mcVersion) return toast('Choose a Minecraft version', 'error');
    if (form.loader !== 'vanilla' && !form.loaderVersion) return toast(`${LOADER_NAMES[form.loader]} is not available for this version`, 'error');
    const btn = el.querySelector('[data-create]');
    btn.disabled = true;
    try {
      if (editing) {
        const patch = { name, icon: form.icon, mcVersion: form.mcVersion, loader: form.loader, loaderVersion: form.loader === 'vanilla' ? null : form.loaderVersion };
        await api.updateInstance(editing.id, patch);
        toast('Instance updated', 'success');
      } else {
        const inst = await api.createInstance({ name, icon: form.icon, mcVersion: form.mcVersion, loader: form.loader, loaderVersion: form.loaderVersion });
        await api.setSettings({ selectedInstance: inst.id }).then((s) => set('settings', s));
        await refreshInstances();
        toast(`Created ${inst.name}. Downloading game files…`, 'success');
        if (opts.openAfter !== false) navigate('instance', { id: inst.id });
      }
      m.close(true);
    } catch (err) {
      btn.disabled = false;
      errorToast(err);
    }
  });

  paintIcon();
  paintLoaders();
  onLoaderChange().catch(errorToast);
  return m.done;
}
