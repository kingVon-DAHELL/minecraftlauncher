'use strict';

const os = require('os');

/** Mojang's OS name for the current platform. */
function osName(platform = process.platform) {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'osx';
  return 'linux';
}

/** Value comparable with the "arch" field used in version JSON rules ("x86" means a 32-bit JVM). */
function osArch(arch = process.arch) {
  switch (arch) {
    case 'ia32':
      return 'x86';
    case 'x64':
      return 'x86_64';
    case 'arm64':
      return 'arm64';
    case 'arm':
      return 'arm32';
    default:
      return arch;
  }
}

function osVersion() {
  return os.release();
}

function compareNumericVersion(a, b) {
  const pa = String(a).split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

function defaultEnv() {
  return { name: osName(), arch: osArch(), version: osVersion() };
}

function osMatches(ruleOs, env) {
  if (!ruleOs) return true;
  if (ruleOs.name && ruleOs.name !== env.name) return false;
  if (ruleOs.arch) {
    const want = ruleOs.arch;
    const have = env.arch;
    const same =
      want === have ||
      (want === 'x86' && have === 'x86') ||
      ((want === 'x86_64' || want === 'amd64') && have === 'x86_64') ||
      ((want === 'arm64' || want === 'aarch64') && have === 'arm64');
    if (!same) return false;
  }
  if (ruleOs.version) {
    try {
      if (!new RegExp(ruleOs.version).test(env.version)) return false;
    } catch {
      return false;
    }
  }
  if (ruleOs.versionRange) {
    const { min, max } = ruleOs.versionRange;
    if (min && compareNumericVersion(env.version, min) < 0) return false;
    if (max && compareNumericVersion(env.version, max) >= 0) return false;
  }
  return true;
}

function featuresMatch(ruleFeatures, features) {
  if (!ruleFeatures) return true;
  for (const [key, value] of Object.entries(ruleFeatures)) {
    if (Boolean(features[key]) !== Boolean(value)) return false;
  }
  return true;
}

/**
 * Evaluate a Mojang "rules" array. No rules = allowed. Otherwise start disallowed and let the
 * last matching rule decide.
 */
function rulesAllow(rules, features = {}, env = defaultEnv()) {
  if (!Array.isArray(rules) || rules.length === 0) return true;
  let allowed = false;
  for (const rule of rules) {
    if (osMatches(rule.os, env) && featuresMatch(rule.features, features)) {
      allowed = rule.action === 'allow';
    }
  }
  return allowed;
}

module.exports = { osName, osArch, osVersion, rulesAllow, defaultEnv, compareNumericVersion };
