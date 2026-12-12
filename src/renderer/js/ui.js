import { icon, blockIcon, BLOCK_NAMES } from './icons.js';

/** Escape text for safe insertion into HTML. Every dynamic value goes through this. */
export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function $(sel, root = document) {
  return root.querySelector(sel);
}
export function $$(sel, root = document) {
  return [...root.querySelectorAll(sel)];
}

export function h(htmlString) {
  const t = document.createElement('template');
  t.innerHTML = htmlString.trim();
  return t.content.firstElementChild;
}

// ---------------------------------------------------------------- formatting

export function formatNumber(n) {
  if (n == null) return '0';
  if (n >= 1e9) return `${(n / 1e9).toFixed(1).replace(/\.0$/, '')}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

export function formatBytes(n) {
  if (!n || n < 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}

export function timeAgo(ts) {
  if (!ts) return 'Never';
  const d = typeof ts === 'number' ? ts : new Date(ts).getTime();
  const s = Math.round((Date.now() - d) / 1000);
  if (s < 45) return 'just now';
  const units = [
    ['year', 31536000],
    ['month', 2592000],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [name, secs] of units) {
    const v = Math.floor(s / secs);
    if (v >= 1) return `${v} ${name}${v > 1 ? 's' : ''} ago`;
  }
  return 'just now';
}

export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds || 0));
  if (s < 60) return s ? `${s}s` : '0m';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const hrs = Math.floor(m / 60);
  return `${hrs}h ${m % 60}m`;
}

export function formatMemory(mb) {
  return mb >= 1024 ? `${(mb / 1024).toFixed(mb % 1024 ? 1 : 0)} GB` : `${mb} MB`;
}

export const LOADER_NAMES = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };

export function loaderBadge(inst) {
  const name = LOADER_NAMES[inst.loader] || inst.loader;
  return `<span class="badge ${esc(inst.loader)}">${esc(name)}${inst.loaderVersion && inst.loader !== 'vanilla' ? ` ${esc(shortLoaderVersion(inst))}` : ''}</span>`;
}

export function shortLoaderVersion(inst) {
  const v = inst.loaderVersion || '';
  if (inst.loader === 'forge' && v.startsWith(`${inst.mcVersion}-`)) return v.slice(inst.mcVersion.length + 1);
  return v;
}

export function fileUrl(p) {
  const norm = String(p).replace(/\\/g, '/');
  return `file://${norm.startsWith('/') ? '' : '/'}${encodeURI(norm).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
}

/** Render an instance icon: a built-in block, a remote image or a local file. */
export function instanceIcon(inst, size = '') {
  const ic = inst && inst.icon;
  if (ic && /^https:\/\//.test(ic)) return `<div class="inst-icon ${size}"><img src="${esc(ic)}" alt="" loading="lazy"></div>`;
  if (ic && ic.startsWith('file:')) return `<div class="inst-icon ${size}"><img src="${esc(fileUrl(ic.slice(5)))}?v=${Date.now() % 100000}" alt=""></div>`;
  const name = BLOCK_NAMES.includes(ic) ? ic : 'grass';
  return `<div class="inst-icon block ${size}">${blockIcon(name)}</div>`;
}

const AVATAR_COLORS = ['#10b981', '#3b82f6', '#a855f7', '#f59e0b', '#ef4444', '#14b8a6', '#ec4899', '#6366f1'];

/** A player head from the skin (face + hat layer), or a coloured initial for offline accounts. */
export function avatar(acc, size = '') {
  if (!acc) return `<div class="avatar ${size}">${icon('user')}</div>`;
  const px = size === 'lg' ? 44 : 32;
  if (acc.skinUrl) {
    const url = acc.skinUrl.replace(/^http:/, 'https:');
    const scale = px / 8;
    const bg = 64 * scale;
    return `<div class="avatar ${size}" title="${esc(acc.username)}">
      <div class="skin" style="background-image:url('${esc(url)}');background-size:${bg}px auto;background-position:-${8 * scale}px -${8 * scale}px"></div>
      <div class="hat" style="background-image:url('${esc(url)}');background-size:${bg}px auto;background-position:-${40 * scale}px -${8 * scale}px"></div>
    </div>`;
  }
  let hash = 0;
  for (const c of acc.username || '?') hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  const color = AVATAR_COLORS[hash % AVATAR_COLORS.length];
  return `<div class="avatar ${size}" style="background:linear-gradient(135deg, ${color}, ${color}99)">${esc((acc.username || '?')[0].toUpperCase())}</div>`;
}

// ---------------------------------------------------------------- toasts

export function toast(message, type = 'info', ms = 3800) {
  const root = $('#toasts');
  const ic = type === 'success' ? 'checkCircle' : type === 'error' ? 'alertCircle' : 'info';
  const el = h(`<div class="toast ${type}" role="status">${icon(ic)}<div class="selectable">${esc(message)}</div></div>`);
  root.appendChild(el);
  const remove = () => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 220);
  };
  setTimeout(remove, ms);
  el.addEventListener('click', remove);
}

