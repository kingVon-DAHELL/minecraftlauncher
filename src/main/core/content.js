'use strict';

const fsp = require('fs/promises');
const path = require('path');
const modrinth = require('./modrinth');
const { downloadToFile } = require('./http');
const { readJson, writeJson, ensureDir, hashFile, exists, safeJoin } = require('./util');
const { META_DIR } = require('./instances');

const CONTENT_EXT = {
  mods: ['.jar', '.zip', '.litemod'],
  resourcepacks: ['.zip'],
  shaderpacks: ['.zip'],
  datapacks: ['.zip'],
};

/**
 * Manages mods / resource packs / shaders inside an instance, with metadata from Modrinth.
 * An index (<instance>/.lodestone/content.json) remembers which Modrinth project each file came from.
 */
class ContentManager {
  constructor(instances, log = () => {}) {
    this.instances = instances;
    this.log = log;
    this.locks = new Map();
  }

  folderFor(type) {
    const t = modrinth.CONTENT_TYPES[type];
    if (!t || !t.folder) throw new Error(`Unsupported content type: ${type}`);
    return t.folder;
  }

  indexFile(instanceId) {
    return path.join(this.instances.dir(instanceId), META_DIR, 'content.json');
  }

  async readIndex(instanceId) {
    const idx = await readJson(this.indexFile(instanceId), { files: {} });
    if (!idx.files || typeof idx.files !== 'object') idx.files = {};
    return idx;
  }

  /** Serialise index read-modify-write per instance. */
  async withIndex(instanceId, fn) {
    const prev = this.locks.get(instanceId) || Promise.resolve();
    let release;
    const mine = new Promise((r) => (release = r));
    const chained = prev.then(() => mine);
    this.locks.set(instanceId, chained);
    await prev;
    try {
      const idx = await this.readIndex(instanceId);
      const result = await fn(idx);
      await writeJson(this.indexFile(instanceId), idx);
      return result;
    } finally {
      release();
      if (this.locks.get(instanceId) === chained) this.locks.delete(instanceId);
    }
  }

  /** List installed content of a type, identifying unknown files through Modrinth by hash. */
  async list(instanceId, type) {
    const folder = this.folderFor(type);
    const dir = path.join(this.instances.dir(instanceId), folder);
    await ensureDir(dir);
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const exts = CONTENT_EXT[folder] || ['.zip'];
    const items = [];
    for (const e of entries) {
      const isDisabled = e.name.endsWith('.disabled');
      const base = isDisabled ? e.name.slice(0, -'.disabled'.length) : e.name;
      const ext = path.extname(base).toLowerCase();
      const isPackDir = e.isDirectory() && (folder === 'resourcepacks' || folder === 'shaderpacks');
      if (!isPackDir && !(e.isFile() && exts.includes(ext))) continue;
      let size = 0;
      try {
        size = isPackDir ? 0 : (await fsp.stat(path.join(dir, e.name))).size;
      } catch {
        /* ignore */
      }
      items.push({ file: e.name, base, enabled: !isDisabled, isDir: isPackDir, size, key: `${folder}/${base}` });
    }

    let idx = await this.readIndex(instanceId);
    const unknown = items.filter((it) => !it.isDir && !(idx.files[it.key] && idx.files[it.key].checked));
    if (unknown.length) {
      try {
        await this.identify(instanceId, folder, unknown);
        idx = await this.readIndex(instanceId);
      } catch (err) {
        this.log(`Could not identify content via Modrinth: ${err.message}`);
      }
    }
    for (const it of items) {
      const meta = idx.files[it.key] || {};
      it.projectId = meta.projectId || null;
      it.versionId = meta.versionId || null;
      it.title = meta.title || it.base.replace(/\.(jar|zip|litemod)$/i, '');
      it.iconUrl = meta.iconUrl || null;
      it.versionNumber = meta.versionNumber || null;
      it.author = meta.author || null;
      it.description = meta.description || null;
      it.slug = meta.slug || null;
    }
    items.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
    return items;
  }

