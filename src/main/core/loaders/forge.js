'use strict';

const fsp = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');
const AdmZip = require('adm-zip');
const { getJson, getText, downloadToFile } = require('../http');
const { writeJson, readJson, exists, ensureDir, compareVersions, safeJoin } = require('../util');
const { mavenPath } = require('../maven');

const FORGE_MAVEN = 'https://maven.minecraftforge.net/net/minecraftforge/forge';
const FORGE_PROMOS = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json';
const NEO_API = 'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge';
const NEO_MAVEN = 'https://maven.neoforged.net/releases/net/neoforged/neoforge';

const cache = new Map();
async function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** NeoForge version → Minecraft version. "21.1.77" → "1.21.1", "21.0.5" → "1.21", "26.1.2.3" → "26.1.2", "26.2.0.9" → "26.2". */
function neoForgeToMinecraft(v) {
  const base = String(v).split('-')[0].split('+')[0];
  const parts = base.split('.');
  if (parts.length < 2) return null;
  const major = parseInt(parts[0], 10);
  if (!Number.isFinite(major) || major < 20) return null;
  if (major >= 25 && parts.length >= 4) {
    return parts[2] === '0' ? `${parts[0]}.${parts[1]}` : `${parts[0]}.${parts[1]}.${parts[2]}`;
  }
  return parts[1] === '0' ? `1.${parts[0]}` : `1.${parts[0]}.${parts[1]}`;
}

/** Run a Forge/NeoForge installer headlessly into the launcher's data directory. */
function runInstaller(javaPath, installerJar, targetDir, { log, signal, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const args = ['-Djava.awt.headless=true', '-jar', installerJar, '--installClient', targetDir];
    const child = spawn(javaPath, args, { cwd: path.dirname(installerJar), windowsHide: true });
    const tail = [];
    const onData = (buf) => {
      for (const line of buf.toString('utf8').split(/\r?\n/)) {
        if (!line.trim()) continue;
        tail.push(line);
        if (tail.length > 40) tail.shift();
        if (onLine) onLine(line);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    const onAbort = () => child.kill();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    child.on('error', (err) => reject(new Error(`Could not start the installer with ${javaPath}: ${err.message}`)));
    child.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (signal && signal.aborted) return reject(Object.assign(new Error('Cancelled'), { cancelled: true }));
      const out = tail.join('\n');
      if (code === 0 && !/There was an error during installation|Failed to install|Installation failed/i.test(out)) {
        return resolve(out);
      }
      if (log) log(out);
      reject(new Error(`The mod loader installer failed (exit code ${code}).\n${tail.slice(-8).join('\n')}`));
    });
  });
}

function javaConsoleBinary(javaPath) {
  if (process.platform === 'win32') return javaPath.replace(/javaw\.exe$/i, 'java.exe');
  return javaPath;
}

/**
 * Install from an installer jar. Handles:
 *  - legacy installers (install_profile.json with "versionInfo", Forge ≤ 1.12.2 builds from before 2018)
 *  - modern installers (spec ≥ 0 with version.json and processors), run headlessly with --installClient.
 */
async function installFromInstaller(ctx, installerJar, mcVersion) {
  const { paths, log = () => {}, signal, onStatus = () => {} } = ctx;
  const zip = new AdmZip(installerJar);
  const profileEntry = zip.getEntry('install_profile.json');
  if (!profileEntry) throw new Error('This installer is not supported (no install_profile.json).');
  const profile = JSON.parse(profileEntry.getData().toString('utf8').replace(/^﻿/, ''));

  if (profile.versionInfo) {
    // Legacy format: write the version JSON and extract the universal jar ourselves.
    const info = profile.versionInfo;
    const install = profile.install || {};
    info.inheritsFrom = info.inheritsFrom || install.minecraft || mcVersion;
    if (!info.jar) info.jar = info.inheritsFrom;
    const id = info.id;
    const universalEntry = install.filePath && zip.getEntry(install.filePath);
    if (!universalEntry || !install.path) throw new Error('Legacy installer is missing its universal jar.');
    const libPath = path.join(paths.libraries, mavenPath(install.path));
    await ensureDir(path.dirname(libPath));
    await fsp.writeFile(libPath, universalEntry.getData());
    // The universal jar is already on disk; stop the library downloader from fetching it again.
    for (const lib of info.libraries || []) {
      if (lib.name === install.path) delete lib.url;
    }
    await writeJson(paths.versionJson(id), info);
    log(`Installed legacy profile ${id}`);
    return id;
  }

  // Modern installer.
  const versionEntry = zip.getEntry(String(profile.json || '/version.json').replace(/^\//, ''));
  if (!versionEntry) throw new Error('This installer has no version.json.');
  const versionJson = JSON.parse(versionEntry.getData().toString('utf8').replace(/^﻿/, ''));
  const id = versionJson.id;

  // Extract bundled maven artifacts first (older modern installers ship the loader jar inside).
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory || !entry.entryName.startsWith('maven/')) continue;
    const target = safeJoin(paths.libraries, entry.entryName.slice('maven/'.length));
    if (!(await exists(target))) {
      await ensureDir(path.dirname(target));
      await fsp.writeFile(target, entry.getData());
    }
  }

  const needsProcessors = Array.isArray(profile.processors) && profile.processors.some((p) => !p.sides || p.sides.includes('client'));
  // Libraries with an empty URL are produced locally; if any is still missing we need the installer.
  let missingLocal = false;
  for (const l of versionJson.libraries || []) {
    const a = l.downloads && l.downloads.artifact;
    if (a && !a.url && !(await exists(path.join(paths.libraries, a.path || mavenPath(l.name))))) missingLocal = true;
  }
  if (needsProcessors || missingLocal) {
    // The official installer runs the binary patching steps; it needs a launcher_profiles.json.
    if (!(await exists(paths.launcherProfiles))) await writeJson(paths.launcherProfiles, { profiles: {}, version: 3 });
    onStatus('Running mod loader installer (this can take a minute)');
    const java = javaConsoleBinary(await ctx.ensureJava(mcVersion));
    let lines = 0;
    await runInstaller(java, installerJar, paths.root, {
      log,
      signal,
      onLine: (line) => {
        lines++;
        if (lines % 25 === 0 || /^(Downloading|Processor|Task|Extracting|Building|Injecting|Successfully)/.test(line)) {
          onStatus(line.length > 90 ? `${line.slice(0, 90)}…` : line);
        }
        log(`[installer] ${line}`);
      },
    });
  }
  // Always (re)write the version JSON so the launcher sees exactly what the installer defines.
  await writeJson(paths.versionJson(id), versionJson);
  return id;
}

