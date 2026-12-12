'use strict';

const fsp = require('fs/promises');
const { downloadToFile, HttpError } = require('./http');
const { fileSize, hashFile, mapLimit, throwIfAborted } = require('./util');

/**
 * Decide whether a file on disk already satisfies a download item.
 * - verify=false: trust existing files whose size matches (fast path used on every launch)
 * - verify=true:  recompute sha1 (used for installs and "Repair")
 */
async function isSatisfied(item, verify) {
  const size = await fileSize(item.path);
  if (size < 0) return false;
  if (item.size != null && item.size > 0 && size !== item.size) return false;
  if (item.sha1 && (verify || item.size == null)) {
    try {
      return (await hashFile(item.path)).toLowerCase() === String(item.sha1).toLowerCase();
    } catch {
      return false;
    }
  }
  return size > 0 || item.size === 0;
}

/**
 * Download many files in parallel with deduplication, verification and aggregated progress.
 * items: [{ url | urls[], path, sha1?, size?, executable? }]
 * onProgress({ doneFiles, totalFiles, doneBytes, totalBytes })
 */
async function downloadAll(items, { concurrency = 16, signal, onProgress, verify = false, log } = {}) {
  // Deduplicate by destination path.
  const byPath = new Map();
  for (const it of items) {
    if (!it || !it.path) continue;
    if (!byPath.has(it.path)) byPath.set(it.path, it);
  }
  const unique = [...byPath.values()];

  // Work out which files are missing first (cheap stat/hash checks, also parallel).
  const missing = [];
  await mapLimit(
    unique,
    32,
    async (it) => {
      throwIfAborted(signal);
      if (!(await isSatisfied(it, verify))) missing.push(it);
    },
    signal
  );

  const totalFiles = missing.length;
  const totalBytes = missing.reduce((s, it) => s + (it.size > 0 ? it.size : 0), 0);
  let doneFiles = 0;
  let doneBytes = 0;
  let lastEmit = 0;
  const emit = (force) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastEmit < 100) return;
    lastEmit = now;
    onProgress({ doneFiles, totalFiles, doneBytes, totalBytes: Math.max(totalBytes, doneBytes) });
  };
  emit(true);
  if (totalFiles === 0) return { downloaded: 0, bytes: 0 };

  await mapLimit(
    missing,
    concurrency,
    async (it) => {
      const urls = (it.urls && it.urls.length ? it.urls : [it.url]).filter(Boolean);
      if (urls.length === 0) throw new Error(`No download URL for ${it.path}`);
      let lastErr;
      for (const url of urls) {
        throwIfAborted(signal);
        try {
          await downloadToFile(url, it.path, {
            sha1: it.sha1,
            size: it.size,
            signal,
            onBytes: (n) => {
              doneBytes += n;
              emit(false);
            },
          });
          lastErr = null;
          break;
        } catch (err) {
          if (err.cancelled) throw err;
          lastErr = err;
          if (log) log(`Download failed from ${url}: ${err.message}`);
          // 404 on one mirror: try the next one.
          if (err instanceof HttpError && err.status !== 404 && urls.length === 1) break;
        }
      }
      if (lastErr) {
        const e = new Error(`Failed to download ${it.name || it.path.split(/[\\/]/).pop()}: ${lastErr.message}`);
        e.cause = lastErr;
        throw e;
      }
      if (it.executable && process.platform !== 'win32') await fsp.chmod(it.path, 0o755).catch(() => {});
      doneFiles++;
      emit(false);
    },
    signal
  );
  emit(true);
  return { downloaded: totalFiles, bytes: doneBytes };
}

module.exports = { downloadAll, isSatisfied };
