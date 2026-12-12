'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true });
  return dir;
}

async function readJson(file, fallback = undefined) {
  try {
    const raw = await fsp.readFile(file, 'utf8');
    return JSON.parse(raw.replace(/^﻿/, ''));
  } catch (err) {
    if (fallback !== undefined) return fallback;
    throw err;
  }
}

/** Write a file atomically (write to temp file, then rename) so a crash never leaves half-written JSON. */
async function writeFileAtomic(file, data) {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, data);
  try {
    await fsp.rename(tmp, file);
  } catch (err) {
    // On Windows rename can fail if the target is briefly locked (antivirus); fall back to copy.
    await fsp.copyFile(tmp, file);
    await fsp.rm(tmp, { force: true });
  }
}

async function writeJson(file, value) {
  await writeFileAtomic(file, JSON.stringify(value, null, 2));
}

function hashFile(file, algorithm = 'sha1') {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash(algorithm);
    const stream = fs.createReadStream(file);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function hashBuffer(buf, algorithm = 'sha1') {
  return crypto.createHash(algorithm).update(buf).digest('hex');
}

async function fileSize(file) {
  try {
    const st = await fsp.stat(file);
    return st.isFile() ? st.size : -1;
  } catch {
    return -1;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Resolve `relative` inside `root` and make sure the result cannot escape root
 * (protects against "zip slip" / path traversal in modpacks and archives).
 */
function safeJoin(root, relative) {
  if (typeof relative !== 'string' || relative.length === 0) throw new Error('Invalid path');
  const normalized = relative.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized) || normalized.split('/').includes('..')) {
    throw new Error(`Unsafe path rejected: ${relative}`);
  }
  const resolvedRoot = path.resolve(root);
  const target = path.resolve(resolvedRoot, normalized);
  const rel = path.relative(resolvedRoot, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`Unsafe path rejected: ${relative}`);
  return target;
}

/** Split a command-line style string into arguments, honouring single and double quotes. */
function splitArgs(str) {
  if (!str || typeof str !== 'string') return [];
  const out = [];
  let cur = '';
  let quote = null;
  let has = false;
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && (str[i + 1] === '"' || str[i + 1] === '\\')) cur += str[++i];
      else cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else if (/\s/.test(c)) {
      if (has || cur.length) out.push(cur);
      cur = '';
      has = false;
    } else {
      cur += c;
      has = true;
    }
  }
  if (has || cur.length) out.push(cur);
  return out;
}

function randomId(len = 8) {
  return crypto.randomBytes(Math.ceil(len / 2)).toString('hex').slice(0, len);
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** A folder-safe id from a display name (safe on Windows too: no trailing dots, no reserved names). */
function slugify(name) {
  const trim = (s) => s.replace(/^[-._]+|[-._]+$/g, '');
  let slug = trim(
    String(name || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/\.{2,}/g, '.')
      .toLowerCase()
  );
  slug = trim(slug.slice(0, 40));
  if (!slug) return 'instance';
  if (WINDOWS_RESERVED.test(slug)) slug = `${slug}-1`;
  return slug;
}

function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '?';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/** Run async `worker` over `items` with at most `limit` running at once. */
async function mapLimit(items, limit, worker, signal) {
  const results = new Array(items.length);
  let next = 0;
  let firstError = null;
  const runners = new Array(Math.max(1, Math.min(limit, items.length))).fill(0).map(async () => {
    while (next < items.length && !firstError) {
      if (signal && signal.aborted) throw abortError();
      const i = next++;
      try {
        results[i] = await worker(items[i], i);
      } catch (err) {
        firstError = firstError || err;
        throw err;
      }
    }
  });
  const settled = await Promise.allSettled(runners);
  if (firstError) throw firstError;
  const rejected = settled.find((s) => s.status === 'rejected');
  if (rejected) throw rejected.reason;
  return results;
}

function abortError(message = 'Cancelled') {
  const err = new Error(message);
  err.name = 'AbortError';
  err.cancelled = true;
  return err;
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) throw abortError();
}

/** Compare dotted version strings numerically ("0.16.10" > "0.16.9"). Non-numeric parts compare as strings. */
function compareVersions(a, b) {
  const pa = String(a).split(/[.+-]/);
  const pb = String(b).split(/[.+-]/);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i];
    const y = pb[i];
    // "1.0" > "1.0-beta.1" (a pre-release tag sorts below the plain release), but "1.0.1" > "1.0".
    if (x === undefined) return /^\d+$/.test(y) ? -1 : 1;
    if (y === undefined) return /^\d+$/.test(x) ? 1 : -1;
    const nx = /^\d+$/.test(x) ? Number(x) : NaN;
    const ny = /^\d+$/.test(y) ? Number(y) : NaN;
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) {
      if (nx !== ny) return nx - ny;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

async function copyDir(src, dest) {
  await fsp.cp(src, dest, { recursive: true, force: true });
}

async function dirSize(dir) {
  let total = 0;
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirSize(p);
    else if (e.isFile()) total += (await fsp.stat(p)).size;
  }
  return total;
}

module.exports = {
  exists,
  ensureDir,
  readJson,
  writeJson,
  writeFileAtomic,
  hashFile,
  hashBuffer,
  fileSize,
  sleep,
  safeJoin,
  splitArgs,
  randomId,
  slugify,
  formatBytes,
  mapLimit,
  abortError,
  throwIfAborted,
  compareVersions,
  copyDir,
  dirSize,
};
