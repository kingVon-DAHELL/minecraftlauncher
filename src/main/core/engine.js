'use strict';

const { EventEmitter } = require('events');
const fsp = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');
const { makePaths } = require('./paths');
const { VersionService } = require('./versions');
const { JavaManager, probeJava } = require('./java');
const { installVersion, prepareLegacyAssets } = require('./installer');
const { buildCommand, maybeUseArgfile, redactCommand, quoteForShell, LogParser, findNewCrashReport, totalMemoryMb } = require('./launch');
const { InstanceStore } = require('./instances');
const { ContentManager } = require('./content');
const { TaskManager } = require('./tasks');
const { fabric, quilt } = require('./loaders/fabriclike');
const { forge, neoforge } = require('./loaders/forge');
const modpack = require('./modpack');
const modrinth = require('./modrinth');
const { exists, randomId } = require('./util');
const { downloadToFile } = require('./http');

const LOADERS = { fabric, quilt, forge, neoforge };
const MAX_LOG_LINES = 20000;

function defaultMemoryMax() {
  const total = totalMemoryMb();
  // Half of RAM, between 2 GB and 6 GB: plenty for vanilla and most modpacks without starving the OS.
  return Math.max(2048, Math.min(6144, Math.floor(total / 2 / 512) * 512));
}

class Engine extends EventEmitter {
  /**
   * @param {object} opts
   *   getSettings(): current settings object
   *   accounts: AccountStore
   *   appVersion: launcher version string
   */
  constructor({ getSettings, accounts, appVersion }) {
    super();
    this.getSettings = getSettings;
    this.accounts = accounts;
    this.appVersion = appVersion || '1.0.0';
    this.tasks = new TaskManager();
    this.running = new Map(); // instanceId -> session
    this.sessions = new Map(); // instanceId -> last session logs (kept after exit)
    this.busy = new Set();
    this.reconfigure();
  }

  log(text, level = 'INFO') {
    this.emit('launcher-log', { time: Date.now(), text, level });
  }

  /** (Re)build services from the current data directory. */
  reconfigure() {
    const settings = this.getSettings();
    this.paths = makePaths(settings.dataDir);
    const log = (t) => this.log(t);
    this.versions = new VersionService(this.paths, log);
    this.java = new JavaManager(this.paths, log);
    this.instances = new InstanceStore(this.paths);
    this.content = new ContentManager(this.instances, log);
  }

  // ---------------------------------------------------------------- versions

  async listMinecraftVersions() {
    const manifest = await this.versions.getManifest();
    return {
      latest: manifest.latest,
      versions: manifest.versions.map((v) => ({ id: v.id, type: v.type, releaseTime: v.releaseTime })),
    };
  }

  async loaderGameVersions(loader) {
    const l = LOADERS[loader];
    if (!l) return null;
    return (await l.listGameVersions()).map((v) => v.version);
  }

  async listLoaderVersions(loader, mcVersion) {
    const l = LOADERS[loader];
    if (!l) return [];
    return l.listLoaderVersions(mcVersion);
  }

  // ---------------------------------------------------------------- java

  async javaFor(instance, resolved, task) {
    const settings = this.getSettings();
    const custom = (instance.javaPath || settings.javaPath || '').trim();
    if (custom) {
      let p = custom;
      if (process.platform === 'win32' && /java\.exe$/i.test(p)) {
        const w = p.replace(/java\.exe$/i, 'javaw.exe');
        if (await exists(w)) p = w;
      }
      if (!(await exists(p))) throw new Error(`The Java path set in settings does not exist:\n${custom}`);
      const info = await probeJava(p);
      const need = resolved.javaVersion && resolved.javaVersion.majorVersion;
      if (info && need && info.major < need) {
        throw new Error(`This version needs Java ${need}, but the custom Java is version ${info.major}. Clear the custom Java path to use the automatic runtime.`);
      }
      return { path: p, major: info ? info.major : null, custom: true };
    }
    task && task.status(`Preparing Java ${(resolved.javaVersion && resolved.javaVersion.majorVersion) || 8}`);
    const p = await this.java.ensureRuntime(resolved.javaVersion, {
      signal: task && task.signal,
      onProgress: task && task.progress,
      concurrency: settings.concurrentDownloads,
    });
    return { path: p, major: (resolved.javaVersion && resolved.javaVersion.majorVersion) || 8, custom: false };
  }

