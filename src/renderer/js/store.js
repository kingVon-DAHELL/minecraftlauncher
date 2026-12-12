// Tiny reactive store + typed access to the main process API.

const listeners = new Map();

export const state = {
  info: null,
  settings: null,
  accounts: { accounts: [], selected: null },
  instances: [],
  tasks: [],
  running: [],
  mcVersions: null,
  route: { name: 'home', params: {} },
  logs: new Map(), // instanceId -> { lines, state }
  launcherLog: [],
};

export function on(key, fn) {
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key).add(fn);
  return () => listeners.get(key).delete(fn);
}

export function emit(key, value) {
  const set = listeners.get(key);
  if (set) for (const fn of [...set]) fn(value);
}

export function set(key, value) {
  state[key] = value;
  emit(key, value);
}

const L = window.lodestone;

export const api = {
  call: (...a) => L.call(...a),
  on: (...a) => L.on(...a),
  pathForFile: (f) => L.pathForFile(f),

  info: () => L.call('app:info'),
  settings: () => L.call('settings:get'),
  setSettings: (patch) => L.call('settings:set', patch),
  pickDirectory: (title) => L.call('dialog:pickDirectory', title),
  pickJava: () => L.call('dialog:pickJava'),
  probeJava: (p) => L.call('java:probe', p),
  openExternal: (url) => L.call('shell:openExternal', url),
  openPath: (which, id, sub) => L.call('shell:openPath', which, id, sub),
  toggleDevTools: () => L.call('dev:toggleDevTools'),

  mcVersions: () => L.call('versions:minecraft'),
  loaderGames: (loader) => L.call('versions:loaderGames', loader),
  loaderVersions: (loader, mc) => L.call('versions:loader', loader, mc),

  instances: () => L.call('instances:list'),
  instance: (id) => L.call('instances:get', id),
  createInstance: (data) => L.call('instances:create', data),
  updateInstance: (id, patch) => L.call('instances:update', id, patch),
  deleteInstance: (id) => L.call('instances:delete', id),
  duplicateInstance: (id) => L.call('instances:duplicate', id),
  installInstance: (id) => L.call('instances:install', id),
  repairInstance: (id) => L.call('instances:repair', id),
  worlds: (id) => L.call('instances:worlds', id),
  launch: (id, opts) => L.call('instances:launch', id, opts),
  kill: (id) => L.call('instances:kill', id),
  launchCommand: (id, opts) => L.call('instances:launchCommand', id, opts),
  running: () => L.call('instances:running'),
  sessionLog: (id) => L.call('instances:log', id),
  setInstanceIcon: (id) => L.call('instances:setIcon', id),

  accounts: () => L.call('accounts:list'),
  selectAccount: (id) => L.call('accounts:select', id),
  removeAccount: (id) => L.call('accounts:remove', id),
  addOffline: (name) => L.call('accounts:addOffline', name),
  addMicrosoft: () => L.call('accounts:addMicrosoft'),
  refreshAccount: (id) => L.call('accounts:refresh', id),

  tasks: () => L.call('tasks:list'),
  cancelTask: (id) => L.call('tasks:cancel', id),
  dismissTask: (id) => L.call('tasks:dismiss', id),

  search: (params) => L.call('modrinth:search', params),
  project: (id) => L.call('modrinth:project', id),
  projectVersions: (id, filters) => L.call('modrinth:versions', id, filters),
  categories: () => L.call('modrinth:categories'),

  content: (instanceId, type) => L.call('content:list', instanceId, type),
  installedIds: (instanceId) => L.call('content:installedIds', instanceId),
  installContent: (instanceId, opts) => L.call('content:install', instanceId, opts),
  setContentEnabled: (instanceId, type, file, enabled) => L.call('content:setEnabled', instanceId, type, file, enabled),
  removeContent: (instanceId, type, file) => L.call('content:remove', instanceId, type, file),
  checkUpdates: (instanceId, type) => L.call('content:checkUpdates', instanceId, type),
  updateContent: (instanceId, type, updates) => L.call('content:update', instanceId, type, updates),
  importContent: (instanceId, type, files) => L.call('content:import', instanceId, type, files),

  installModpack: (opts) => L.call('modpack:install', opts),
  importModpack: () => L.call('modpack:importFile'),
};

export async function refreshInstances() {
  set('instances', await api.instances());
}

export async function refreshAccounts() {
  set('accounts', await api.accounts());
}

export function selectedAccount() {
  const { accounts, selected } = state.accounts;
  return accounts.find((a) => a.id === selected) || accounts[0] || null;
}

export function selectedInstance() {
  const id = state.settings && state.settings.selectedInstance;
  return state.instances.find((i) => i.id === id) || state.instances[0] || null;
}

export function navigate(name, params = {}) {
  set('route', { name, params });
}
