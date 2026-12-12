'use strict';

const fs = require('fs');
const { defaultDataDir } = require('./core/paths');
const { writeJson } = require('./core/util');
const { defaultMemoryMax } = require('./core/engine');
const { totalMemoryMb } = require('./core/launch');

function defaults() {
  return {
    dataDir: defaultDataDir(),
    memoryMin: 512,
    memoryMax: defaultMemoryMax(),
    javaPath: '',
    jvmArgs: '',
    resolution: null,
    afterLaunch: 'keep', // keep | minimize | close
    showSnapshots: false,
    showOldVersions: false,
    developerMode: false,
    concurrentDownloads: 16,
    msClientId: '',
    selectedInstance: null,
    lastOfflineName: '',
    accent: 'emerald',
    reduceMotion: false,
    firstRun: true,
  };
}

const VALIDATORS = {
  dataDir: (v) => typeof v === 'string' && v.trim().length > 0,
  memoryMin: (v) => Number.isFinite(v) && v >= 256 && v <= totalMemoryMb(),
  memoryMax: (v) => Number.isFinite(v) && v >= 512 && v <= totalMemoryMb(),
  javaPath: (v) => typeof v === 'string',
  jvmArgs: (v) => typeof v === 'string' && v.length < 4000,
  resolution: (v) => v === null || (typeof v === 'object' && (v.fullscreen || (Number(v.width) >= 320 && Number(v.height) >= 240))),
  afterLaunch: (v) => ['keep', 'minimize', 'close'].includes(v),
  showSnapshots: (v) => typeof v === 'boolean',
  showOldVersions: (v) => typeof v === 'boolean',
  developerMode: (v) => typeof v === 'boolean',
  concurrentDownloads: (v) => Number.isInteger(v) && v >= 1 && v <= 64,
  msClientId: (v) => typeof v === 'string' && v.length < 100,
  selectedInstance: (v) => v === null || typeof v === 'string',
  lastOfflineName: (v) => typeof v === 'string' && v.length <= 16,
  accent: (v) => ['emerald', 'amber', 'sky', 'rose', 'violet'].includes(v),
  reduceMotion: (v) => typeof v === 'boolean',
  firstRun: (v) => typeof v === 'boolean',
};

class Settings {
  constructor(file) {
    this.file = file;
    this.values = defaults();
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const [k, v] of Object.entries(raw)) if (VALIDATORS[k] && VALIDATORS[k](v)) this.values[k] = v;
    } catch {
      /* first run or unreadable: defaults */
    }
    if (this.values.memoryMin > this.values.memoryMax) this.values.memoryMin = Math.min(512, this.values.memoryMax);
  }

  get() {
    return { ...this.values };
  }

  /** Apply a partial update. Invalid keys/values are rejected with an error. */
  async set(patch) {
    const next = { ...this.values };
    for (const [k, v] of Object.entries(patch || {})) {
      if (!VALIDATORS[k]) throw new Error(`Unknown setting: ${k}`);
      if (!VALIDATORS[k](v)) throw new Error(`Invalid value for ${k}`);
      next[k] = v;
    }
    if (next.memoryMin > next.memoryMax) next.memoryMin = next.memoryMax;
    this.values = next;
    await writeJson(this.file, this.values);
    return this.get();
  }
}

module.exports = { Settings, defaults };