  /** Java runtime for a vanilla Minecraft version (used to run Forge/NeoForge installers). */
  async javaForMinecraft(mcVersion, task) {
    const json = await this.versions.getVersionJson(mcVersion);
    return this.java.ensureRuntime(json.javaVersion, {
      signal: task && task.signal,
      onProgress: task && task.progress,
      concurrency: this.getSettings().concurrentDownloads,
    });
  }

  // ---------------------------------------------------------------- install

  async installResolved(resolved, task, { verify = false } = {}) {
    return installVersion(resolved, this.paths, {
      signal: task.signal,
      onProgress: task.progress,
      onStatus: task.status,
      verify,
      concurrency: this.getSettings().concurrentDownloads,
      log: (t) => this.log(t),
    });
  }

  /** Ensure the instance's mod loader profile exists; returns the version id to launch. */
  async ensureLoader(instance, task, { force = false } = {}) {
    if (instance.loader === 'vanilla') return instance.mcVersion;
    const loader = LOADERS[instance.loader];
    if (!loader) throw new Error(`Unknown mod loader ${instance.loader}`);
    if (!force && instance.versionId && (await exists(this.paths.versionJson(instance.versionId)))) return instance.versionId;

    let loaderVersion = instance.loaderVersion;
    if (!loaderVersion) {
      task.status(`Finding the latest ${loader.name} version`);
      const list = await loader.listLoaderVersions(instance.mcVersion);
      const pick = list.find((x) => x.recommended) || list[0];
      if (!pick) throw new Error(`${loader.name} is not available for Minecraft ${instance.mcVersion}.`);
      loaderVersion = pick.version;
    }

    // Vanilla must be installed first (Forge/NeoForge patch the client jar).
    task.status(`Installing Minecraft ${instance.mcVersion}`);
    const vanilla = await this.versions.resolve(instance.mcVersion);
    await this.installResolved(vanilla, task);

    task.status(`Installing ${loader.name} ${loaderVersion}`);
    const id = await loader.install(
      {
        paths: this.paths,
        log: (t) => this.log(t),
        signal: task.signal,
        onStatus: task.status,
        ensureJava: (mc) => this.javaForMinecraft(mc, task),
      },
      instance.mcVersion,
      loaderVersion
    );
    await this.instances.update(instance.id, { versionId: id, loaderVersion, installed: false });
    instance.versionId = id;
    instance.loaderVersion = loaderVersion;
    return id;
  }

  /** Download/verify everything an instance needs. Returns launch context. */
  async prepare(instance, task, { verify = false } = {}) {
    let versionId = await this.ensureLoader(instance, task);
    task.status('Reading version data');
    let resolved = await this.versions.resolve(versionId);
    let installed;
    try {
      installed = await this.installResolved(resolved, task, { verify });
    } catch (err) {
      if (err.code !== 'LOADER_INCOMPLETE') throw err;
      // A generated loader file went missing: reinstall the loader once.
      this.log('Mod loader files are incomplete, reinstalling…');
      versionId = await this.ensureLoader(instance, task, { force: true });
      resolved = await this.versions.resolve(versionId);
      installed = await this.installResolved(resolved, task, { verify });
    }
    const java = await this.javaFor(instance, resolved, task);
    if (!instance.installed) await this.instances.update(instance.id, { installed: true });
    return { resolved, installed, java };
  }

  /** Install an instance's game files ahead of time (used after creating an instance). */
  async installInstance(instanceId, { verify = false } = {}) {
    const instance = await this.instances.get(instanceId);
    if (this.busy.has(instanceId)) throw new Error('This instance is busy.');
    this.busy.add(instanceId);
    this.emit('instances-changed');
    const task = this.tasks.create(`${verify ? 'Repairing' : 'Installing'} ${instance.name}`, { instanceId });
    try {
      await this.prepare(instance, task, { verify });
      task.done(verify ? 'Repaired' : 'Ready to play');
    } catch (err) {
      task.fail(err);
      throw err;
    } finally {
      this.busy.delete(instanceId);
      this.emit('instances-changed');
    }
  }

  // ---------------------------------------------------------------- launch

