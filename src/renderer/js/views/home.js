import { state, on, api, navigate, selectedAccount, selectedInstance, set } from '../store.js';
import { icon } from '../icons.js';
import { esc, instanceIcon, loaderBadge, timeAgo, formatDuration, avatar, errorToast, toast } from '../ui.js';
import { playButtonHtml, statusText, bindPlayButtons, instanceState } from '../components/play.js';
import { openInstanceDialog } from '../components/newInstance.js';

/** Original night-time blocky landscape used behind the hero card. */
function heroArt() {
  let stars = '';
  let seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 70; i++) {
    const x = Math.round(rnd() * 1200);
    const y = Math.round(rnd() * 210);
    const s = rnd() > 0.85 ? 3 : 2;
    stars += `<rect x="${x}" y="${y}" width="${s}" height="${s}" fill="#fff" opacity="${(0.25 + rnd() * 0.6).toFixed(2)}"/>`;
  }
  const steps = (base, amp, step, seedOff) => {
    let d = `M0 400 L0 ${base}`;
    let y = base;
    let s = seedOff;
    for (let x = 0; x <= 1200; x += step) {
      s = (s * 9301 + 49297) % 233280;
      const r = s / 233280;
      y = Math.max(base - amp, Math.min(base + amp * 0.4, y + Math.round((r - 0.5) * amp * 0.8 / 8) * 8));
      d += ` L${x} ${y} L${x + step} ${y}`;
    }
    return `${d} L1200 400 Z`;
  };
  return `<svg viewBox="0 0 1200 400" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#081420"/><stop offset=".6" stop-color="#0d2a33"/><stop offset="1" stop-color="#174a45"/></linearGradient>
      <radialGradient id="moonGlow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#bff7e3" stop-opacity=".45"/><stop offset="1" stop-color="#bff7e3" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="1200" height="400" fill="url(#sky)"/>
    ${stars}
    <circle cx="930" cy="95" r="90" fill="url(#moonGlow)"/>
    <rect x="900" y="65" width="60" height="60" fill="#e9fff6"/><rect x="912" y="77" width="12" height="12" fill="#cfeee2"/><rect x="936" y="98" width="16" height="12" fill="#cfeee2"/>
    <path d="${steps(250, 70, 40, 11)}" fill="#12343a" opacity=".9"/>
    <path d="${steps(290, 60, 32, 29)}" fill="#0f2a2c"/>
    <path d="${steps(330, 40, 24, 47)}" fill="#0b1f20"/>
    <g fill="#0b1f20"><rect x="140" y="262" width="16" height="70"/><rect x="116" y="222" width="64" height="48"/><rect x="128" y="206" width="40" height="20"/></g>
    <g fill="#0f2a2c"><rect x="1010" y="226" width="14" height="70"/><rect x="990" y="190" width="54" height="42"/></g>
  </svg>`;
}

function heroHtml(inst) {
  const dev = state.settings.developerMode;
  const acc = selectedAccount();
  if (!inst) {
    return `<section class="hero">
      <div class="hero-art">${heroArt()}</div>
      <div class="hero-body">
        <div class="hero-info"><div class="eyebrow">Get started</div><h1>Create your first instance</h1>
        <p class="muted" style="max-width:520px">Pick any Minecraft version, optionally with Fabric, Quilt, Forge or NeoForge. Lodestone downloads the game and the right Java automatically.</p></div>
        <div class="hero-actions"><button class="play-btn" data-new>${icon('plus')}New instance</button></div>
      </div></section>`;
  }
  const st = instanceState(inst);
  const playAs = dev
    ? `<div class="playas" title="Developer Mode: launch with any username (offline)">
        <span class="badge dev">${icon('code')}DEV</span>
        <span class="small muted">Play as</span>
        <input class="input" id="dev-name" maxlength="16" placeholder="${esc(acc ? acc.username : 'Username')}" value="${esc(state.settings.lastOfflineName || '')}" spellcheck="false">
      </div>`
    : `<div class="playas">${avatar(acc)}<div class="small"><div style="font-weight:600">${acc ? esc(acc.username) : 'No account'}</div><div class="muted tiny">${acc ? (acc.type === 'microsoft' ? 'Microsoft' : 'Offline') : '<a href="#" data-nav="accounts">Add an account</a>'}</div></div></div>`;
  return `<section class="hero">
    <div class="hero-art">${heroArt()}</div>
    <div class="hero-top">
      <div class="row">${st.kind === 'running' ? '<span class="badge accent"><span class="dot pulse"></span>Running</span>' : ''}</div>
      <div class="row">
        <button class="btn sm" data-switch>${icon('grid')}Switch instance</button>
        <button class="btn sm icon" data-open="${esc(inst.id)}" title="Instance details">${icon('settings')}</button>
      </div>
    </div>
    <div class="hero-body">
      ${instanceIcon(inst, 'xl')}
      <div class="hero-info">
        <div class="eyebrow">Ready to play</div>
        <h1>${esc(inst.name)}</h1>
        <div class="meta">
          <span class="badge">${icon('cube')}Minecraft ${esc(inst.mcVersion)}</span>
          ${loaderBadge(inst)}
          <span class="badge">${icon('clock')}${esc(formatDuration(inst.playTime))} played</span>
          <span class="small muted">Last played ${esc(timeAgo(inst.lastPlayed))}</span>
        </div>
      </div>
      <div class="hero-actions">
        ${playAs}
        <div data-play-slot>${playButtonHtml(inst)}</div>
        <div class="hero-status" data-status>${esc(statusText(inst))}</div>
      </div>
    </div>
  </section>`;
}

