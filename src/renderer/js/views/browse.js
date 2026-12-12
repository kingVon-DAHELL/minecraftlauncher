import { state, on, api, navigate, selectedInstance } from '../store.js';
import { icon } from '../icons.js';
import { openInstanceDialog } from '../components/newInstance.js';
import { esc, formatNumber, timeAgo, modal, toast, errorToast, renderMarkdown, lightbox, debounce, LOADER_NAMES } from '../ui.js';

const TYPES = [
  { type: 'mod', label: 'Mods', icon: 'puzzle' },
  { type: 'modpack', label: 'Modpacks', icon: 'package' },
  { type: 'resourcepack', label: 'Resource Packs', icon: 'image' },
  { type: 'shader', label: 'Shaders', icon: 'sparkles' },
];
const SORTS = [
  ['relevance', 'Relevance'],
  ['downloads', 'Downloads'],
  ['follows', 'Follows'],
  ['newest', 'Newest'],
  ['updated', 'Recently updated'],
];
const PAGE = 20;

// Remember the last browse state while the app is open.
const memory = { type: 'mod', query: '', index: 'relevance', categories: [], targetId: undefined, compatibleOnly: true, page: 0 };

export function render(root, params) {
  if (params.type) memory.type = params.type;
  if (params.instanceId) memory.targetId = params.instanceId;
  // Default install target: the selected instance, but prefer one with a mod loader for mods.
  const defaultTarget = () => {
    const sel = selectedInstance();
    if (sel && (sel.loader !== 'vanilla' || memory.type !== 'mod')) return sel.id;
    const modded = state.instances.find((i) => i.loader !== 'vanilla');
    return modded ? modded.id : sel ? sel.id : null;
  };
  if (memory.targetId === undefined || (memory.targetId && !state.instances.some((i) => i.id === memory.targetId))) memory.targetId = defaultTarget();

  let results = null;
  let total = 0;
  let loading = false;
  let error = null;
  let installed = {};
  let categories = [];
  let reqId = 0;
  const installing = new Set();

  const target = () => (memory.type === 'modpack' ? null : state.instances.find((i) => i.id === memory.targetId) || null);
  // Mods can't go into a vanilla instance.
  const blocked = () => {
    const t = target();
    return !!(t && memory.type === 'mod' && t.loader === 'vanilla');
  };

  root.innerHTML = `
    <div class="page-head" style="margin-bottom:6px"><div><h1>Mods</h1><p>Browse and install content from <a href="#" data-mr-home>Modrinth</a>.</p></div>
      <div class="segmented" data-types>${TYPES.map((t) => `<button data-type="${t.type}">${icon(t.icon)}${t.label}</button>`).join('')}</div></div>
    <div class="browse-bar">
      <div class="input-icon search">${icon('search')}<input class="input" data-query placeholder="Search Modrinth…  (Ctrl+K)" spellcheck="false"></div>
      <div data-target-wrap></div>
      <select class="select" data-sort style="width:170px">${SORTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
    </div>
    <div class="row wrap" style="margin-bottom:12px;gap:8px" data-filters></div>
    <div class="results" data-results></div>
    <div class="pager" data-pager></div>`;

  const qInput = root.querySelector('[data-query]');
  qInput.value = memory.query;
  root.querySelector('[data-sort]').value = memory.index;

  function paintTypes() {
    root.querySelectorAll('[data-type]').forEach((b) => b.classList.toggle('active', b.dataset.type === memory.type));
  }

  function paintTarget() {
    const wrap = root.querySelector('[data-target-wrap]');
    if (memory.type === 'modpack') {
      wrap.innerHTML = `<span class="badge info">${icon('info')}Modpacks install as a new instance</span>`;
      return;
    }
    const opts = state.instances
      .map((i) => `<option value="${esc(i.id)}" ${i.id === memory.targetId ? 'selected' : ''}>${esc(i.name)} · ${esc(i.mcVersion)} ${esc(LOADER_NAMES[i.loader])}</option>`)
      .join('');
    wrap.innerHTML = state.instances.length
      ? `<div class="row" style="gap:8px"><span class="small muted">Install to</span><select class="select" data-target style="width:270px">${opts}</select></div>`
      : `<button class="btn" data-create-first>${icon('plus')}Create an instance first</button>`;
  }

  function paintFilters() {
    const el = root.querySelector('[data-filters]');
    const t = target();
    const typeCats = categories.filter((c) => c.project_type === memory.type && c.header === 'categories');
    const compat =
      memory.type !== 'modpack' && t
        ? `<button class="chip ${memory.compatibleOnly ? 'active' : ''}" data-compat title="Only show results for this instance's version and loader">${icon('filter')}Compatible with ${esc(t.mcVersion)}${memory.type === 'mod' && t.loader !== 'vanilla' ? ` ${esc(LOADER_NAMES[t.loader])}` : ''}</button>`
        : '';
    el.innerHTML = `${compat}${typeCats
      .slice(0, 18)
      .map((c) => `<button class="chip ${memory.categories.includes(c.name) ? 'active' : ''}" data-cat="${esc(c.name)}">${esc(c.name.replace(/-/g, ' '))}</button>`)
      .join('')}`;
  }

  function resultHtml(hit) {
    const t = target();
    const isInstalled = t && installed[hit.project_id];
    const busy = installing.has(hit.project_id);
    let action;
    if (memory.type === 'modpack') action = `<button class="btn primary sm" data-install="${esc(hit.project_id)}" ${busy ? 'disabled' : ''}>${busy ? '<span class="spinner"></span>' : icon('download')}Install</button>`;
    else if (!t) action = '';
    else if (blocked()) action = `<button class="btn sm" disabled title="Vanilla instances can't load mods">${icon('download')}Install</button>`;
    else if (isInstalled) action = `<span class="badge accent">${icon('check')}Installed</span>`;
    else action = `<button class="btn primary sm" data-install="${esc(hit.project_id)}" ${busy ? 'disabled' : ''}>${busy ? '<span class="spinner"></span>Installing' : `${icon('download')}Install`}</button>`;
    const loaders = (hit.display_categories || hit.categories || []).filter((c) => ['fabric', 'forge', 'neoforge', 'quilt'].includes(c));
    const cats = (hit.display_categories || []).filter((c) => !loaders.includes(c)).slice(0, 3);
    return `<div class="result" data-project="${esc(hit.project_id)}">
      <div class="icon">${hit.icon_url ? `<img src="${esc(hit.icon_url)}" alt="" loading="lazy">` : icon('cube')}</div>
      <div class="body">
        <div class="title-row"><span class="title">${esc(hit.title)}</span><span class="author">by ${esc(hit.author)}</span></div>
        <div class="desc">${esc(hit.description)}</div>
        <div class="stats">
          <span title="Downloads">${icon('download')}${esc(formatNumber(hit.downloads))}</span>
          <span title="Followers">${icon('heart')}${esc(formatNumber(hit.follows))}</span>
          <span title="Updated">${icon('refresh')}${esc(timeAgo(hit.date_modified))}</span>
          ${loaders.map((l) => `<span class="badge ${esc(l)}">${esc(LOADER_NAMES[l] || l)}</span>`).join('')}
          ${cats.map((c) => `<span class="badge">${esc(c.replace(/-/g, ' '))}</span>`).join('')}
        </div>
      </div>
      <div class="side">${action}</div>
    </div>`;
  }

  function paintResults() {
    const el = root.querySelector('[data-results]');
    const pager = root.querySelector('[data-pager]');
    if (loading && !results) {
      el.innerHTML = Array.from({ length: 6 }, () => '<div class="skeleton" style="height:94px"></div>').join('');
      pager.innerHTML = '';
      return;
    }
    if (error) {
      el.innerHTML = `<div class="empty">${icon('alertCircle')}<h3>Couldn't reach Modrinth</h3><p class="selectable">${esc(error)}</p><button class="btn" data-retry>${icon('refresh')}Try again</button></div>`;
      pager.innerHTML = '';
      return;
    }
    if (!results || !results.length) {
      el.innerHTML = `<div class="empty">${icon('search')}<h3>No results</h3><p>Try a different search${memory.compatibleOnly && target() ? ', or turn off the “Compatible” filter' : ''}.</p></div>`;
      pager.innerHTML = '';
      return;
    }
    const t = target();
    const notice = blocked()
      ? `<div class="callout warn">${icon('alert')}<div><b>${esc(t.name)}</b> is a vanilla instance, so it can't load mods. Pick another instance above, or <a href="#" data-edit-target>add a mod loader</a> to it.</div></div>`
      : '';
    el.innerHTML = notice + results.map(resultHtml).join('');
    const pages = Math.ceil(total / PAGE);
    pager.innerHTML = pages > 1
      ? `<button class="btn sm" data-page="${memory.page - 1}" ${memory.page === 0 ? 'disabled' : ''}>${icon('chevronLeft')}Previous</button>
         <span class="small muted">Page ${memory.page + 1} of ${formatNumber(pages)} · ${formatNumber(total)} results</span>
         <button class="btn sm" data-page="${memory.page + 1}" ${memory.page + 1 >= pages ? 'disabled' : ''}>Next${icon('chevronRight')}</button>`
      : `<span class="small muted">${formatNumber(total)} result${total === 1 ? '' : 's'}</span>`;
  }

  async function refreshInstalled() {
    const t = target();
    installed = t ? await api.installedIds(t.id).catch(() => ({})) : {};
  }

  async function search() {
    const my = ++reqId;
    loading = true;
    error = null;
    paintResults();
    const t = target();
    const params = { query: memory.query, type: memory.type, index: memory.index, categories: memory.categories, offset: memory.page * PAGE, limit: PAGE };
    if (t && memory.compatibleOnly && memory.type !== 'modpack') {
      params.gameVersion = t.mcVersion;
      if (memory.type === 'mod') params.loader = t.loader;
    }
    try {
      const [res] = await Promise.all([api.search(params), refreshInstalled()]);
      if (my !== reqId) return;
      results = res.hits;
      total = res.total_hits;
    } catch (err) {
      if (my !== reqId) return;
      error = err.message;
      results = null;
    } finally {
      if (my === reqId) {
        loading = false;
        paintResults();
      }
    }
  }

  async function install(projectId, versionId) {
    if (memory.type === 'modpack') {
      installing.add(projectId);
      paintResults();
      try {
        const inst = await api.installModpack({ projectId, versionId });
        toast(`${inst.name} is ready to play`, 'success');
      } catch (err) {
        errorToast(err, 'Modpack install failed: ');
      } finally {
        installing.delete(projectId);
        paintResults();
      }
      return;
    }
    const t = target();
    if (!t) return toast('Create an instance first', 'error');
    if (memory.type === 'mod' && t.loader === 'vanilla') {
      return toast(`${t.name} is a vanilla instance. Edit it to add a mod loader before installing mods.`, 'error', 6000);
    }
    installing.add(projectId);
    paintResults();
    try {
      const res = await api.installContent(t.id, { projectId, versionId, type: memory.type });
      const extra = res.installed.length > 1 ? ` with ${res.installed.length - 1} dependenc${res.installed.length === 2 ? 'y' : 'ies'}` : '';
      toast(`Installed ${res.installed[0].title}${extra} to ${t.name}`, 'success');
      if (res.skipped.length) toast(`Some dependencies could not be installed: ${res.skipped.join('; ')}`, 'error', 8000);
      await refreshInstalled();
    } catch (err) {
      errorToast(err, 'Install failed: ');
    } finally {
      installing.delete(projectId);
      paintResults();
    }
  }

  // ---------------------------------------------------------- project details
  async function openProject(projectId) {
    const m = modal({ title: 'Loading…', size: 'xwide', body: '<div class="skeleton" style="height:120px"></div><div class="skeleton" style="height:300px"></div>' });
    let project;
    try {
      project = await api.project(projectId);
    } catch (err) {
      m.el.querySelector('.modal-body').innerHTML = `<div class="empty">${icon('alertCircle')}<h3>Couldn't load project</h3><p>${esc(err.message)}</p></div>`;
      return;
    }
    const t = target();
    m.el.querySelector('.modal-head h2').textContent = project.title;
    const body = m.el.querySelector('.modal-body');
    const links = [
      ['Modrinth', `https://modrinth.com/${project.project_type}/${project.slug}`],
      ['Source', project.source_url],
      ['Issues', project.issues_url],
      ['Wiki', project.wiki_url],
      ['Discord', project.discord_url],
    ].filter(([, u]) => u);
    body.innerHTML = `
      <div class="project-head">
        <div class="icon">${project.icon_url ? `<img src="${esc(project.icon_url)}" alt="">` : ''}</div>
        <div class="grow">
          <p style="margin:0 0 8px" class="selectable">${esc(project.description)}</p>
          <div class="row wrap" style="gap:8px">
            <span class="badge">${icon('download')}${esc(formatNumber(project.downloads))} downloads</span>
            <span class="badge">${icon('heart')}${esc(formatNumber(project.followers))}</span>
            ${(project.loaders || []).filter((l) => LOADER_NAMES[l]).map((l) => `<span class="badge ${esc(l)}">${esc(LOADER_NAMES[l])}</span>`).join('')}
            ${project.license ? `<span class="badge">${icon('shield')}${esc(project.license.id || project.license.name)}</span>` : ''}
            ${project.client_side === 'unsupported' ? `<span class="badge warn">Server-side only</span>` : ''}
          </div>
          <div class="row wrap" style="gap:6px;margin-top:10px">${links.map(([l, u]) => `<button class="btn ghost sm" data-link="${esc(u)}">${icon('external')}${esc(l)}</button>`).join('')}</div>
        </div>
      </div>
      ${project.gallery && project.gallery.length ? `<div class="gallery">${project.gallery.map((g) => `<img src="${esc(g.url)}" data-full="${esc(g.raw_url || g.url)}" alt="${esc(g.title || '')}" loading="lazy">`).join('')}</div>` : ''}
      <div class="tabs" style="margin-bottom:0"><button class="active" data-ptab="desc">${icon('file')}Description</button><button data-ptab="versions">${icon('layers')}Versions</button></div>
      <div data-pbody><div class="markdown">${renderMarkdown(project.body)}</div></div>`;
    const foot = document.createElement('div');
    foot.className = 'modal-foot';
    const isInstalled = t && installed[project.id];
    foot.innerHTML =
      memory.type === 'modpack'
        ? `<button class="btn ghost" data-close-m>Close</button><button class="btn primary" data-install-latest>${icon('download')}Install modpack</button>`
        : t
          ? `<span class="small muted" style="margin-right:auto">Installing to <b>${esc(t.name)}</b> (${esc(t.mcVersion)} ${esc(LOADER_NAMES[t.loader])})</span><button class="btn ghost" data-close-m>Close</button>
             ${
               blocked()
                 ? `<button class="btn" disabled>${icon('alert')}Needs a mod loader</button>`
                 : `<button class="btn primary" data-install-latest ${isInstalled ? 'disabled' : ''}>${isInstalled ? `${icon('check')}Installed` : `${icon('download')}Install best version`}</button>`
             }`
          : `<button class="btn ghost" data-close-m>Close</button>`;
    m.el.appendChild(foot);
    foot.querySelector('[data-close-m]').addEventListener('click', () => m.close());
    const latestBtn = foot.querySelector('[data-install-latest]');
    if (latestBtn)
      latestBtn.addEventListener('click', async () => {
        m.close();
        await install(project.id);
      });

    let versionsLoaded = false;
    m.el.addEventListener('click', async (e) => {
      const link = e.target.closest('[data-link]');
      if (link) return api.openExternal(link.dataset.link);
      const img = e.target.closest('.gallery img');
      if (img) return lightbox(img.dataset.full);
      const pt = e.target.closest('[data-ptab]');
      if (pt) {
        m.el.querySelectorAll('[data-ptab]').forEach((b) => b.classList.toggle('active', b === pt));
        const pbody = m.el.querySelector('[data-pbody]');
        if (pt.dataset.ptab === 'desc') pbody.innerHTML = `<div class="markdown">${renderMarkdown(project.body)}</div>`;
        else {
          pbody.innerHTML = '<div class="skeleton" style="height:200px"></div>';
          try {
            const filters = {};
            const tt = target();
            if (tt && memory.compatibleOnly && memory.type !== 'modpack') {
              filters.gameVersions = [tt.mcVersion];
              if (memory.type === 'mod') filters.loaders = tt.loader === 'quilt' ? ['quilt', 'fabric'] : [tt.loader];
            }
            const versions = await api.projectVersions(project.id, filters);
            versionsLoaded = true;
            pbody.innerHTML = versions.length
              ? `<div class="card flat" style="padding:4px 8px">${versions
                  .slice(0, 60)
                  .map(
                    (v) => `<div class="version-row">
                    <div style="min-width:0"><div class="ellipsis" style="font-weight:600">${esc(v.name || v.version_number)}</div>
                    <div class="tiny muted ellipsis">${esc(v.version_number)} · ${esc((v.loaders || []).map((l) => LOADER_NAMES[l] || l).join(', '))} · ${esc((v.game_versions || []).slice(-4).join(', '))}${v.game_versions.length > 4 ? '…' : ''}</div></div>
                    <span class="badge ${v.version_type === 'release' ? 'accent' : v.version_type === 'beta' ? 'warn' : 'danger'}">${esc(v.version_type)}</span>
                    <span class="small muted">${esc(timeAgo(v.date_published))}</span>
                    <button class="btn sm" data-install-version="${esc(v.id)}" ${(!tt && memory.type !== 'modpack') || blocked() ? 'disabled' : ''}>${icon('download')}Install</button>
                  </div>`
                  )
                  .join('')}</div>`
              : `<div class="empty">${icon('layers')}<h3>No compatible versions</h3><p>This project has no versions for ${tt ? esc(`${tt.mcVersion} ${LOADER_NAMES[tt.loader]}`) : 'this selection'}.</p></div>`;
          } catch (err) {
            pbody.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
          }
        }
        return;
      }
      const iv = e.target.closest('[data-install-version]');
      if (iv && versionsLoaded) {
        m.close();
        await install(project.id, iv.dataset.installVersion);
      }
    });
  }

  // ---------------------------------------------------------- events
  const doSearch = debounce(() => {
    memory.page = 0;
    search();
  }, 300);
  qInput.addEventListener('input', () => {
    memory.query = qInput.value;
    doSearch();
  });
  qInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      memory.page = 0;
      search();
    }
  });
  root.addEventListener('change', (e) => {
    if (e.target.matches('[data-sort]')) {
      memory.index = e.target.value;
      memory.page = 0;
      search();
    }
    if (e.target.matches('[data-target]')) {
      memory.targetId = e.target.value;
      lastSig = `${memory.targetId}|${(target() || {}).mcVersion}|${(target() || {}).loader}`;
      memory.page = 0;
      paintFilters();
      search();
    }
  });
  root.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('[data-mr-home]')) {
      e.preventDefault();
      return api.openExternal('https://modrinth.com');
    }
    const ty = t.closest('[data-type]');
    if (ty) {
      memory.type = ty.dataset.type;
      if (blocked() && !params.instanceId) memory.targetId = defaultTarget();
      memory.categories = [];
      memory.page = 0;
      paintTypes();
      paintTarget();
      paintFilters();
      return search();
    }
    if (t.closest('[data-create-first]')) return navigate('instances');
    if (t.closest('[data-edit-target]')) {
      e.preventDefault();
      const inst = target();
      if (inst) openInstanceDialog({ instance: inst });
      return;
    }
    if (t.closest('[data-compat]')) {
      memory.compatibleOnly = !memory.compatibleOnly;
      memory.page = 0;
      paintFilters();
      return search();
    }
    const cat = t.closest('[data-cat]');
    if (cat) {
      const c = cat.dataset.cat;
      memory.categories = memory.categories.includes(c) ? memory.categories.filter((x) => x !== c) : [...memory.categories, c];
      memory.page = 0;
      paintFilters();
      return search();
    }
    if (t.closest('[data-retry]')) return search();
    const pg = t.closest('[data-page]');
    if (pg && !pg.disabled) {
      memory.page = Number(pg.dataset.page);
      document.getElementById('view').scrollTo({ top: 0 });
      return search();
    }
    const ins = t.closest('[data-install]');
    if (ins) {
      e.stopPropagation();
      return install(ins.dataset.install);
    }
    const card = t.closest('[data-project]');
    if (card) openProject(card.dataset.project);
  });

  let lastSig = (() => {
    const t = target();
    return t ? `${t.id}|${t.mcVersion}|${t.loader}` : '';
  })();
  paintTypes();
  paintTarget();
  paintFilters();
  search();
  api
    .categories()
    .then((c) => {
      categories = c;
      paintFilters();
    })
    .catch(() => {});
  if (params.focus) setTimeout(() => qInput.focus(), 50);

  const offs = [
    on('instances', () => {
      if (memory.targetId && !state.instances.some((i) => i.id === memory.targetId)) memory.targetId = defaultTarget();
      paintTarget();
      paintFilters();
      // Re-run the search if the target's version or loader changed (e.g. a loader was added).
      const t = target();
      const sig = t ? `${t.id}|${t.mcVersion}|${t.loader}` : '';
      if (sig !== lastSig) {
        lastSig = sig;
        search();
      } else paintResults();
    }),
    on('content', async (p) => {
      const t = target();
      if (t && p && p.instanceId === t.id) {
        await refreshInstalled();
        paintResults();
      }
    }),
  ];
  return () => offs.forEach((f) => f());
}

