'use strict';

const fsp = require('fs/promises');
const path = require('path');
const AdmZip = require('adm-zip');
const { downloadAll } = require('./download');
const { safeJoin, ensureDir, writeJson } = require('./util');
const { META_DIR } = require('./instances');

/** Hosts the Modrinth pack format allows downloads from. */
const ALLOWED_HOSTS = ['cdn.modrinth.com', 'github.com', 'raw.githubusercontent.com', 'gitlab.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'];

function loaderFromDependencies(deps) {
  if (deps['fabric-loader']) return { loader: 'fabric', loaderVersion: deps['fabric-loader'] };
  if (deps['quilt-loader']) return { loader: 'quilt', loaderVersion: deps['quilt-loader'] };
  if (deps.neoforge) return { loader: 'neoforge', loaderVersion: deps.neoforge };
  if (deps.forge) {
    const mc = deps.minecraft;
    const v = deps.forge.startsWith(`${mc}-`) ? deps.forge : `${mc}-${deps.forge}`;
    return { loader: 'forge', loaderVersion: v };
  }
  return { loader: 'vanilla', loaderVersion: null };
}

/** Read and validate a .mrpack file. */
function readPack(file) {
  const zip = new AdmZip(file);
  const entry = zip.getEntry('modrinth.index.json');
  if (!entry) throw new Error('This file is not a Modrinth modpack (modrinth.index.json missing).');
  const index = JSON.parse(entry.getData().toString('utf8').replace(/^﻿/, ''));
  if (index.game !== 'minecraft') throw new Error('This modpack is not for Minecraft.');
  if (index.formatVersion !== 1) throw new Error(`Unsupported modpack format version ${index.formatVersion}.`);
  const deps = index.dependencies || {};
  if (!deps.minecraft) throw new Error('The modpack does not specify a Minecraft version.');
  return { zip, index, deps };
}

function packInfo(file) {
  const { index, deps } = readPack(file);
  return { name: index.name, versionId: index.versionId, summary: index.summary, mcVersion: deps.minecraft, ...loaderFromDependencies(deps) };
}

/**
 * Install the files of a modpack into an instance directory: downloads + overrides/client-overrides.
 */
async function installPackFiles(file, instanceDir, { signal, onProgress, onStatus = () => {}, concurrency = 12, includeOptional = true } = {}) {
  const { zip, index } = readPack(file);
  const downloads = [];
  for (const f of index.files || []) {
    const env = f.env || {};
    if (env.client === 'unsupported') continue;
    if (env.client === 'optional' && !includeOptional) continue;
    const target = safeJoin(instanceDir, f.path);
    const urls = (f.downloads || []).filter((u) => {
      try {
        const h = new URL(u);
        return h.protocol === 'https:' && ALLOWED_HOSTS.includes(h.hostname);
      } catch {
        return false;
      }
    });
    if (!urls.length) throw new Error(`Modpack file ${f.path} has no allowed download URL.`);
    downloads.push({ name: path.basename(f.path), urls, path: target, sha1: f.hashes && f.hashes.sha1, size: f.fileSize });
  }
  onStatus(`Downloading ${downloads.length} modpack files`);
  await downloadAll(downloads, { signal, onProgress, concurrency, verify: true });

  onStatus('Applying modpack overrides');
  for (const prefix of ['overrides/', 'client-overrides/']) {
    for (const entry of zip.getEntries()) {
      if (!entry.entryName.startsWith(prefix) || entry.isDirectory) continue;
      const rel = entry.entryName.slice(prefix.length);
      if (!rel) continue;
      const target = safeJoin(instanceDir, rel);
      await ensureDir(path.dirname(target));
      await fsp.writeFile(target, entry.getData());
    }
  }
  // Remember which files came from the pack.
  await writeJson(path.join(instanceDir, META_DIR, 'modpack-files.json'), {
    files: (index.files || []).map((f) => f.path),
    name: index.name,
    versionId: index.versionId,
  });
  return { name: index.name, files: downloads.length };
}

module.exports = { readPack, packInfo, installPackFiles, loaderFromDependencies };
