'use strict';

const { app, BrowserWindow, ipcMain, shell, dialog, safeStorage, nativeTheme, screen } = require('electron');
const path = require('path');
const os = require('os');
const fsp = require('fs/promises');
const { Settings } = require('./settings');
const { Engine } = require('./core/engine');
const { AccountStore, validateOfflineName } = require('./core/auth/accounts');
const ms = require('./core/auth/microsoft');
const modrinth = require('./core/modrinth');
const { totalMemoryMb } = require('./core/launch');
const { probeJava } = require('./core/java');
const { safeJoin } = require('./core/util');
const pkg = require('../../package.json');

const isDev = process.argv.includes('--dev');

// One launcher at a time: a second start focuses the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

app.setAppUserModelId('com.lodestone.launcher');

let win = null;
let settings;
let accounts;
let engine;
let quitting = false;

const crypt = {
  available: () => {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  },
  encrypt: (s) => safeStorage.encryptString(s).toString('base64'),
  decrypt: (s) => safeStorage.decryptString(Buffer.from(s, 'base64')),
};

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  const { width: sw, height: sh } = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(1240, sw),
    height: Math.min(800, sh),
    minWidth: 980,
    minHeight: 640,
    show: false,
    backgroundColor: '#0e1014',
    title: 'Lodestone Launcher',
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    titleBarOverlay: process.platform === 'darwin' ? undefined : { color: '#0e1014', symbolColor: '#c9d1d9', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: true,
    },
  });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    win.show();
    if (isDev) win.webContents.openDevTools({ mode: 'detach' });
  });

  // Never navigate the launcher window away; open web links in the user's browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) {
      e.preventDefault();
      openExternal(url);
    }
  });
  win.webContents.on('before-input-event', (e, input) => {
    const devKeys = input.type === 'keyDown' && (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'));
    if (devKeys && (settings.get().developerMode || isDev)) {
      win.webContents.toggleDevTools();
      e.preventDefault();
    }
  });

  win.on('close', async (e) => {
    if (quitting || engine.running.size === 0) return;
    e.preventDefault();
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Close launcher', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Minecraft is running',
      message: 'Minecraft is still running.',
      detail: 'Closing the launcher will not stop the game, but its live log will no longer be shown.',
    });
    if (response === 0) {
      quitting = true;
      win.close();
    }
  });
  win.on('closed', () => {
    win = null;
  });
}

function openExternal(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || u.protocol === 'http:') shell.openExternal(u.toString());
  } catch {
    /* ignore malformed */
  }
}

/** Microsoft login inside a dedicated, isolated browser window. */
function microsoftLogin() {
  const cfg = ms.clientConfig(settings.get().msClientId);
  return new Promise((resolve, reject) => {
    const authWin = new BrowserWindow({
      width: 520,
      height: 720,
      parent: win || undefined,
      modal: !!win,
      title: 'Sign in with Microsoft',
      backgroundColor: '#ffffff',
      autoHideMenuBar: true,
      webPreferences: { partition: `msauth-${Date.now()}`, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    authWin.setMenu(null);
    let done = false;
    const finish = (err, code) => {
      if (done) return;
      done = true;
      if (!authWin.isDestroyed()) authWin.close();
      if (err) reject(err);
      else resolve(code);
    };
    const check = (url) => {
      if (!url || !url.startsWith(cfg.redirectUri)) return false;
      const u = new URL(url);
      const code = u.searchParams.get('code');
      const error = u.searchParams.get('error');
      if (code) finish(null, code);
      else if (error) {
        const desc = u.searchParams.get('error_description') || error;
        finish(Object.assign(new Error(error === 'access_denied' ? 'Sign-in was cancelled.' : `Microsoft sign-in failed: ${desc}`), { cancelled: error === 'access_denied' }));
      }
      return true;
    };
    authWin.webContents.on('will-redirect', (e, url) => {
      if (check(url)) e.preventDefault();
    });
    authWin.webContents.on('will-navigate', (e, url) => {
      if (check(url)) e.preventDefault();
    });
    authWin.webContents.on('did-navigate', (e, url) => check(url));
    authWin.webContents.on('did-redirect-navigation', (e, url) => check(url));
    authWin.webContents.setWindowOpenHandler(({ url }) => {
      openExternal(url);
      return { action: 'deny' };
    });
    authWin.on('closed', () => finish(Object.assign(new Error('Sign-in window was closed.'), { cancelled: true })));
    authWin.loadURL(ms.authorizeUrl(cfg)).catch((err) => {
      if (!done) finish(new Error(`Could not open the Microsoft sign-in page: ${err.message}`));
    });
  }).then(async (code) => {
    const tokens = await ms.exchangeCode(cfg, code);
    const result = await ms.completeLogin(cfg, tokens);
    return accounts.upsertMicrosoft(result);
  });
}

/** Register an IPC handler that returns { ok, data } | { ok: false, error } so errors reach the UI intact. */
function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      if (!err.cancelled) console.error(`[ipc:${channel}]`, err);
      return { ok: false, error: err.message || String(err), code: err.code || null, cancelled: !!err.cancelled };
    }
  });
}