  async buildLaunch(instance, auth, task) {
    const settings = this.getSettings();
    const { resolved, installed, java } = await this.prepare(instance, task);
    const gameDir = this.instances.dir(instance.id);
    const legacyAssets = await prepareLegacyAssets(installed.assetPlan, this.paths, gameDir);
    const memMax = instance.memoryMax || settings.memoryMax || defaultMemoryMax();
    const memMin = Math.min(instance.memoryMin || settings.memoryMin || 512, memMax);
    const resolution = instance.resolution || settings.resolution || null;
    const cmd = buildCommand(resolved, {
      env: undefined,
      javaPath: java.path,
      classpath: installed.classpath,
      launchJar: installed.launchJar,
      nativesDir: installed.nativesDir,
      librariesDir: this.paths.libraries,
      gameDir,
      assetsRoot: this.paths.assets,
      gameAssets: legacyAssets || this.paths.assets,
      loggingFile: installed.loggingFile,
      auth,
      memory: { min: memMin, max: memMax },
      jvmArgs: [settings.jvmArgs, instance.jvmArgs].filter(Boolean).join(' '),
      gameArgs: instance.gameArgs,
      resolution,
      server: instance.autoJoin,
      launcherVersion: this.appVersion,
      demo: false,
    });
    cmd.args.splice(cmd.args.indexOf(resolved.mainClass), 0, '-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8');
    return { cmd, resolved, java, gameDir };
  }

  /** Show the exact command (with secrets removed) - developer mode feature. */
  async launchCommand(instanceId, { accountId, offlineName } = {}) {
    const instance = await this.instances.get(instanceId);
    const auth = await this.accounts.launchAuth({ accountId, offlineName });
    const task = this.tasks.create(`Preparing ${instance.name}`, { instanceId });
    try {
      const { cmd } = await this.buildLaunch(instance, auth, task);
      task.done('Command ready');
      return redactCommand(cmd, [auth.accessToken]).map(quoteForShell).join(' ');
    } catch (err) {
      task.fail(err);
      throw err;
    }
  }

