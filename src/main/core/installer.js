'use strict';

const fsp = require('fs/promises');
const path = require('path');
const AdmZip = require('adm-zip');
const { downloadAll } = require('./download');
const { downloadToFile } = require('./http');
const { mavenPath, joinUrl } = require('./maven');
const { osName, osArch } = require('./rules');
const { readJson, exists, ensureDir, fileSize, hashFile, safeJoin } = require('./util');

const MOJANG_LIBRARIES = 'https://libraries.minecraft.net/';
const MAVEN_CENTRAL = 'https://repo1.maven.org/maven2/';
const FORGE_MAVEN = 'https://maven.minecraftforge.net/';
const RESOURCES_URL = 'https://resources.download.minecraft.net/';

/** Old installers reference dead hosts or plain http; point them at the live HTTPS mirrors. */
function normalizeRepoUrl(url) {
  if (!url) return url;
  return url
    .replace(/^http:\/\//i, 'https://')
    .replace('https://files.minecraftforge.net/maven/', FORGE_MAVEN)
    .replace('https://files.minecraftforge.net/maven', FORGE_MAVEN)
    .replace('https://s3.amazonaws.com/Minecraft.Download/libraries/', MOJANG_LIBRARIES);
}

function nativeClassifier(lib) {
  if (!lib.natives) return null;
  const c = lib.natives[osName()];
  if (!c) return null;
  return c.replace('${arch}', osArch() === 'x86' ? '32' : '64');
}

/**
 * Work out what to download for each library and where it lives.
 * Returns { downloads: [...], classpath: [...], natives: [{ path, exclude }] }.
 */
function planLibraries(resolved, paths) {
  const downloads = [];
  const classpath = [];
  const natives = [];

  for (const lib of resolved.libraries) {
    const name = lib.name;
    const dl = lib.downloads || {};

    // 1) Main artifact (goes on the classpath).
    let artifactPath = null;
    if (dl.artifact) {
      const rel = dl.artifact.path || mavenPath(name);
      artifactPath = path.join(paths.libraries, rel);
      if (dl.artifact.url) {
        downloads.push({
          name,
          urls: [normalizeRepoUrl(dl.artifact.url)],
          path: artifactPath,
          sha1: dl.artifact.sha1,
          size: dl.artifact.size,
        });
      } else {
        // Empty URL: the file is generated locally by a mod loader installer (Forge/NeoForge processors).
        downloads.push({ name, path: artifactPath, sha1: dl.artifact.sha1, size: dl.artifact.size, local: true });
      }
    } else if (!lib.natives) {
      // Maven-style library ("name" + optional repository "url"), used by Fabric/Quilt and legacy Forge.
      const rel = mavenPath(name);
      artifactPath = path.join(paths.libraries, rel);
      const bases = [];
      if (lib.url) bases.push(normalizeRepoUrl(lib.url));
      bases.push(MOJANG_LIBRARIES, MAVEN_CENTRAL, FORGE_MAVEN);
      const urls = [...new Set(bases)].map((b) => joinUrl(b, rel));
      let sha1 = lib.sha1;
      if (!sha1 && Array.isArray(lib.checksums) && lib.checksums.length === 1) sha1 = lib.checksums[0];
      downloads.push({ name, urls, path: artifactPath, sha1, size: lib.size });
    }

    // Classic natives (pre-1.19): a classifier jar extracted into the natives directory.
    const classifier = nativeClassifier(lib);
    if (classifier) {
      const nat = dl.classifiers && dl.classifiers[classifier];
      let nativePath;
      if (nat) {
        nativePath = path.join(paths.libraries, nat.path || mavenPath(`${name}:${classifier}`));
        downloads.push({ name: `${name}:${classifier}`, urls: [normalizeRepoUrl(nat.url)], path: nativePath, sha1: nat.sha1, size: nat.size });
      } else {
        const rel = mavenPath(`${name}:${classifier}`);
        nativePath = path.join(paths.libraries, rel);
        const base = lib.url ? normalizeRepoUrl(lib.url) : MOJANG_LIBRARIES;
        downloads.push({ name: `${name}:${classifier}`, urls: [joinUrl(base, rel), joinUrl(MOJANG_LIBRARIES, rel)], path: nativePath });
      }
      natives.push({ path: nativePath, exclude: (lib.extract && lib.extract.exclude) || [] });
    }

    if (artifactPath) classpath.push(artifactPath);
  }
  return { downloads, classpath, natives };
}

async function extractNatives(nativeJars, dir, log) {
  await ensureDir(dir);
  for (const { path: jarPath, exclude } of nativeJars) {
    let zip;
    try {
      zip = new AdmZip(jarPath);
    } catch (err) {
      throw new Error(`Corrupt natives archive ${path.basename(jarPath)}: ${err.message}`);
    }
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const name = entry.entryName;
      if (name.startsWith('META-INF/')) continue;
      if (exclude.some((ex) => name.startsWith(ex))) continue;
      let target;
      try {
        target = safeJoin(dir, name);
      } catch {
        continue;
      }
      const data = entry.getData();
      if ((await fileSize(target)) === data.length) continue;
      try {
        await ensureDir(path.dirname(target));
        await fsp.writeFile(target, data);
      } catch (err) {
        // The file is probably locked by a running game using the same version - it is already there.
        if (log) log(`Could not write native ${name}: ${err.message}`);
      }
    }
  }
}

