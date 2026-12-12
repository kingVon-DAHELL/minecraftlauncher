'use strict';

const crypto = require('crypto');
const { readJson, writeJson, randomId } = require('../util');
const ms = require('./microsoft');

/** UUID Minecraft servers assign to offline players: UUID v3 of "OfflinePlayer:<name>". */
function offlineUuid(name) {
  const hash = crypto.createHash('md5').update(`OfflinePlayer:${name}`, 'utf8').digest();
  hash[6] = (hash[6] & 0x0f) | 0x30;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  return hash.toString('hex');
}

function dashedUuid(u) {
  const s = String(u).replace(/-/g, '');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

const VALID_NAME = /^[A-Za-z0-9_]{3,16}$/;

function validateOfflineName(name) {
  const n = String(name || '').trim();
  if (!n) throw new Error('Enter a username');
  if (n.length > 16) throw new Error('Usernames can be at most 16 characters long');
  if (/\s/.test(n)) throw new Error('Usernames cannot contain spaces');
  return { name: n, standard: VALID_NAME.test(n) };
}

/**
 * Stores accounts. Secrets (tokens) are encrypted with the OS keychain via Electron safeStorage
 * when available; `crypt` is { available, encrypt(str) -> str, decrypt(str) -> str }.
 */
class AccountStore {
  constructor(file, crypt, getSettings) {
    this.file = file;
    this.crypt = crypt;
    this.getSettings = getSettings;
    this.data = null;
    this.refreshing = new Map();
  }

  async load() {
    if (this.data) return this.data;
    const raw = await readJson(this.file, { accounts: [], selected: null });
    this.data = { accounts: Array.isArray(raw.accounts) ? raw.accounts : [], selected: raw.selected || null };
    return this.data;
  }

  async save() {
    await writeJson(this.file, this.data);
  }

  seal(value) {
    if (!value) return null;
    if (this.crypt && this.crypt.available()) return { enc: this.crypt.encrypt(value) };
    return { plain: value };
  }

  unseal(box) {
    if (!box) return null;
    if (typeof box === 'string') return box;
    if (box.enc) {
      try {
        return this.crypt.decrypt(box.enc);
      } catch {
        return null;
      }
    }
    return box.plain || null;
  }

  /** Public view of an account (no secrets) for the UI. */
  view(acc) {
    return {
      id: acc.id,
      type: acc.type,
      username: acc.username,
      uuid: acc.uuid,
      skinUrl: acc.skinUrl || null,
      skinVariant: acc.skinVariant || null,
      needsReauth: !!acc.needsReauth,
      standardName: acc.type === 'offline' ? VALID_NAME.test(acc.username) : true,
    };
  }

  async list() {
    const d = await this.load();
    return { accounts: d.accounts.map((a) => this.view(a)), selected: d.selected };
  }

  async select(id) {
    const d = await this.load();
    if (!d.accounts.some((a) => a.id === id)) throw new Error('Account not found');
    d.selected = id;
    await this.save();
  }

  async remove(id) {
    const d = await this.load();
    d.accounts = d.accounts.filter((a) => a.id !== id);
    if (d.selected === id) d.selected = d.accounts[0] ? d.accounts[0].id : null;
    await this.save();
  }

  async addOffline(name) {
    const { name: n } = validateOfflineName(name);
    const d = await this.load();
    const existing = d.accounts.find((a) => a.type === 'offline' && a.username.toLowerCase() === n.toLowerCase());
    if (existing) {
      d.selected = existing.id;
      await this.save();
      return this.view(existing);
    }
    const acc = { id: `off-${randomId(8)}`, type: 'offline', username: n, uuid: offlineUuid(n), created: Date.now() };
    d.accounts.push(acc);
    d.selected = acc.id;
    await this.save();
    return this.view(acc);
  }

  /** Store the result of a completed Microsoft login (adds or updates the account). */
  async upsertMicrosoft(result) {
    const d = await this.load();
    let acc = d.accounts.find((a) => a.type === 'microsoft' && a.uuid === result.uuid);
    if (!acc) {
      acc = { id: `ms-${randomId(8)}`, type: 'microsoft', created: Date.now() };
      d.accounts.push(acc);
    }
    Object.assign(acc, {
      username: result.username,
      uuid: result.uuid,
      xuid: result.xuid,
      skinUrl: result.skinUrl,
      skinVariant: result.skinVariant,
      expiresAt: result.expiresAt,
      accessToken: this.seal(result.accessToken),
      refreshToken: this.seal(result.refreshToken),
      clientId: ms.clientConfig(this.getSettings().msClientId).clientId,
      needsReauth: false,
    });
    d.selected = acc.id;
    await this.save();
    return this.view(acc);
  }

  /** Refresh a Microsoft account's tokens (single flight per account). */
  async refresh(id, { force = false } = {}) {
    if (this.refreshing.has(id)) return this.refreshing.get(id);
    const p = (async () => {
      const d = await this.load();
      const acc = d.accounts.find((a) => a.id === id);
      if (!acc || acc.type !== 'microsoft') return acc;
      if (!force && acc.expiresAt && acc.expiresAt - Date.now() > 10 * 60 * 1000 && this.unseal(acc.accessToken)) return acc;
      const refreshToken = this.unseal(acc.refreshToken);
      if (!refreshToken) {
        acc.needsReauth = true;
        await this.save();
        const e = new Error('Please sign in to your Microsoft account again.');
        e.code = 'REAUTH';
        throw e;
      }
      const cfg = ms.clientConfig(acc.clientId === ms.DEFAULT_CLIENT_ID ? '' : acc.clientId);
      try {
        const tokens = await ms.refreshMicrosoft(cfg, refreshToken);
        const result = await ms.completeLogin(cfg, tokens);
        Object.assign(acc, {
          username: result.username,
          skinUrl: result.skinUrl,
          skinVariant: result.skinVariant,
          xuid: result.xuid,
          expiresAt: result.expiresAt,
          accessToken: this.seal(result.accessToken),
          refreshToken: this.seal(result.refreshToken || refreshToken),
          needsReauth: false,
        });
        await this.save();
        return acc;
      } catch (err) {
        if (err.code === 'REAUTH') {
          acc.needsReauth = true;
          await this.save();
        }
        throw err;
      }
    })();
    this.refreshing.set(id, p);
    try {
      return await p;
    } finally {
      this.refreshing.delete(id);
    }
  }

  /**
   * Credentials for launching the game.
   * - accountId: a stored account
   * - offlineName: (developer mode) play with any username without saving an account
   */
  async launchAuth({ accountId, offlineName } = {}) {
    if (offlineName) {
      const { name } = validateOfflineName(offlineName);
      return { name, uuid: offlineUuid(name), accessToken: '0', userType: 'legacy', xuid: '0', offline: true };
    }
    const d = await this.load();
    const id = accountId || d.selected;
    const acc = d.accounts.find((a) => a.id === id);
    if (!acc) {
      const e = new Error('Add an account before playing.');
      e.code = 'NO_ACCOUNT';
      throw e;
    }
    if (acc.type === 'offline') {
      return { name: acc.username, uuid: acc.uuid, accessToken: '0', userType: 'legacy', xuid: '0', offline: true };
    }
    const fresh = await this.refresh(acc.id);
    return {
      name: fresh.username,
      uuid: fresh.uuid,
      accessToken: this.unseal(fresh.accessToken),
      userType: 'msa',
      xuid: fresh.xuid || '0',
      offline: false,
    };
  }

  async get(id) {
    const d = await this.load();
    return d.accounts.find((a) => a.id === id) || null;
  }
}

module.exports = { AccountStore, offlineUuid, dashedUuid, validateOfflineName, VALID_NAME };