function recentHtml() {
  const list = state.instances.slice(0, 8);
  if (list.length < 2) return '';
  return `<div class="section"><div class="section-title"><h2>Your instances</h2><button class="btn ghost sm" data-nav="instances">View all ${icon('chevronRight')}</button></div>
    <div class="inst-grid">${list
      .map(
        (i) => `<div class="inst-card ${selectedInstance() && selectedInstance().id === i.id ? 'selected' : ''}" data-select="${esc(i.id)}">
          <div class="top">${instanceIcon(i)}<div class="grow"><div class="title ellipsis">${esc(i.name)}</div><div class="sub">${esc(i.mcVersion)} · ${esc(timeAgo(i.lastPlayed))}</div></div></div>
          <div class="foot">${loaderBadge(i)}<span class="quick-play ${instanceState(i).kind !== 'ready' && instanceState(i).kind !== 'install' ? 'show' : ''}">${playButtonHtml(i, { size: 'sm' })}</span></div>
        </div>`
      )
      .join('')}</div></div>`;
}

function quickHtml() {
  return `<div class="section"><div class="section-title"><h2>Quick actions</h2></div>
    <div class="quick-grid">
      <button class="quick" data-new><div class="qi">${icon('plus')}</div><div><b>New instance</b><span>Any version, any loader</span></div></button>
      <button class="quick" data-nav="browse"><div class="qi">${icon('puzzle')}</div><div><b>Browse mods</b><span>Search Modrinth</span></div></button>
      <button class="quick" data-modpacks><div class="qi">${icon('package')}</div><div><b>Install a modpack</b><span>One-click from Modrinth</span></div></button>
      <button class="quick" data-import><div class="qi">${icon('upload')}</div><div><b>Import .mrpack</b><span>From a file</span></div></button>
    </div></div>`;
}

export function render(root) {
  const paint = () => {
    const inst = selectedInstance();
    // Keep whatever the user is typing in the "Play as" box across repaints.
    const prev = root.querySelector('#dev-name');
    const typed = prev ? prev.value : null;
    const hadFocus = prev && document.activeElement === prev;
    root.innerHTML = `${heroHtml(inst)}${recentHtml()}${quickHtml()}`;
    const nameInput = root.querySelector('#dev-name');
    if (nameInput && typed !== null) {
      nameInput.value = typed;
      if (hadFocus) nameInput.focus();
    }
    if (nameInput) {
      nameInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && inst) root.querySelector('[data-play]')?.click();
      });
    }
  };
  // Partial update for frequent changes (task progress) so inputs keep focus.
  const update = () => {
    const inst = selectedInstance();
    const slot = root.querySelector('[data-play-slot]');
    const status = root.querySelector('[data-status]');
    if (!inst || !slot) return paint();
    slot.innerHTML = playButtonHtml(inst);
    status.textContent = statusText(inst);
  };

  bindPlayButtons(root, () => {
    const n = root.querySelector('#dev-name');
    return n && n.value.trim() ? n.value.trim() : undefined;
  });

  root.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.closest('[data-new]')) return openInstanceDialog();
    if (t.closest('[data-switch]')) return navigate('instances');
    if (t.closest('[data-modpacks]')) return navigate('browse', { type: 'modpack' });
    const open = t.closest('[data-open]');
    if (open) return navigate('instance', { id: open.dataset.open });
    if (t.closest('[data-import]')) {
      try {
        const inst = await api.importModpack();
        if (inst) toast(`Importing ${inst.name}…`, 'info');
      } catch (err) {
        errorToast(err);
      }
      return;
    }
    const sel = t.closest('[data-select]');
    if (sel && !t.closest('[data-play]')) {
      const s = await api.setSettings({ selectedInstance: sel.dataset.select });
      set('settings', s);
      paint();
      document.getElementById('view').scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  paint();
  const offs = [on('instances', paint), on('accounts', paint), on('running', update), on('tasks', update)];
  return () => offs.forEach((f) => f());
}