const forge = {
  key: 'forge',
  name: 'Forge',

  async listAll() {
    return cached('forge-meta', 30 * 60 * 1000, async () => {
      const xml = await getText(`${FORGE_MAVEN}/maven-metadata.xml`, { timeout: 30000 });
      const versions = [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]);
      let promos = {};
      try {
        promos = (await getJson(FORGE_PROMOS, { timeout: 15000 })).promos || {};
      } catch {
        promos = {};
      }
      return { versions, promos };
    });
  },

  async listGameVersions() {
    const { versions } = await this.listAll();
    const set = new Set(versions.map((v) => v.split('-')[0]));
    return [...set].map((version) => ({ version, stable: true }));
  },

  async listLoaderVersions(mcVersion) {
    const { versions, promos } = await this.listAll();
    const rec = promos[`${mcVersion}-recommended`];
    const latest = promos[`${mcVersion}-latest`];
    const out = versions
      .filter((v) => v.split('-')[0] === mcVersion)
      .map((full) => {
        const forgeVer = full.slice(mcVersion.length + 1);
        const short = forgeVer.split('-')[0];
        return { version: full, display: forgeVer, recommended: short === rec, latest: short === latest, stable: true };
      });
    out.sort((a, b) => compareVersions(b.display, a.display));
    if (out.length && !out.some((x) => x.recommended)) (out.find((x) => x.latest) || out[0]).recommended = true;
    return out;
  },

  installerUrl(fullVersion) {
    return `${FORGE_MAVEN}/${fullVersion}/forge-${fullVersion}-installer.jar`;
  },

  async install(ctx, mcVersion, fullVersion) {
    const { paths, log = () => {}, signal } = ctx;
    const file = path.join(paths.cache, 'installers', `forge-${fullVersion}-installer.jar`);
    if (!(await exists(file))) {
      ctx.onStatus && ctx.onStatus(`Downloading Forge ${fullVersion}`);
      try {
        await downloadToFile(this.installerUrl(fullVersion), file, { signal });
      } catch (err) {
        if (err.status === 404) throw new Error(`Forge ${fullVersion} has no installer and cannot be installed automatically.`);
        throw err;
      }
    }
    log(`Installing Forge ${fullVersion}`);
    return installFromInstaller(ctx, file, mcVersion);
  },
};

const neoforge = {
  key: 'neoforge',
  name: 'NeoForge',

  async listAll() {
    return cached('neo-meta', 30 * 60 * 1000, async () => {
      const data = await getJson(NEO_API, { timeout: 30000 });
      return (data.versions || []).filter((v) => !/\+snapshot|craftmine|^0\./i.test(v));
    });
  },

  async listGameVersions() {
    const versions = await this.listAll();
    const set = new Set(versions.map(neoForgeToMinecraft).filter(Boolean));
    return [...set].map((version) => ({ version, stable: true }));
  },

  async listLoaderVersions(mcVersion) {
    const versions = await this.listAll();
    const out = versions
      .filter((v) => neoForgeToMinecraft(v) === mcVersion)
      .map((v) => ({ version: v, stable: !/beta|alpha/i.test(v) }));
    out.sort((a, b) => compareVersions(b.version, a.version));
    if (out.length) (out.find((x) => x.stable) || out[0]).recommended = true;
    return out;
  },

  installerUrl(version) {
    return `${NEO_MAVEN}/${version}/neoforge-${version}-installer.jar`;
  },

  async install(ctx, mcVersion, version) {
    const { paths, log = () => {}, signal } = ctx;
    const file = path.join(paths.cache, 'installers', `neoforge-${version}-installer.jar`);
    if (!(await exists(file))) {
      ctx.onStatus && ctx.onStatus(`Downloading NeoForge ${version}`);
      await downloadToFile(this.installerUrl(version), file, { signal });
    }
    log(`Installing NeoForge ${version}`);
    return installFromInstaller(ctx, file, mcVersion);
  },
};

module.exports = { forge, neoforge, neoForgeToMinecraft, installFromInstaller, readJson };