function registerIpc() {
  // ---- app & settings
  handle('app:info', async () => ({
    version: pkg.version,
    name: 'Lodestone Launcher',
    platform: process.platform,
    arch: process.arch,
    totalMemory: totalMemoryMb(),
    cpus: os.cpus().length,
    electron: process.versions.electron,
    isDev,
  }));
  handle('settings:get', async () => settings.get());
  handle('settings:set', async (patch) => {
    const before = settings.get();
    const next = await settings.set(patch);
    if (before.dataDir !== next.dataDir) engine.reconfigure();
    send('settings:changed', next);
    return next;
  });
  handle('dialog:pickDirectory', async (title) => {
    const r = await dialog.showOpenDialog(win, { title: title || 'Choose a folder', properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('dialog:pickJava', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Select a Java executable',
      properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: 'Java', extensions: ['exe'] }] : [],
    });
    if (r.canceled) return null;
    const info = await probeJava(r.filePaths[0]);
    if (!info) throw new Error('That file does not look like a working Java executable.');
    return { path: r.filePaths[0], ...info };
  });
  handle('java:probe', async (p) => probeJava(p));
  handle('shell:openExternal', async (url) => openExternal(url));
  handle('shell:openPath', async (which, instanceId, sub) => {
    let target;
    if (which === 'data') target = engine.paths.root;
    else if (which === 'instance') {
      target = engine.instances.dir(instanceId);
      if (sub) target = safeJoin(target, sub);
    } else if (which === 'file') target = instanceId;
    else throw new Error('Unknown location');
    await fsp.mkdir(which === 'file' ? path.dirname(target) : target, { recursive: true }).catch(() => {});
    if (which === 'file') shell.showItemInFolder(target);
    else {
      const err = await shell.openPath(target);
      if (err) throw new Error(err);
    }
  });
  handle('dev:toggleDevTools', async () => win && win.webContents.toggleDevTools());

  // ---- versions & loaders
  handle('versions:minecraft', async () => engine.listMinecraftVersions());
  handle('versions:loaderGames', async (loader) => engine.loaderGameVersions(loader));
  handle('versions:loader', async (loader, mc) => engine.listLoaderVersions(loader, mc));

  // ---- instances
  handle('instances:list', async () => {
    const list = await engine.instances.list();
    const running = new Set(engine.runningList().map((r) => r.instanceId));
    return list.map((i) => ({ ...i, running: running.has(i.id), busy: engine.isBusy(i.id) }));
  });
  handle('instances:get', async (id) => engine.instances.get(id));
  handle('instances:create', async (data) => engine.createInstance(data));
  handle('instances:update', async (id, patch) => {
    const inst = await engine.instances.update(id, patch);
    engine.emit('instances-changed');
    return inst;
  });
  handle('instances:delete', async (id) => engine.deleteInstance(id));
  handle('instances:duplicate', async (id) => {
    const inst = await engine.instances.duplicate(id);
    engine.emit('instances-changed');
    return inst;
  });
  handle('instances:install', async (id) => engine.installInstance(id));
  handle('instances:repair', async (id) => engine.installInstance(id, { verify: true }));
  handle('instances:worlds', async (id) => engine.instances.listWorlds(id));
  handle('instances:launch', async (id, opts = {}) => {
    const s = settings.get();
    if (opts.offlineName && !s.developerMode) throw new Error('Enable Developer Mode to play with a custom username.');
    if (opts.offlineName) validateOfflineName(opts.offlineName);
    const detach = s.afterLaunch === 'close';
    const r = await engine.launch(id, { accountId: opts.accountId, offlineName: opts.offlineName, detach });
    // Remember the instance and (in developer mode) the "Play as" name, including clearing it.
    const patch = { selectedInstance: id };
    if (s.developerMode && typeof opts.offlineName === 'string') patch.lastOfflineName = opts.offlineName.trim();
    send('settings:changed', await settings.set(patch));
    if (s.afterLaunch === 'minimize' && win) win.minimize();
    if (s.afterLaunch === 'close') {
      setTimeout(() => {
        quitting = true;
        app.quit();
      }, 1500);
    }
    return r;
  });
  handle('instances:kill', async (id) => engine.kill(id));
  handle('instances:launchCommand', async (id, opts = {}) => {
    if (!settings.get().developerMode) throw new Error('Developer Mode is off.');
    return engine.launchCommand(id, opts);
  });
  handle('instances:running', async () => engine.runningList());
  handle('instances:log', async (id) => engine.sessionLog(id));
  handle('instances:setIcon', async (id) => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose an icon', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }] });
    if (r.canceled) return null;
    const src = r.filePaths[0];
    const st = await fsp.stat(src);
    if (st.size > 4 * 1024 * 1024) throw new Error('Pick an image smaller than 4 MB.');
    const dest = path.join(engine.instances.dir(id), '.lodestone', `icon${path.extname(src).toLowerCase()}`);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(src, dest);
    const inst = await engine.instances.update(id, { icon: `file:${dest}` });
    engine.emit('instances-changed');
    return inst;
  });

  // ---- accounts
  handle('accounts:list', async () => accounts.list());
  handle('accounts:select', async (id) => {
    await accounts.select(id);
    send('accounts:changed', await accounts.list());
  });
  handle('accounts:remove', async (id) => {
    await accounts.remove(id);
    send('accounts:changed', await accounts.list());
  });
  handle('accounts:addOffline', async (name) => {
    if (!settings.get().developerMode) throw new Error('Enable Developer Mode in Settings to add offline accounts.');
    const acc = await accounts.addOffline(name);
    send('accounts:changed', await accounts.list());
    return acc;
  });
  handle('accounts:addMicrosoft', async () => {
    const acc = await microsoftLogin();
    send('accounts:changed', await accounts.list());
    return acc;
  });
  handle('accounts:refresh', async (id) => {
    await accounts.refresh(id, { force: true });
    send('accounts:changed', await accounts.list());
  });

  // ---- tasks
  handle('tasks:list', async () => engine.tasks.list());
  handle('tasks:cancel', async (id) => engine.tasks.cancel(id));
  handle('tasks:dismiss', async (id) => engine.tasks.dismiss(id));

  // ---- Modrinth
  handle('modrinth:search', async (params) => modrinth.search(params));
  handle('modrinth:project', async (id) => modrinth.getProject(id));
  handle('modrinth:versions', async (id, filters) => modrinth.getProjectVersions(id, filters));
  handle('modrinth:categories', async () => modrinth.getCategories());
  handle('modrinth:projects', async (ids) => modrinth.getProjects(ids));

  // ---- instance content (mods, resource packs, shaders)
  handle('content:list', async (instanceId, type) => engine.content.list(instanceId, type));
  handle('content:installedIds', async (instanceId) => engine.content.installedProjectIds(instanceId));
  handle('content:install', async (instanceId, opts) => engine.installContent(instanceId, opts));
  handle('content:setEnabled', async (instanceId, type, file, enabled) => {
    await engine.content.setEnabled(instanceId, type, file, enabled);
    send('content:changed', { instanceId });
  });
  handle('content:remove', async (instanceId, type, file) => {
    await engine.content.remove(instanceId, type, file);
    send('content:changed', { instanceId });
  });
  handle('content:checkUpdates', async (instanceId, type) => engine.content.checkUpdates(await engine.instances.get(instanceId), type));
  handle('content:update', async (instanceId, type, updates) => engine.updateContent(instanceId, type, updates));
  handle('content:import', async (instanceId, type, files) => {
    let list = files;
    if (!list || !list.length) {
      const r = await dialog.showOpenDialog(win, {
        title: 'Add files',
        properties: ['openFile', 'multiSelections'],
        filters: type === 'mod' ? [{ name: 'Mods', extensions: ['jar', 'zip'] }] : [{ name: 'Packs', extensions: ['zip'] }],
      });
      if (r.canceled) return [];
      list = r.filePaths;
    }
    const added = await engine.content.importFiles(instanceId, type, list);
    send('content:changed', { instanceId });
    return added;
  });

  // ---- modpacks
  handle('modpack:install', async (opts) => engine.installModpack(opts));
  handle('modpack:importFile', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Import a Modrinth modpack', properties: ['openFile'], filters: [{ name: 'Modrinth modpack', extensions: ['mrpack'] }] });
    if (r.canceled) return null;
    return engine.installModpack({ file: r.filePaths[0] });
  });
}