  async identify(instanceId, folder, items) {
    const dir = path.join(this.instances.dir(instanceId), folder);
    const hashes = {};
    for (const it of items) {
      try {
        hashes[it.key] = await hashFile(path.join(dir, it.file));
      } catch {
        /* unreadable */
      }
    }
    const versions = await modrinth.versionsFromHashes(Object.values(hashes));
    const projectIds = [...new Set(Object.values(versions).map((v) => v.project_id))];
    const projects = await modrinth.getProjects(projectIds);
    const byId = Object.fromEntries(projects.map((p) => [p.id, p]));
    await this.withIndex(instanceId, (idx) => {
      for (const it of items) {
        const sha1 = hashes[it.key];
        if (!sha1) continue;
        const v = versions[sha1];
        const p = v && byId[v.project_id];
        idx.files[it.key] = {
          ...(idx.files[it.key] || {}),
          sha1,
          checked: true,
          ...(v
            ? {
                projectId: v.project_id,
                versionId: v.id,
                versionNumber: v.version_number,
                title: p ? p.title : undefined,
                iconUrl: p ? p.icon_url : undefined,
                slug: p ? p.slug : undefined,
                description: p ? p.description : undefined,
              }
            : {}),
        };
      }
    });
  }

  async setEnabled(instanceId, type, file, enabled) {
    const folder = this.folderFor(type);
    const dir = path.join(this.instances.dir(instanceId), folder);
    const src = safeJoin(dir, file);
    const base = file.endsWith('.disabled') ? file.slice(0, -'.disabled'.length) : file;
    const dest = safeJoin(dir, enabled ? base : `${base}.disabled`);
    if (src === dest) return;
    await fsp.rename(src, dest);
  }

  async remove(instanceId, type, file) {
    const folder = this.folderFor(type);
    const dir = path.join(this.instances.dir(instanceId), folder);
    const target = safeJoin(dir, file);
    await fsp.rm(target, { recursive: true, force: true });
    const base = file.endsWith('.disabled') ? file.slice(0, -'.disabled'.length) : file;
    await this.withIndex(instanceId, (idx) => {
      delete idx.files[`${folder}/${base}`];
    });
  }

  /** Copy local files (drag & drop / file picker) into an instance. */
  async importFiles(instanceId, type, files) {
    const folder = this.folderFor(type);
    const dir = path.join(this.instances.dir(instanceId), folder);
    await ensureDir(dir);
    const added = [];
    for (const f of files) {
      const name = path.basename(f);
      const ext = path.extname(name).toLowerCase();
      if (!(CONTENT_EXT[folder] || []).includes(ext)) continue;
      await fsp.copyFile(f, path.join(dir, name));
      added.push(name);
    }
    return added;
  }

  installedProjects(idx) {
    const map = new Map();
    for (const [key, meta] of Object.entries(idx.files)) if (meta.projectId) map.set(meta.projectId, { key, ...meta });
    return map;
  }

  /** Project ids already installed in an instance (for "Installed" badges in the browser). */
  async installedProjectIds(instanceId) {
    const idx = await this.readIndex(instanceId);
    const out = {};
    for (const [key, meta] of Object.entries(idx.files)) {
      if (!meta.projectId) continue;
      const [folder, base] = key.split('/');
      const p = path.join(this.instances.dir(instanceId), folder, base);
      if ((await exists(p)) || (await exists(`${p}.disabled`))) out[meta.projectId] = meta.versionId;
    }
    return out;
  }

  /** Choose the version of a project that fits an instance. */
  async resolveVersion(instance, projectId, type, versionId) {
    if (versionId) return modrinth.getVersion(versionId);
    const loaders = modrinth.loadersForType(type, instance.loader);
    if (type === 'mod' && (!loaders || loaders.length === 0)) {
      throw new Error('Mods need a mod loader. Change this instance to Fabric, Quilt, Forge or NeoForge first.');
    }
    const versions = await modrinth.getProjectVersions(projectId, { loaders, gameVersions: [instance.mcVersion] });
    const best = modrinth.pickBestVersion(versions);
    if (!best) {
      const err = new Error(`No version is available for Minecraft ${instance.mcVersion}${loaders ? ` (${loaders.join('/')})` : ''}.`);
      err.code = 'NO_COMPATIBLE_VERSION';
      throw err;
    }
    return best;
  }