/** Download the asset index and plan the asset object downloads. */
async function planAssets(resolved, paths, { signal } = {}) {
  const idx = resolved.assetIndex;
  if (!idx) return { index: null, downloads: [] };
  const indexFile = path.join(paths.assetIndexes, `${idx.id}.json`);
  let ok = false;
  if (await exists(indexFile)) {
    ok = !idx.sha1 || (await hashFile(indexFile)) === idx.sha1;
  }
  if (!ok) await downloadToFile(idx.url, indexFile, { sha1: idx.sha1, size: idx.size, signal });
  const index = await readJson(indexFile);
  const downloads = [];
  for (const [name, obj] of Object.entries(index.objects || {})) {
    const h = obj.hash;
    const rel = `${h.slice(0, 2)}/${h}`;
    downloads.push({ name, url: RESOURCES_URL + rel, path: path.join(paths.assetObjects, rel), sha1: h, size: obj.size });
  }
  return { index, indexId: idx.id, downloads };
}

/**
 * Copy assets into the legacy layouts very old versions expect:
 *  - "virtual": assets/virtual/<index>/<name> (1.6 - 1.7.2)
 *  - "map_to_resources": <gameDir>/resources/<name> (pre-1.6)
 */
async function prepareLegacyAssets(assetPlan, paths, gameDir) {
  const { index, indexId } = assetPlan;
  if (!index) return null;
  let targetRoot = null;
  if (index.map_to_resources) targetRoot = path.join(gameDir, 'resources');
  else if (index.virtual) targetRoot = path.join(paths.assets, 'virtual', indexId);
  if (!targetRoot) return null;
  for (const [name, obj] of Object.entries(index.objects || {})) {
    let target;
    try {
      target = safeJoin(targetRoot, name);
    } catch {
      continue;
    }
    if ((await fileSize(target)) === obj.size) continue;
    const src = path.join(paths.assetObjects, obj.hash.slice(0, 2), obj.hash);
    await ensureDir(path.dirname(target));
    await fsp.copyFile(src, target).catch(() => {});
  }
  return targetRoot;
}

/**
 * Install everything a resolved version needs: client jar, libraries, assets and logging config.
 * Mod-loader versions get a copy of the vanilla client jar named after themselves (what the
 * official launcher does, and what Forge/NeoForge's module ignore-lists expect).
 */
async function installVersion(resolved, paths, { signal, onProgress, onStatus, verify = false, concurrency = 16, log } = {}) {
  const status = onStatus || (() => {});

  // Client jar
  const client = resolved.downloads && resolved.downloads.client;
  const vanillaJar = paths.versionJar(resolved.jarId);
  const jarItems = [];
  if (client) jarItems.push({ name: `${resolved.jarId}.jar`, url: client.url, path: vanillaJar, sha1: client.sha1, size: client.size });

  status('Checking libraries');
  const libPlan = planLibraries(resolved, paths);
  const remoteLibs = libPlan.downloads.filter((d) => !d.local);
  const localLibs = libPlan.downloads.filter((d) => d.local);

  status('Checking assets');
  const assetPlan = await planAssets(resolved, paths, { signal });

  const logItems = [];
  let loggingFile = null;
  if (resolved.logging && resolved.logging.client && resolved.logging.client.file) {
    const f = resolved.logging.client.file;
    loggingFile = path.join(paths.logConfigs, f.id);
    logItems.push({ name: f.id, url: f.url, path: loggingFile, sha1: f.sha1, size: f.size });
  }

  status('Downloading game files');
  await downloadAll([...jarItems, ...remoteLibs, ...logItems, ...assetPlan.downloads], {
    signal,
    onProgress,
    verify,
    concurrency,
    log,
  });

  for (const lib of localLibs) {
    if (!(await exists(lib.path))) {
      const e = new Error(`Missing generated library ${lib.name}. Reinstall the mod loader for this instance.`);
      e.code = 'LOADER_INCOMPLETE';
      throw e;
    }
  }

  // Modded versions launch with a jar named after the modded version id.
  let launchJar = vanillaJar;
  if (resolved.id !== resolved.jarId) {
    launchJar = paths.versionJar(resolved.id);
    const want = await fileSize(vanillaJar);
    if (want > 0 && (await fileSize(launchJar)) !== want) {
      await ensureDir(path.dirname(launchJar));
      await fsp.copyFile(vanillaJar, launchJar);
    }
  }
  if (!(await exists(launchJar))) throw new Error(`Minecraft client jar is missing for ${resolved.id}`);

  status('Extracting natives');
  const nativesDir = paths.nativesDir(resolved.id);
  await extractNatives(libPlan.natives, nativesDir, log);

  return { classpath: libPlan.classpath, launchJar, nativesDir, assetPlan, loggingFile };
}

module.exports = {
  installVersion,
  planLibraries,
  planAssets,
  prepareLegacyAssets,
  extractNatives,
  normalizeRepoUrl,
  MOJANG_LIBRARIES,
  MAVEN_CENTRAL,
  FORGE_MAVEN,
};
