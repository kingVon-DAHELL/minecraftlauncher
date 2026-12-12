// Inline SVG icon set (stroke icons, 24x24 grid).
const P = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>',
  grid: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>',
  puzzle: '<path d="M9 3h4a1 1 0 0 1 1 1v1.5a1.5 1.5 0 0 0 3 0V4a1 1 0 0 1 1-1h1a2 2 0 0 1 2 2v4a1 1 0 0 1-1 1h-1.5a1.5 1.5 0 0 0 0 3H20a1 1 0 0 1 1 1v5a2 2 0 0 1-2 2h-5a1 1 0 0 1-1-1v-1.5a1.5 1.5 0 0 0-3 0V20a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2v-5a1 1 0 0 1 1-1h1.5a1.5 1.5 0 0 0 0-3H4a1 1 0 0 1-1-1V5a2 2 0 0 1 2-2h4Z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1.2-3.4 3.6-5 6.5-5s5.3 1.6 6.5 5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8"/><path d="M18 15.3c1.6.6 2.8 2.1 3.5 4.7"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
  terminal: '<rect x="2.5" y="4" width="19" height="16" rx="2.5"/><path d="m7 9 3 3-3 3"/><path d="M13 15h4"/>',
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z" fill="currentColor" stroke="none"/>',
  stop: '<rect x="5.5" y="5.5" width="13" height="13" rx="2" fill="currentColor" stroke="none"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  trash: '<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/><path d="M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  upload: '<path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12.3 2.8 2.8L16.5 9.4"/>',
  alert: '<path d="M10.3 3.9 2.4 17.5A2 2 0 0 0 4.1 20.5h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4.5M12 17h.01"/>',
  alertCircle: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V13M12 16.5h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5h.01"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.7-4.3L3.5 9"/><path d="M3.5 4v5h5"/><path d="M4 13a8 8 0 0 0 14.7 4.3l1.8-2.3"/><path d="M20.5 20v-5h-5"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
  copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M15.5 8.5V5.5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  arrowLeft: '<path d="M19 12H5M11 18l-6-6 6-6"/>',
  cube: '<path d="M12 2.8 20.5 7.5v9L12 21.2 3.5 16.5v-9Z"/><path d="M3.8 7.6 12 12.2l8.2-4.6M12 12.2v8.8"/>',
  package: '<path d="M12 2.8 20.5 7.5v9L12 21.2 3.5 16.5v-9Z"/><path d="M3.8 7.6 12 12.2l8.2-4.6M12 12.2v8.8"/><path d="m7.8 5.2 8.4 4.7"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="9.5" r="1.8"/><path d="m21 16-5-5-9 9"/>',
  sparkles: '<path d="M11 3.5 12.8 8.2 17.5 10 12.8 11.8 11 16.5 9.2 11.8 4.5 10 9.2 8.2Z"/><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2.5V6M15 2.5V6M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5"/>',
  coffee: '<path d="M4 9h13v5a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6Z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17"/><path d="M8 2.5c-.8 1 .8 2 0 3M12 2.5c-.8 1 .8 2 0 3"/>',
  key: '<circle cx="8" cy="15" r="4.5"/><path d="m11.2 11.8 8.3-8.3M16.5 6.5l2.5 2.5M14 9l2 2"/>',
  edit: '<path d="M4 20h4L19.3 8.7a2.1 2.1 0 0 0-3-3L5 17Z"/><path d="m14.5 7.5 3 3"/>',
  power: '<path d="M12 3v9"/><path d="M6.4 6.6a8 8 0 1 0 11.2 0"/>',
  star: '<path d="m12 3.2 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8Z"/>',
  heart: '<path d="M12 20s-7.5-4.6-9-9.5C2 6.9 4.6 4 7.7 4c1.8 0 3.3 1 4.3 2.5C13 5 14.5 4 16.3 4 19.4 4 22 6.9 21 10.5 19.5 15.4 12 20 12 20Z"/>',
  code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16"/>',
  bug: '<rect x="7" y="8" width="10" height="12" rx="5"/><path d="M12 8v12M7 13H3M21 13h-4M8.5 8.5 6 6M15.5 8.5 18 6M7.5 17.5 4.5 20M16.5 17.5 19.5 20M9 5.5a3 3 0 0 1 6 0V8H9Z"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5Z"/><path d="m3 13 9 5 9-5"/>',
  shield: '<path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.2 7.5 9.5 4.4-1.3 7.5-4.9 7.5-9.5V6Z"/>',
  save: '<path d="M5 3h11l4 4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',
  map: '<path d="M9 4 3 6.5v13.5L9 17.5l6 2.5 6-2.5V4l-6 2.5Z"/><path d="M9 4v13.5M15 6.5V20"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 0 0 5.3 5.3l-9.8 9.8a2.1 2.1 0 0 1-3-3Z"/><path d="M14.7 6.3a4 4 0 0 1 5-3.5l-2.6 2.6.4 2.1 2.1.4 2.6-2.6a4 4 0 0 1-3.5 5"/>',
  filter: '<path d="M3 5h18l-7 8.5V19l-4 2v-7.5Z"/>',
  sort: '<path d="M7 4v16M3.5 16.5 7 20l3.5-3.5M17 20V4M13.5 7.5 17 4l3.5 3.5"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.2a4.5 4.5 0 0 0-6.4-6.4L12 5.6"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.2a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  zap: '<path d="M13 2.5 4.5 13.5H12L11 21.5l8.5-11H12Z"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l-5-5 5-5M5 12h11"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/>',
  hash: '<path d="M5 9h15M4 15h15M10 3 8 21M16 3l-2 18"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
};