  /**
   * Install a Modrinth project (and, for mods, its required dependencies) into an instance.
   * Returns { installed: [{ title, version }], skipped: [title] }.
   */
  async install(instance, { projectId, versionId, type = 'mod', signal, onStatus = () => {} }) {
    const folder = this.folderFor(type);
    const dir = path.join(this.instances.dir(instance.id), folder);
    await ensureDir(dir);
    const installed = [];
    const skipped = [];
    const visited = new Set();

    const installOne = async (pid, vid, isDependency) => {
      if (pid && visited.has(pid)) return;
      let version;
      try {
        version = await this.resolveVersion(instance, pid, type, vid);
      } catch (err) {
        if (isDependency) {
          skipped.push(`${pid}: ${err.message}`);
          return;
        }
        throw err;
      }
      const project = await modrinth.getProject(version.project_id);
      visited.add(version.project_id);
      const idx = await this.readIndex(instance.id);
      const already = this.installedProjects(idx).get(version.project_id);
      const alreadyPresent =
        already && ((await exists(path.join(this.instances.dir(instance.id), already.key))) || (await exists(path.join(this.instances.dir(instance.id), `${already.key}.disabled`))));
      if (isDependency && alreadyPresent) return; // keep whatever dependency version the user has

      const file = modrinth.primaryFile(version);
      if (!file) throw new Error(`${project.title} has no downloadable file.`);
      const safeName = path.basename(file.filename).replace(/[<>:"|?*]/g, '_');
      const dest = safeJoin(dir, safeName);
      onStatus(`Downloading ${project.title}`);
      await downloadToFile(file.url, dest, { sha1: file.hashes && file.hashes.sha1, size: file.size, signal });

      // Replace an older file of the same project.
      if (alreadyPresent && already.key !== `${folder}/${safeName}`) {
        const oldPath = path.join(this.instances.dir(instance.id), already.key);
        await fsp.rm(oldPath, { force: true });
        await fsp.rm(`${oldPath}.disabled`, { force: true });
      }
      await this.withIndex(instance.id, (ix) => {
        if (already && already.key !== `${folder}/${safeName}`) delete ix.files[already.key];
        ix.files[`${folder}/${safeName}`] = {
          projectId: project.id,
          versionId: version.id,
          versionNumber: version.version_number,
          title: project.title,
          iconUrl: project.icon_url,
          slug: project.slug,
          description: project.description,
          sha1: file.hashes && file.hashes.sha1,
          checked: true,
          dependency: !!isDependency,
        };
      });
      installed.push({ title: project.title, version: version.version_number });

      if (type === 'mod') {
        for (const dep of version.dependencies || []) {
          if (dep.dependency_type !== 'required') continue;
          if (!dep.project_id && !dep.version_id) continue;
          let depProject = dep.project_id;
          if (!depProject && dep.version_id) {
            try {
              depProject = (await modrinth.getVersion(dep.version_id)).project_id;
            } catch {
              continue;
            }
          }
          if (visited.has(depProject)) continue;
          // Pin to the exact dependency version only if it supports this instance; otherwise pick the best one.
          let depVersion = null;
          if (dep.version_id) {
            try {
              const v = await modrinth.getVersion(dep.version_id);
              const loaders = modrinth.compatibleLoaders(instance.loader);
              if (v.game_versions.includes(instance.mcVersion) && v.loaders.some((l) => loaders.includes(l))) depVersion = v.id;
            } catch {
              depVersion = null;
            }
          }
          await installOne(depProject, depVersion, true);
        }
      }
    };

    await installOne(projectId, versionId, false);
    return { installed, skipped };
  }

  /** Check every identified file for a newer compatible version on Modrinth. */
  async checkUpdates(instance, type) {
    const folder = this.folderFor(type);
    const items = await this.list(instance.id, type);
    const idx = await this.readIndex(instance.id);
    const hashes = items.map((it) => idx.files[it.key] && idx.files[it.key].sha1).filter(Boolean);
    if (!hashes.length) return [];
    const loaders = modrinth.loadersForType(type, instance.loader);
    const latest = await modrinth.latestVersionsFromHashes(hashes, { loaders, gameVersions: [instance.mcVersion] });
    const updates = [];
    for (const it of items) {
      const meta = idx.files[it.key];
      if (!meta || !meta.sha1) continue;
      const v = latest[meta.sha1];
      if (v && v.id !== meta.versionId && v.project_id === meta.projectId) {
        updates.push({ file: it.file, key: it.key, title: it.title, projectId: meta.projectId, from: meta.versionNumber, to: v.version_number, versionId: v.id, folder });
      }
    }
    return updates;
  }
}

module.exports = { ContentManager, CONTENT_EXT };
