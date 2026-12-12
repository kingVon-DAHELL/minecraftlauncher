'use strict';

const path = require('path');
const { getJson, downloadToFile } = require('./http');
const { readJson, writeJson, exists, hashFile } = require('./util');
const { rulesAllow } = require('./rules');
const { libraryKey } = require('./maven');

const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

class VersionService {
  constructor(paths, log = () => {}) {
    this.paths = paths;
    this.log = log;
    this._manifest = null;
    this._manifestAt = 0;
  }

  /** Mojang's version manifest, cached on disk so the launcher works offline. */
  async getManifest({ force = false } = {}) {
    if (!force && this._manifest && Date.now() - this._manifestAt < 10 * 60 * 1000) return this._manifest;
    const cacheFile = path.join(this.paths.versions, 'version_manifest_v2.json');
    try {
      const manifest = await getJson(MANIFEST_URL, { timeout: 15000, retries: 2 });
      await writeJson(cacheFile, manifest);
      this._manifest = manifest;
      this._manifestAt = Date.now();
    } catch (err) {
      const cached = await readJson(cacheFile, null);
      if (!cached) throw new Error(`Could not load the Minecraft version list: ${err.message}`);
      this.log(`Using cached version manifest (${err.message})`);
      this._manifest = cached;
      this._manifestAt = Date.now();
    }
    return this._manifest;
  }

  async listInstalledVersionIds() {
    const fsp = require('fs/promises');
    try {
      const dirs = await fsp.readdir(this.paths.versions, { withFileTypes: true });
      const out = [];
      for (const d of dirs) {
        if (d.isDirectory() && (await exists(this.paths.versionJson(d.name)))) out.push(d.name);
      }
      return out;
    } catch {
      return [];
    }
  }

  /** Load a version JSON from disk, downloading it from the manifest if needed (or if Mojang updated it). */
  async getVersionJson(id, { offline = false } = {}) {
    const file = this.paths.versionJson(id);
    const local = await exists(file);
    let entry = null;
    if (!offline) {
      try {
        const manifest = await this.getManifest();
        entry = manifest.versions.find((v) => v.id === id) || null;
      } catch (err) {
        if (!local) throw err;
      }
    }
    if (entry) {
      let upToDate = false;
      if (local && entry.sha1) {
        try {
          upToDate = (await hashFile(file)) === entry.sha1;
        } catch {
          upToDate = false;
        }
      } else if (local) {
        upToDate = true;
      }
      if (!upToDate) {
        this.log(`Downloading version metadata for ${id}`);
        try {
          await downloadToFile(entry.url, file, { sha1: entry.sha1 });
        } catch (err) {
          if (!local) throw err;
          this.log(`Could not refresh ${id}.json, using local copy: ${err.message}`);
        }
      }
    } else if (!local) {
      throw new Error(`Minecraft version "${id}" is not installed and is not in Mojang's version list.`);
    }
    return readJson(file);
  }

  /**
   * Resolve a version id into a single launchable description, following inheritsFrom chains
   * (mod loaders such as Fabric, Quilt, Forge and NeoForge inherit from a vanilla version).
   */
  async resolve(id, opts = {}) {
    const chain = [];
    let current = id;
    const seen = new Set();
    while (current) {
      if (seen.has(current)) throw new Error(`Circular inheritsFrom chain at ${current}`);
      seen.add(current);
      const json = await this.getVersionJson(current, opts);
      chain.unshift(json); // parent first
      current = json.inheritsFrom || null;
    }
    return mergeChain(chain, opts.env);
  }
}

/** Turn a legacy "minecraftArguments" string into argument entries. */
function splitLegacyArgs(str) {
  return String(str || '')
    .split(' ')
    .filter((s) => s.length > 0);
}

/**
 * Merge a parent→child chain of version JSONs. Child values override parent values;
 * libraries are concatenated (child first) and de-duplicated by group:artifact:classifier
 * after OS rules are applied, so a loader can replace a vanilla library version.
 */
function mergeChain(chain, env) {
  const base = chain[0];
  const top = chain[chain.length - 1];
  const out = {
    id: top.id,
    // The vanilla version whose client jar is used.
    jarId: null,
    mainClass: null,
    type: null,
    assets: null,
    assetIndex: null,
    downloads: null,
    javaVersion: null,
    logging: null,
    minecraftArguments: null,
    gameArgs: [],
    jvmArgs: [],
    hasJvmArgs: false,
    defaultUserJvm: null,
    libraries: [],
    releaseTime: null,
    chainIds: chain.map((v) => v.id),
    baseId: base.id,
  };

  const libLists = [];
  for (const v of chain) {
    if (v.mainClass) out.mainClass = v.mainClass;
    if (v.type) out.type = v.type;
    if (v.assets) out.assets = v.assets;
    if (v.assetIndex) out.assetIndex = v.assetIndex;
    if (v.downloads && v.downloads.client) out.downloads = v.downloads;
    if (v.javaVersion) out.javaVersion = v.javaVersion;
    if (v.logging && v.logging.client) out.logging = v.logging;
    if (v.releaseTime) out.releaseTime = v.releaseTime;
    if (v.jar) out.jarId = v.jar;
    if (v.minecraftArguments) out.minecraftArguments = v.minecraftArguments;
    if (v.arguments) {
      if (Array.isArray(v.arguments.game)) out.gameArgs.push(...v.arguments.game);
      if (Array.isArray(v.arguments.jvm)) {
        out.jvmArgs.push(...v.arguments.jvm);
        out.hasJvmArgs = true;
      }
      if (Array.isArray(v.arguments['default-user-jvm'])) out.defaultUserJvm = v.arguments['default-user-jvm'];
    }
    libLists.push(Array.isArray(v.libraries) ? v.libraries : []);
  }

  // Legacy arguments come first (they are the "main" args), then any modern game args from children.
  if (out.minecraftArguments) {
    out.gameArgs = [...splitLegacyArgs(out.minecraftArguments), ...out.gameArgs];
  }

  if (!out.jarId) {
    // Use the top-most version in the chain that actually has a client download.
    for (let i = chain.length - 1; i >= 0; i--) {
      if (chain[i].downloads && chain[i].downloads.client) {
        out.jarId = chain[i].id;
        break;
      }
    }
    if (!out.jarId) out.jarId = base.id;
  }

  // Child libraries first, then parent libraries; first occurrence of a key wins. If a child lists
  // the exact same library without download info (old Forge profiles do), keep the parent's richer entry.
  const seen = new Map();
  for (let i = libLists.length - 1; i >= 0; i--) {
    for (const lib of libLists[i]) {
      if (!lib || !lib.name) continue;
      if (!rulesAllow(lib.rules, {}, env)) continue;
      const nativeSuffix = lib.natives ? ':natives' : '';
      const key = libraryKey(lib.name) + nativeSuffix;
      if (seen.has(key)) {
        const idx = seen.get(key);
        const existing = out.libraries[idx];
        if (existing.name === lib.name && !existing.downloads && lib.downloads) out.libraries[idx] = lib;
        continue;
      }
      seen.set(key, out.libraries.length);
      out.libraries.push(lib);
    }
  }
  return out;
}

module.exports = { VersionService, mergeChain, MANIFEST_URL, splitLegacyArgs };