  async launch(instanceId, { accountId, offlineName, detach = false } = {}) {
    if (this.running.has(instanceId)) throw new Error('This instance is already running.');
    if (this.busy.has(instanceId)) throw new Error('This instance is busy installing.');
    const instance = await this.instances.get(instanceId);
    this.busy.add(instanceId);
    this.emit('instances-changed');
    const task = this.tasks.create(`Launching ${instance.name}`, { instanceId });
    let session;
    try {
      task.status('Signing in');
      const auth = await this.accounts.launchAuth({ accountId, offlineName });
      const { cmd, resolved, java, gameDir } = await this.buildLaunch(instance, auth, task);
      const finalCmd = await maybeUseArgfile(cmd, { javaMajor: java.major, dir: path.join(gameDir, '.lodestone') });

      task.status('Starting Minecraft');
      session = {
        id: randomId(8),
        instanceId,
        name: instance.name,
        username: auth.name,
        offline: auth.offline,
        versionId: resolved.id,
        startedAt: Date.now(),
        lines: [],
        exitCode: null,
        state: 'starting',
      };
      this.sessions.set(instanceId, session);
      this.pushLines(session, [
        { text: `Launching ${instance.name} (${resolved.id}) as ${auth.name}${auth.offline ? ' [offline]' : ''}`, level: 'LAUNCHER' },
        { text: `Java: ${java.path}`, level: 'LAUNCHER' },
        { text: `Game directory: ${gameDir}`, level: 'LAUNCHER' },
      ]);
      if (this.getSettings().developerMode) {
        this.pushLines(session, [{ text: `Command: ${redactCommand(finalCmd, [auth.accessToken]).map(quoteForShell).join(' ')}`, level: 'LAUNCHER' }]);
      }

      const child = spawn(finalCmd.java, finalCmd.args, {
        cwd: gameDir,
        env: { ...process.env },
        detached: true,
        stdio: detach ? 'ignore' : ['ignore', 'pipe', 'pipe'],
      });
      const spawned = new Promise((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
      child.on('error', (e) => this.log(`Game process error: ${e.message}`, 'ERROR'));
      session.child = child;
      session.pid = child.pid;
      this.running.set(instanceId, session);
      try {
        await spawned;
      } catch (e) {
        throw new Error(`Could not start Java (${finalCmd.java}): ${e.message}`);
      }
      session.state = 'running';
      await this.instances.update(instanceId, { lastPlayed: Date.now() });

      if (!detach) {
        const out = new LogParser();
        const err = new LogParser();
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', (d) => this.pushLines(session, out.push(d)));
        child.stderr.on('data', (d) => this.pushLines(session, err.push(d).map((l) => ({ ...l, level: l.level === 'INFO' ? 'STDERR' : l.level }))));
        child.on('close', (code, signal) => {
          this.pushLines(session, [...out.flush(), ...err.flush()]);
          this.onExit(session, instance, code, signal, finalCmd.argfile);
        });
      } else {
        child.on('exit', (code, signal) => this.onExit(session, instance, code, signal, finalCmd.argfile));
        child.unref();
      }
      task.done('Minecraft started');
      this.emit('game-state', this.runningList());
      this.emit('game-started', { instanceId, name: instance.name });
      return { pid: child.pid };
    } catch (err) {
      if (session) {
        this.pushLines(session, [{ text: `Launch failed: ${err.message}`, level: 'ERROR' }]);
        session.state = 'failed';
        this.running.delete(instanceId);
      }
      task.fail(err);
      throw err;
    } finally {
      this.busy.delete(instanceId);
      this.emit('instances-changed');
    }
  }

  pushLines(session, lines) {
    if (!lines || !lines.length) return;
    const stamped = lines.map((l) => ({ ...l, t: Date.now() }));
    session.lines.push(...stamped);
    if (session.lines.length > MAX_LOG_LINES) session.lines.splice(0, session.lines.length - MAX_LOG_LINES);
    this.emit('game-log', { instanceId: session.instanceId, sessionId: session.id, lines: stamped });
  }

  async onExit(session, instance, code, signal, argfile) {
    if (session.state === 'exited') return;
    session.state = 'exited';
    session.exitCode = code;
    this.running.delete(session.instanceId);
    if (argfile) fsp.rm(argfile, { force: true }).catch(() => {});
    const seconds = Math.round((Date.now() - session.startedAt) / 1000);
    try {
      const fresh = await this.instances.get(session.instanceId);
      await this.instances.update(session.instanceId, { playTime: (fresh.playTime || 0) + seconds });
    } catch {
      /* instance deleted while running */
    }
    const killed = session.killed || signal === 'SIGTERM' || signal === 'SIGKILL';
    const crashed = !killed && code !== 0 && code !== null;
    this.pushLines(session, [{ text: `Minecraft exited with code ${code}${signal ? ` (${signal})` : ''} after ${seconds}s`, level: crashed ? 'ERROR' : 'LAUNCHER' }]);
    let crashReport = null;
    if (crashed) crashReport = await findNewCrashReport(this.instances.dir(session.instanceId), session.startedAt);
    this.emit('game-state', this.runningList());
    this.emit('game-exit', {
      instanceId: session.instanceId,
      name: instance.name,
      code,
      crashed,
      crashReport,
      tail: session.lines.slice(-40).map((l) => l.text),
    });
    this.emit('instances-changed');
  }

  kill(instanceId) {
    const s = this.running.get(instanceId);
    if (!s || !s.child) return false;
    s.killed = true;
    try {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(s.child.pid), '/T', '/F'], { windowsHide: true });
      else process.kill(-s.child.pid, 'SIGTERM');
    } catch {
      try {
        s.child.kill('SIGKILL');
      } catch {
        /* already gone */
      }
    }
    return true;
  }

  runningList() {
    return [...this.running.values()].map((s) => ({ instanceId: s.instanceId, name: s.name, pid: s.pid, startedAt: s.startedAt, username: s.username }));
  }

  sessionLog(instanceId) {
    const s = this.sessions.get(instanceId);
    if (!s) return null;
    return { sessionId: s.id, instanceId, name: s.name, state: s.state, exitCode: s.exitCode, startedAt: s.startedAt, lines: s.lines };
  }

  // ---------------------------------------------------------------- instances

  async createInstance(data, { install = true } = {}) {
    const inst = await this.instances.create(data);
    this.emit('instances-changed');
    if (install) this.installInstance(inst.id).catch((err) => this.log(`Install of ${inst.name} failed: ${err.message}`, 'ERROR'));
    return inst;
  }

