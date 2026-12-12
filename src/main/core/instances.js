'use strict';

const fsp = require('fs/promises');
const path = require('path');
const { readJson, writeJson, exists, ensureDir, randomId, slugify } = require('./util');

const LOADERS = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];
const META_DIR = '.lodestone';

function sanitizeInstance(raw, id) {
  const inst = {
    id,
    name: String(raw.name || 'New instance').trim().slice(0, 64) || 'New instance',
    mcVersion: String(raw.mcVersion || ''),
    loader: LOADERS.includes(raw.loader) ? raw.loader : 'vanilla',
    loaderVersion: raw.loaderVersion ? String(raw.loaderVersion) : null,
    versionId: raw.versionId || null,
    icon: raw.icon || 'grass',
    created: raw.created || Date.now(),
    lastPlayed: raw.lastPlayed || null,
    playTime: Number(raw.playTime) || 0,
    memoryMin: raw.memoryMin != null ? Number(raw.memoryMin) || null : null,
    memoryMax: raw.memoryMax != null ? Number(raw.memoryMax) || null : null,
    javaPath: raw.javaPath || '',
    jvmArgs: raw.jvmArgs || '',
    gameArgs: raw.gameArgs || '',
    resolution: raw.resolution && typeof raw.resolution === 'object' ? raw.resolution : null,
    autoJoin: raw.autoJoin || '',
    modpack: raw.modpack || null,
    installed: !!raw.installed,
  };
  if (inst.loader === 'vanilla') inst.loaderVersion = null;
  return inst;
}

class InstanceStore {
  constructor(paths) {
    this.paths = paths;
  }

  dir(id) {
    if (typeof id !== 'string' || !/^[a-z0-9._-]+$/i.test(id) || /^\.+$/.test(id)) throw new Error('Invalid instance id');
    return path.join(this.paths.instances, id);
  }

  metaFile(id) {
    return path.join(this.dir(id), 'instance.json');
  }

  async list() {
    await ensureDir(this.paths.instances);
    const entries = await fsp.readdir(this.paths.instances, { withFileTypes: true });
    const out = [];
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const file = path.join(this.paths.instances, e.name, 'instance.json');
      const raw = await readJson(file, null);
      if (raw) out.push(sanitizeInstance(raw, e.name));
    }
    out.sort((a, b) => (b.lastPlayed || b.created) - (a.lastPlayed || a.created));
    return out;
  }

  async get(id) {
    const raw = await readJson(this.metaFile(id), null);
    if (!raw) throw new Error('Instance not found');
    return sanitizeInstance(raw, id);
  }

  async create(data) {
    if (!data.mcVersion) throw new Error('Choose a Minecraft version');
    await ensureDir(this.paths.instances);
    let id = slugify(data.name);
    while (await exists(this.dir(id))) id = `${slugify(data.name)}-${randomId(4)}`;
    const inst = sanitizeInstance({ ...data, created: Date.now(), installed: false }, id);
    const dir = this.dir(id);
    await ensureDir(dir);
    for (const sub of ['mods', 'resourcepacks', 'shaderpacks', 'saves', 'screenshots', META_DIR]) await ensureDir(path.join(dir, sub));
    await writeJson(this.metaFile(id), inst);
    return inst;
  }

  async update(id, patch) {
    const current = await this.get(id);
    const next = sanitizeInstance({ ...current, ...patch }, id);
    // Changing the game version or loader means the loader must be (re)installed.
    if (current.mcVersion !== next.mcVersion || current.loader !== next.loader || current.loaderVersion !== next.loaderVersion) {
      next.versionId = patch.versionId || null;
      next.installed = !!patch.installed;
    }
    await writeJson(this.metaFile(id), next);
    return next;
  }

  async remove(id) {
    const dir = this.dir(id);
    if (!(await exists(path.join(dir, 'instance.json')))) throw new Error('Instance not found');
    await fsp.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }

  async duplicate(id) {
    const src = await this.get(id);
    const copy = await this.create({ ...src, name: `${src.name} (copy)` });
    const from = this.dir(id);
    const to = this.dir(copy.id);
    const entries = await fsp.readdir(from);
    for (const name of entries) {
      if (name === 'instance.json') continue;
      await fsp.cp(path.join(from, name), path.join(to, name), { recursive: true, force: true });
    }
    return this.update(copy.id, { versionId: src.versionId, installed: src.installed, modpack: src.modpack });
  }

  async listWorlds(id) {
    const saves = path.join(this.dir(id), 'saves');
    try {
      const entries = await fsp.readdir(saves, { withFileTypes: true });
      const out = [];
      for (const e of entries) {
        if (!e.isDirectory()) continue;
        const level = path.join(saves, e.name, 'level.dat');
        try {
          const st = await fsp.stat(level);
          const icon = path.join(saves, e.name, 'icon.png');
          out.push({ name: e.name, lastPlayed: st.mtimeMs, icon: (await exists(icon)) ? icon : null });
        } catch {
          /* not a world */
        }
      }
      out.sort((a, b) => b.lastPlayed - a.lastPlayed);
      return out;
    } catch {
      return [];
    }
  }
}

module.exports = { InstanceStore, LOADERS, META_DIR, sanitizeInstance };