export function errorToast(err, prefix = '') {
  if (err && err.cancelled) return;
  toast(`${prefix}${err && err.message ? err.message : String(err)}`, 'error', 7000);
}

// ---------------------------------------------------------------- modals

/**
 * Open a modal. `render(body, close)` fills it in. Returns { el, close, done } where `done`
 * resolves with the value passed to close().
 */
export function modal({ title, size = '', body = '', footer = '', onOpen, dismissable = true }) {
  const root = $('#modal-root');
  const backdrop = h(`<div class="modal-backdrop">
    <div class="modal ${size}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><h2>${esc(title)}</h2><button class="btn ghost icon sm" data-close title="Close">${icon('x')}</button></div>
      <div class="modal-body">${body}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
    </div>
  </div>`);
  let resolve;
  const done = new Promise((r) => (resolve = r));
  const prevFocus = document.activeElement;
  const close = (value) => {
    if (!backdrop.isConnected) return;
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    if (prevFocus && prevFocus.focus) prevFocus.focus();
    resolve(value);
  };
  const onKey = (e) => {
    if (e.key === 'Escape' && dismissable && root.lastElementChild === backdrop) close(undefined);
  };
  document.addEventListener('keydown', onKey);
  backdrop.addEventListener('mousedown', (e) => {
    if (e.target === backdrop && dismissable) close(undefined);
  });
  backdrop.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => close(undefined)));
  root.appendChild(backdrop);
  const el = backdrop.querySelector('.modal');
  if (onOpen) onOpen(el, close);
  const first = el.querySelector('input:not([type=hidden]), select, textarea, .btn.primary');
  if (first) setTimeout(() => first.focus(), 30);
  return { el, close, done };
}

export function confirmDialog({ title, message, confirm = 'Confirm', danger = false, detail = '' }) {
  const m = modal({
    title,
    body: `<p style="margin:0" class="selectable">${esc(message)}</p>${detail ? `<p class="muted small selectable" style="margin:0">${esc(detail)}</p>` : ''}`,
    footer: `<button class="btn ghost" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(confirm)}</button>`,
  });
  m.el.querySelector('[data-ok]').addEventListener('click', () => m.close(true));
  return m.done.then((v) => v === true);
}

// ---------------------------------------------------------------- context menus

export function contextMenu(anchorOrEvent, items) {
  document.querySelectorAll('.menu').forEach((m) => m.remove());
  const menu = h(`<div class="menu" role="menu"></div>`);
  for (const it of items) {
    if (!it) continue;
    if (it === '-') {
      menu.appendChild(h('<hr>'));
      continue;
    }
    if (it.hidden) continue;
    const b = h(`<button role="menuitem" class="${it.danger ? 'danger' : ''}">${icon(it.icon || 'cube')}<span>${esc(it.label)}</span></button>`);
    b.addEventListener('click', () => {
      menu.remove();
      it.action();
    });
    menu.appendChild(b);
  }
  document.body.appendChild(menu);
  let x;
  let y;
  if (anchorOrEvent instanceof MouseEvent && anchorOrEvent.type === 'contextmenu') {
    x = anchorOrEvent.clientX;
    y = anchorOrEvent.clientY;
  } else {
    const r = (anchorOrEvent.currentTarget || anchorOrEvent.target || anchorOrEvent).getBoundingClientRect();
    x = r.right - menu.offsetWidth;
    y = r.bottom + 6;
  }
  x = Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8));
  if (y + menu.offsetHeight > window.innerHeight - 8) y = Math.max(8, y - menu.offsetHeight - 40);
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  const off = (e) => {
    if (!menu.contains(e.target)) {
      menu.remove();
      document.removeEventListener('mousedown', off, true);
    }
  };
  setTimeout(() => document.addEventListener('mousedown', off, true), 0);
  window.addEventListener('blur', () => menu.remove(), { once: true });
}

// ---------------------------------------------------------------- markdown

export function renderMarkdown(md) {
  const raw = window.marked ? window.marked.parse(md || '', { gfm: true, breaks: false }) : esc(md || '');
  if (!window.DOMPurify) return esc(md || '');
  return window.DOMPurify.sanitize(raw, {
    FORBID_TAGS: ['style', 'iframe', 'form', 'input', 'button', 'script', 'object', 'embed'],
    FORBID_ATTR: ['style', 'onerror', 'onload'],
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|#)/i,
  });
}

export function lightbox(src) {
  const el = h(`<div class="lightbox"><img src="${esc(src)}" alt=""></div>`);
  el.addEventListener('click', () => el.remove());
  document.addEventListener('keydown', function onKey(e) {
    if (e.key === 'Escape') {
      el.remove();
      document.removeEventListener('keydown', onKey);
    }
  });
  document.body.appendChild(el);
}

export function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied to clipboard', 'success', 1800);
  } catch {
    toast('Could not copy to clipboard', 'error');
  }
}
