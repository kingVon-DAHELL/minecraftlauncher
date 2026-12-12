'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { sleep, ensureDir, abortError } = require('./util');
const pkg = require('../../../package.json');

const USER_AGENT = `LodestoneLauncher/${pkg.version}`;

class HttpError extends Error {
  constructor(status, url, body) {
    super(`HTTP ${status} for ${url}`);
    this.status = status;
    this.url = url;
    this.body = body;
  }
}

function isRetryable(err) {
  if (err && err.cancelled) return false;
  if (err instanceof HttpError) return err.status === 429 || err.status >= 500 || err.status === 408;
  return true; // network errors, resets, timeouts
}

function combineSignals(signal, timeoutMs) {
  const signals = [];
  if (signal) signals.push(signal);
  if (timeoutMs) signals.push(AbortSignal.timeout(timeoutMs));
  if (signals.length === 0) return undefined;
  if (signals.length === 1) return signals[0];
  return AbortSignal.any(signals);
}

/**
 * fetch() with a launcher User-Agent, timeouts and retry with exponential backoff.
 * Throws HttpError for non-2xx responses.
 */
async function request(url, { method = 'GET', headers = {}, body, signal, timeout = 30000, retries = 3, json } = {}) {
  let attempt = 0;
  let lastErr;
  const finalHeaders = { 'User-Agent': USER_AGENT, ...headers };
  let finalBody = body;
  if (json !== undefined) {
    finalHeaders['Content-Type'] = 'application/json';
    finalBody = JSON.stringify(json);
  }
  while (attempt <= retries) {
    if (signal && signal.aborted) throw abortError();
    try {
      const res = await fetch(url, {
        method,
        headers: finalHeaders,
        body: finalBody,
        signal: combineSignals(signal, timeout),
        redirect: 'follow',
      });
      if (!res.ok) {
        let text = '';
        try {
          text = await res.text();
        } catch {
          /* ignore */
        }
        throw new HttpError(res.status, url, text);
      }
      return res;
    } catch (err) {
      if (signal && signal.aborted) throw abortError();
      lastErr = err;
      if (!isRetryable(err) || attempt === retries) break;
      const retryAfter = err instanceof HttpError && err.status === 429 ? 5000 : 0;
      await sleep(Math.max(retryAfter, 500 * 2 ** attempt) + Math.random() * 250);
      attempt++;
    }
  }
  if (lastErr && lastErr.name === 'TimeoutError') {
    const e = new Error(`Timed out contacting ${new URL(url).host}`);
    e.cause = lastErr;
    throw e;
  }
  if (lastErr && !(lastErr instanceof HttpError) && lastErr.cause && lastErr.cause.code) {
    const e = new Error(`Network error contacting ${new URL(url).host} (${lastErr.cause.code})`);
    e.cause = lastErr;
    throw e;
  }
  throw lastErr;
}

async function getJson(url, opts = {}) {
  const res = await request(url, { ...opts, headers: { Accept: 'application/json', ...(opts.headers || {}) } });
  return res.json();
}

async function getText(url, opts = {}) {
  const res = await request(url, opts);
  return res.text();
}

async function postJson(url, data, opts = {}) {
  const res = await request(url, { ...opts, method: 'POST', json: data, headers: { Accept: 'application/json', ...(opts.headers || {}) } });
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function postForm(url, form, opts = {}) {
  const res = await request(url, {
    ...opts,
    method: 'POST',
    body: new URLSearchParams(form).toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', ...(opts.headers || {}) },
  });
  return res.json();
}

/**
 * Stream a URL to disk. Writes to "<dest>.part" while hashing, verifies sha1/size, then renames into place.
 * onBytes(delta) is called as data arrives so callers can show progress.
 */
async function downloadToFile(url, dest, { sha1, size, signal, onBytes, timeout = 120000, retries = 3 } = {}) {
  await ensureDir(path.dirname(dest));
  let attempt = 0;
  let lastErr;
  while (attempt <= retries) {
    if (signal && signal.aborted) throw abortError();
    const tmp = `${dest}.${crypto.randomBytes(3).toString('hex')}.part`;
    let received = 0;
    // Idle timeout: abort if no data for `timeout` ms (large files are fine as long as data flows).
    const idle = new AbortController();
    let idleTimer = setTimeout(() => idle.abort(), timeout);
    try {
      const res = await request(url, { signal: signal ? AbortSignal.any([signal, idle.signal]) : idle.signal, timeout: 0, retries: 0 });
      const hash = crypto.createHash('sha1');
      const counter = new Transform({
        transform(chunk, _enc, cb) {
          clearTimeout(idleTimer);
          idleTimer = setTimeout(() => idle.abort(), timeout);
          received += chunk.length;
          hash.update(chunk);
          if (onBytes) onBytes(chunk.length);
          cb(null, chunk);
        },
      });
      try {
        await pipeline(Readable.fromWeb(res.body), counter, fs.createWriteStream(tmp));
      } finally {
        clearTimeout(idleTimer);
      }
      if (size != null && size > 0 && received !== size) {
        throw new Error(`Size mismatch for ${path.basename(dest)} (expected ${size}, got ${received})`);
      }
      const digest = hash.digest('hex');
      if (sha1 && digest.toLowerCase() !== String(sha1).toLowerCase()) {
        throw new Error(`Checksum mismatch for ${path.basename(dest)}`);
      }
      try {
        await fsp.rename(tmp, dest);
      } catch {
        await fsp.copyFile(tmp, dest);
        await fsp.rm(tmp, { force: true });
      }
      return { size: received, sha1: digest };
    } catch (err) {
      clearTimeout(idleTimer);
      await fsp.rm(tmp, { force: true }).catch(() => {});
      if (onBytes && received) onBytes(-received); // roll back progress for the failed attempt
      if (signal && signal.aborted) throw abortError();
      lastErr = idle.signal.aborted ? new Error(`Download stalled: ${path.basename(dest)}`) : err;
      if (idle.signal.aborted) {
        if (attempt === retries) break;
        attempt++;
        continue;
      }
      if (err instanceof HttpError && err.status === 404) break;
      if (!isRetryable(err) && !/mismatch/.test(err.message)) break;
      if (attempt === retries) break;
      await sleep(500 * 2 ** attempt + Math.random() * 250);
      attempt++;
    }
  }
  throw lastErr;
}

module.exports = { USER_AGENT, HttpError, request, getJson, getText, postJson, postForm, downloadToFile };