function wireEngineEvents() {
  engine.tasks.on('update', (list) => send('tasks:update', list));
  engine.on('instances-changed', () => send('instances:changed'));
  engine.on('content-changed', (p) => send('content:changed', p));
  engine.on('game-log', (p) => send('game:log', p));
  engine.on('launcher-log', (p) => send('launcher:log', p));
  engine.on('game-state', (p) => send('game:state', p));
  engine.on('game-exit', (p) => {
    send('game:exit', p);
    if (settings.get().afterLaunch === 'minimize' && win && win.isMinimized() && engine.running.size === 0) win.restore();
  });
}

app.whenReady().then(async () => {
  settings = new Settings(path.join(app.getPath('userData'), 'settings.json'));
  accounts = new AccountStore(path.join(app.getPath('userData'), 'accounts.json'), crypt, () => settings.get());
  engine = new Engine({ getSettings: () => settings.get(), accounts, appVersion: pkg.version });
  nativeTheme.themeSource = 'dark';
  registerIpc();
  wireEngineEvents();
  await fsp.mkdir(settings.get().dataDir, { recursive: true }).catch(() => {});
  createWindow();
});

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.on('before-quit', () => {
  quitting = true;
});

app.on('window-all-closed', () => {
  app.quit();
});

// Harden: refuse any unexpected webviews or new windows from untrusted content.
app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (e) => e.preventDefault());
});