  async deleteInstance(id) {
    if (this.running.has(id)) throw new Error('Stop the game before deleting this instance.');
    if (this.busy.has(id)) throw new Error('This instance is busy.');
    await this.instances.remove(id);
    this.sessions.delete(id);
    this.emit('instances-changed');
  }

  // ---------------------------------------------------------------- content & modpacks

  async installContent(instanceId, { projectId, versionId, type }) {
    const instance = await this.instances.get(instanceId);
    const task = this.tasks.create(`Installing to ${instance.name}`, { instanceId });
    try {
      const res = await this.content.install(instance, { projectId, versionId, type, signal: task.signal, onStatus: task.status });
      const names = res.installed.map((i) => i.title);
      task.done(names.length > 1 ? `Installed ${names[0]} + ${names.length - 1} dependenc${names.length === 2 ? 'y' : 'ies'}` : `Installed ${names[0]}`);
      this.emit('content-changed', { instanceId });
      return res;
    } catch (err) {
      task.fail(err);
      throw err;
    }
  }

  async updateContent(instanceId, type, updates) {
    const instance = await this.instances.get(instanceId);
    const task = this.tasks.create(`Updating ${updates.length} item${updates.length === 1 ? '' : 's'} in ${instance.name}`, { instanceId });
    try {
      let n = 0;
      for (const u of updates) {
        task.status(`Updating ${u.title} (${++n}/${updates.length})`);
        await this.content.install(instance, { projectId: u.projectId, versionId: u.versionId, type, signal: task.signal, onStatus: () => {} });
      }
      task.done(`Updated ${updates.length} item${updates.length === 1 ? '' : 's'}`);
      this.emit('content-changed', { instanceId });
    } catch (err) {
      task.fail(err);
      throw err;
    }
  }

  /** Create an instance from a Modrinth modpack (a project version or a local .mrpack file). */
  async installModpack({ projectId, versionId, file, name: nameOverride }) {
    const task = this.tasks.create('Installing modpack');
    let instance;
    try {
      let packFile = file;
      let project = null;
      let version = null;
      if (!packFile) {
        project = await modrinth.getProject(projectId);
        task.status(`Fetching ${project.title}`);
        version = versionId ? await modrinth.getVersion(versionId) : modrinth.pickBestVersion(await modrinth.getProjectVersions(projectId));
        if (!version) throw new Error('This modpack has no versions.');
        const f = (version.files || []).find((x) => x.primary && x.filename.endsWith('.mrpack')) || (version.files || []).find((x) => x.filename.endsWith('.mrpack'));
        if (!f) throw new Error('This modpack version has no .mrpack file.');
        packFile = path.join(this.paths.cache, 'modpacks', `${version.id}.mrpack`);
        await downloadToFile(f.url, packFile, { sha1: f.hashes && f.hashes.sha1, signal: task.signal });
      }
      const info = modpack.packInfo(packFile);
      const name = nameOverride || (project ? project.title : info.name) || 'Modpack';
      task.title = `Installing ${name}`;
      instance = await this.instances.create({
        name,
        mcVersion: info.mcVersion,
        loader: info.loader,
        loaderVersion: info.loaderVersion,
        icon: project && project.icon_url ? project.icon_url : 'chest',
        modpack: project ? { projectId: project.id, versionId: version.id, title: project.title, versionNumber: version.version_number } : { file: path.basename(packFile), title: info.name },
      });
      this.emit('instances-changed');
      this.busy.add(instance.id);
      await modpack.installPackFiles(packFile, this.instances.dir(instance.id), {
        signal: task.signal,
        onProgress: task.progress,
        onStatus: task.status,
        concurrency: this.getSettings().concurrentDownloads,
      });
      await this.prepare(await this.instances.get(instance.id), task);
      task.done(`${name} is ready`);
      return instance;
    } catch (err) {
      task.fail(err);
      if (instance && err.cancelled) await this.instances.remove(instance.id).catch(() => {});
      throw err;
    } finally {
      if (instance) this.busy.delete(instance.id);
      this.emit('instances-changed');
    }
  }

  isBusy(id) {
    return this.busy.has(id);
  }
}

module.exports = { Engine, LOADERS, defaultMemoryMax };
