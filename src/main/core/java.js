'use strict';

const fsp = require('fs/promises');
const path = require('path');
const { execFile } = require('child_process');
const { getJson } = require('./http');
const { downloadAll } = require('./download');
const { readJson, writeJson, exists, ensureDir, safeJoin } = require('./util');

const RUNTIME_INDEX_URL =
  'https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json';

/** Mojang's runtime platform key for this machine. */
function runtimePlatform(platform = process.platform, arch = process.arch) {
  if (platform === 'win32') return arch === 'arm64' ? 'windows-arm64' : arch === 'ia32' ? 'windows-x86' : 'windows-x64';
  if (platform === 'darwin') return arch === 'arm64' ? 'mac-os-arm64' : 'mac-os';
  return arch === 'ia32' ? 'linux-i386' : 'linux';
}

/** Platforms to try, in order, when the native one has no build of a runtime (emulation fallbacks). */
function platformFallbacks(platform) {
  switch (platform) {
    case 'windows-arm64':
      return ['windows-arm64', 'windows-x64'];
    case 'mac-os-arm64':
      return ['mac-os-arm64', 'mac-os'];
    default:
      return [platform];
  }
}

function javaBinary(runtimeHome, { console = false } = {}) {
  if (process.platform === 'win32') return path.join(runtimeHome, 'bin', console ? 'java.exe' : 'javaw.exe');
  if (process.platform === 'darwin') {
    return path.join(runtimeHome, 'jre.bundle', 'Contents', 'Home', 'bin', 'java');
  }
  return path.join(runtimeHome, 'bin', 'java');
}

/** Reads "java -version" from a binary. Resolves { major, version, raw } or null. */
function probeJava(javaPath) {
  return new Promise((resolve) => {
    let bin = javaPath;
    // javaw prints nothing useful on some setups; prefer java.exe next to it for probing.
    if (process.platform === 'win32' && /javaw\.exe$/i.test(bin)) bin = bin.replace(/javaw\.exe$/i, 'java.exe');
    execFile(bin, ['-version'], { timeout: 15000, windowsHide: true }, (err, stdout, stderr) => {
      const out = `${stdout || ''}\n${stderr || ''}`;
      const m = out.match(/version "([^"]+)"/);
      if (err && !m) return resolve(null);
      if (!m) return resolve(null);
      const version = m[1];
      let major = parseInt(version.split('.')[0], 10);
      if (major === 1) major = parseInt(version.split('.')[1], 10);
      resolve({ major, version, raw: out.trim() });
    });
  });
}

class JavaManager {
  constructor(paths, log = () => {}) {
    this.paths = paths;
    this.log = log;
    this._index = null;
  }

  async getIndex() {
    if (this._index) return this._index;
    const cache = path.join(this.paths.runtime, 'all.json');
    try {
      this._index = await getJson(RUNTIME_INDEX_URL, { timeout: 20000 });
      await writeJson(cache, this._index);
    } catch (err) {
      this._index = await readJson(cache, null);
      if (!this._index) throw new Error(`Could not load the Java runtime list: ${err.message}`);
    }
    return this._index;
  }

  /** Pick the best available runtime entry for a component / major version on this machine. */
  async pickRuntime(component, majorVersion) {
    const index = await this.getIndex();
    const platforms = platformFallbacks(runtimePlatform());
    const comp = component || 'jre-legacy';
    for (const plat of platforms) {
      const list = index[plat] && index[plat][comp];
      if (list && list.length) return { platform: plat, component: comp, entry: list[0] };
    }
    // Component unknown on this platform: find any component that ships the same major version.
    if (majorVersion) {
      for (const plat of platforms) {
        const comps = index[plat] || {};
        for (const [name, list] of Object.entries(comps)) {
          if (!list || !list.length) continue;
          const v = list[0].version && list[0].version.name;
          const major = v ? parseInt(v.startsWith('1.') ? v.split('.')[1] : v.split(/[.u]/)[0], 10) : NaN;
          if (major === majorVersion) return { platform: plat, component: name, entry: list[0] };
        }
      }
    }
    return null;
  }

  runtimeHome(component, platform) {
    return path.join(this.paths.runtime, component, platform, component);
  }

  /** Find an already-installed runtime without touching the network. */
  async findInstalled(component) {
    for (const plat of platformFallbacks(runtimePlatform())) {
      const home = this.runtimeHome(component, plat);
      const marker = path.join(this.paths.runtime, component, plat, '.installed.json');
      if ((await exists(marker)) && (await exists(javaBinary(home)))) return javaBinary(home);
    }
    return null;
  }

  /**
   * Make sure the Java runtime for a Minecraft version is installed. Returns the path to the java binary.
   */
  async ensureRuntime(javaVersion, { signal, onProgress, verify = false, concurrency = 16 } = {}) {
    const component = (javaVersion && javaVersion.component) || 'jre-legacy';
    const major = (javaVersion && javaVersion.majorVersion) || 8;
    let picked;
    try {
      picked = await this.pickRuntime(component, major);
    } catch (err) {
      const installed = await this.findInstalled(component);
      if (installed) {
        this.log(`Offline: using installed Java runtime ${component}`);
        return installed;
      }
      throw err;
    }
    if (!picked) {
      const installed = await this.findInstalled(component);
      if (installed) return installed;
      throw new Error(
        `Mojang does not provide Java ${major} (${component}) for ${runtimePlatform()}. ` +
          'Install Java manually and set its path in Settings → Java.'
      );
    }
    const { platform, entry } = picked;
    const comp = picked.component;
    const home = this.runtimeHome(comp, platform);
    const markerFile = path.join(this.paths.runtime, comp, platform, '.installed.json');
    const marker = await readJson(markerFile, null);
    const bin = javaBinary(home);
    if (!verify && marker && marker.manifestSha1 === entry.manifest.sha1 && (await exists(bin))) return bin;

    this.log(`Installing Java runtime ${comp} ${entry.version.name} (${platform})`);
    const manifest = await getJson(entry.manifest.url, { signal });
    const files = manifest.files || {};
    const downloads = [];
    const links = [];
    await ensureDir(home);
    for (const [rel, info] of Object.entries(files)) {
      const target = safeJoin(home, rel);
      if (info.type === 'directory') {
        await ensureDir(target);
      } else if (info.type === 'file') {
        const raw = info.downloads && info.downloads.raw;
        if (!raw) continue;
        downloads.push({ url: raw.url, path: target, sha1: raw.sha1, size: raw.size, executable: !!info.executable });
      } else if (info.type === 'link') {
        links.push({ path: target, target: info.target });
      }
    }
    await downloadAll(downloads, { signal, onProgress, verify, concurrency });
    for (const link of links) {
      const resolvedTarget = path.resolve(path.dirname(link.path), link.target);
      if (!resolvedTarget.startsWith(path.resolve(home))) continue;
      await fsp.rm(link.path, { force: true }).catch(() => {});
      try {
        if (process.platform === 'win32') await fsp.copyFile(resolvedTarget, link.path);
        else await fsp.symlink(link.target, link.path);
      } catch {
        await fsp.copyFile(resolvedTarget, link.path).catch(() => {});
      }
    }
    if (!(await exists(bin))) throw new Error(`Java runtime installed but ${bin} is missing`);
    await writeJson(markerFile, { manifestSha1: entry.manifest.sha1, version: entry.version.name, installedAt: Date.now() });
    return bin;
  }
}

module.exports = { JavaManager, runtimePlatform, javaBinary, probeJava, RUNTIME_INDEX_URL };