export function icon(name, cls = '') {
  const body = P[name] || P.cube;
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

// ---------------------------------------------------------------------------
// Instance block icons: original isometric cubes in different palettes.
const BLOCKS = {
  grass: { top: ['#6fcf5c', '#4fa83d'], left: '#8a5a3b', right: '#6d452c', band: '#57b043' },
  stone: { top: ['#a4a9b2', '#8b9099'], left: '#7a7f88', right: '#5f646c' },
  sand: { top: ['#f0dfa6', '#e3cd85'], left: '#d4bb72', right: '#b99f5a' },
  ice: { top: ['#bfe8ff', '#8fd3f7'], left: '#6fb8e0', right: '#4f97c0' },
  lava: { top: ['#ffb347', '#ff6a1a'], left: '#d6461a', right: '#a83212' },
  amethyst: { top: ['#d3a6ff', '#a66df0'], left: '#8650c9', right: '#653a9e' },
  gold: { top: ['#ffe680', '#f6c938'], left: '#d9a520', right: '#b07f12' },
  emerald: { top: ['#6ff2b6', '#2fcf8a'], left: '#1ea36a', right: '#137a4f' },
  obsidian: { top: ['#4d3a6e', '#2c2143'], left: '#231a36', right: '#170f25' },
  snow: { top: ['#ffffff', '#e4edf5'], left: '#8a5a3b', right: '#6d452c', band: '#f3f7fb' },
  nether: { top: ['#b8434a', '#8e2a31'], left: '#6e1f25', right: '#521419' },
  chest: { top: ['#d79b52', '#b9793a'], left: '#9c6430', right: '#7d4e24', chest: true },
};
export const BLOCK_NAMES = Object.keys(BLOCKS);

export function blockIcon(name = 'grass') {
  const b = BLOCKS[name] || BLOCKS.grass;
  const id = `g${name}${Math.random().toString(36).slice(2, 7)}`;
  const band = b.band
    ? `<path d="M6 21.5 32 36v6L6 27.5Z" fill="${b.band}"/><path d="M58 21.5 32 36v6l26-14.5Z" fill="${b.band}" opacity=".82"/>`
    : '';
  const chest = b.chest
    ? `<path d="M6 30 32 44.5 58 30" fill="none" stroke="#5a3616" stroke-width="2"/><rect x="28.5" y="38" width="7" height="9" rx="1.2" fill="#e8e3d0" stroke="#5a3616" stroke-width="1.2"/>`
    : '';
  return `<svg viewBox="0 0 64 64" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${b.top[0]}"/><stop offset="1" stop-color="${b.top[1]}"/></linearGradient></defs>
    <path d="M32 7 58 21.5 32 36 6 21.5Z" fill="url(#${id})"/>
    <path d="M6 21.5 32 36v21.5L6 43Z" fill="${b.left}"/>
    <path d="M58 21.5 32 36v21.5L58 43Z" fill="${b.right}"/>
    ${band}${chest}
    <path d="M32 7 58 21.5 32 36 6 21.5Z" fill="none" stroke="rgba(255,255,255,.25)" stroke-width="1"/>
    <path d="M6 21.5v21.5L32 57.5 58 43V21.5" fill="none" stroke="rgba(0,0,0,.25)" stroke-width="1"/>
  </svg>`;
}

/** The Lodestone logo: a dark magnetic stone block with a glowing core. */
export function logo(cls = '') {
  return `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true">
    <defs>
      <linearGradient id="lsTop" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#59606d"/><stop offset="1" stop-color="#3a404b"/></linearGradient>
      <radialGradient id="lsGlow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="var(--accent, #34d399)" stop-opacity=".95"/><stop offset="1" stop-color="var(--accent, #34d399)" stop-opacity="0"/></radialGradient>
    </defs>
    <path d="M32 5 59 20v24L32 59 5 44V20Z" fill="#262b34"/>
    <path d="M32 5 59 20 32 35 5 20Z" fill="url(#lsTop)"/>
    <path d="M5 20 32 35v24L5 44Z" fill="#2b313b"/>
    <path d="M59 20 32 35v24l27-15Z" fill="#1d2129"/>
    <path d="M14 25.5 23 30.5M41 30.5l9-5M23 47l-9-5" stroke="#4a515e" stroke-width="2" stroke-linecap="round"/>
    <ellipse cx="32" cy="20" rx="13" ry="7.2" fill="url(#lsGlow)"/>
    <path d="M32 12.5 38.5 20 32 27.5 25.5 20Z" fill="var(--accent, #34d399)"/>
    <path d="M32 12.5 38.5 20H25.5Z" fill="#fff" opacity=".35"/>
    <path d="M32 5 59 20 32 35 5 20Z" fill="none" stroke="rgba(255,255,255,.12)"/>
  </svg>`;
}

/** Small logos for mod loaders (simple original glyphs). */
export function loaderIcon(loader) {
  switch (loader) {
    case 'fabric':
      return '<svg viewBox="0 0 24 24" fill="none" stroke="#dbc79d" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15 15 4l5 5-11 11Z"/><path d="m8 11 5 5M11 8l5 5"/></svg>';
    case 'quilt':
      return '<svg viewBox="0 0 24 24" fill="none" stroke="#c4b5fd" stroke-width="1.8"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="3.5"/></svg>';
    case 'forge':
      return '<svg viewBox="0 0 24 24" fill="none" stroke="#93c5fd" stroke-width="1.8" stroke-linejoin="round"><path d="M3 7h13c0 3 2 4 5 4-2 1.5-4 2-6 2l1 5H7l1-5c-2.5 0-5-2-5-6Z"/></svg>';
    case 'neoforge':
      return '<svg viewBox="0 0 24 24" fill="none" stroke="#fdba74" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3 20 7.5v9L12 21l-8-4.5v-9Z"/><path d="M8.5 15V9l7 6V9"/></svg>';
    default:
      return '<svg viewBox="0 0 24 24" fill="none" stroke="#86efac" stroke-width="1.8" stroke-linejoin="round"><path d="M12 2.8 20.5 7.5v9L12 21.2 3.5 16.5v-9Z"/><path d="M3.8 7.6 12 12.2l8.2-4.6M12 12.2v8.8"/></svg>';
  }
}
