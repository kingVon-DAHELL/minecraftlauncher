'use strict';

const { getJson, postJson } = require('./http');

const API = 'https://api.modrinth.com/v2';

const cache = new Map();
async function cachedGet(url, ttl = 5 * 60 * 1000) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const value = await getJson(url, { timeout: 20000 });
  cache.set(url, { at: Date.now(), value });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return value;
}

const q = (v) => encodeURIComponent(JSON.stringify(v));

/** Modrinth project types the launcher can install, and where their files go inside an instance. */
const CONTENT_TYPES = {
  mod: { folder: 'mods', label: 'Mods' },
  modpack: { folder: null, label: 'Modpacks' },
  resourcepack: { folder: 'resourcepacks', label: 'Resource Packs' },
  shader: { folder: 'shaderpacks', label: 'Shaders' },
  datapack: { folder: 'datapacks', label: 'Data Packs' },
};

/** Loaders whose mods an instance can run (Quilt runs Fabric mods). */
function compatibleLoaders(loader) {
  switch (loader) {
    case 'quilt':
      return ['quilt', 'fabric'];
    case 'fabric':
      return ['fabric'];
    case 'forge':
      return ['forge'];
    case 'neoforge':
      return ['neoforge'];
    default:
      return [];
  }
}

/**
 * Search Modrinth.
 * params: { query, type, gameVersion, loader, categories[], index, offset, limit }
 */
async function search({ query = '', type = 'mod', gameVersion, loader, categories = [], index = 'relevance', offset = 0, limit = 20 } = {}) {
  const facets = [[`project_type:${type}`]];
  if (gameVersion) facets.push([`versions:${gameVersion}`]);
  if (type === 'mod' && loader && loader !== 'vanilla') facets.push(compatibleLoaders(loader).map((l) => `categories:${l}`));
  if (type === 'modpack' && loader && loader !== 'vanilla') facets.push([`categories:${loader}`]);
  for (const c of categories) facets.push([`categories:${c}`]);
  const params = new URLSearchParams({ query, index, offset: String(offset), limit: String(limit) });
  const url = `${API}/search?${params.toString()}&facets=${q(facets)}`;
  return cachedGet(url, 60 * 1000);
}

async function getProject(idOrSlug) {
  return cachedGet(`${API}/project/${encodeURIComponent(idOrSlug)}`);
}

async function getProjects(ids) {
  if (!ids.length) return [];
  const out = [];
  for (let i = 0; i < ids.length; i += 100) {
    out.push(...(await cachedGet(`${API}/projects?ids=${q(ids.slice(i, i + 100))}`)));
  }
  return out;
}

async function getProjectVersions(idOrSlug, { loaders, gameVersions } = {}) {
  const params = [];
  if (loaders && loaders.length) params.push(`loaders=${q(loaders)}`);
  if (gameVersions && gameVersions.length) params.push(`game_versions=${q(gameVersions)}`);
  return cachedGet(`${API}/project/${encodeURIComponent(idOrSlug)}/version${params.length ? `?${params.join('&')}` : ''}`, 2 * 60 * 1000);
}

async function getVersion(id) {
  return cachedGet(`${API}/version/${encodeURIComponent(id)}`);
}

async function getVersions(ids) {
  if (!ids.length) return [];
  const out = [];
  for (let i = 0; i < ids.length; i += 100) out.push(...(await cachedGet(`${API}/versions?ids=${q(ids.slice(i, i + 100))}`)));
  return out;
}

async function getCategories() {
  return cachedGet(`${API}/tag/category`, 60 * 60 * 1000);
}

/** Look up installed files by sha1. Returns { [sha1]: version }. */
async function versionsFromHashes(hashes) {
  if (!hashes.length) return {};
  return (await postJson(`${API}/version_files`, { hashes, algorithm: 'sha1' }, { timeout: 30000 })) || {};
}

/** Latest compatible version for each installed file hash. Returns { [sha1]: version }. */
async function latestVersionsFromHashes(hashes, { loaders, gameVersions }) {
  if (!hashes.length) return {};
  const body = { hashes, algorithm: 'sha1' };
  if (loaders && loaders.length) body.loaders = loaders;
  if (gameVersions && gameVersions.length) body.game_versions = gameVersions;
  return (await postJson(`${API}/version_files/update`, body, { timeout: 30000 })) || {};
}

function primaryFile(version) {
  if (!version || !Array.isArray(version.files) || version.files.length === 0) return null;
  return version.files.find((f) => f.primary) || version.files[0];
}

function versionRank(v) {
  return v.version_type === 'release' ? 0 : v.version_type === 'beta' ? 1 : 2;
}

/**
 * Choose the best version of a project for an instance: prefer releases, then newest.
 */
function pickBestVersion(versions) {
  if (!versions || versions.length === 0) return null;
  const sorted = [...versions].sort((a, b) => {
    const r = versionRank(a) - versionRank(b);
    if (r !== 0) return r;
    return new Date(b.date_published) - new Date(a.date_published);
  });
  return sorted[0];
}

function loadersForType(type, instanceLoader) {
  if (type === 'mod') return compatibleLoaders(instanceLoader);
  if (type === 'datapack') return ['datapack'];
  return undefined; // resource packs and shaders aren't tied to a mod loader
}

module.exports = {
  API,
  CONTENT_TYPES,
  compatibleLoaders,
  search,
  getProject,
  getProjects,
  getProjectVersions,
  getVersion,
  getVersions,
  getCategories,
  versionsFromHashes,
  latestVersionsFromHashes,
  primaryFile,
  pickBestVersion,
  loadersForType,
};
