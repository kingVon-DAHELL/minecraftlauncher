'use strict';

const { getJson } = require('../http');
const { writeJson, readJson, exists, compareVersions } = require('../util');

/**
 * Fabric and Quilt publish ready-made launcher profiles (version JSONs that inherit from vanilla),
 * so installing is just "download the profile and save it".
 */
function makeFabricLike({ key, name, metaBase, idPrefix }) {
  const cache = new Map();
  async function cached(url, ttl = 10 * 60 * 1000) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    const value = await getJson(url, { timeout: 20000 });
    cache.set(url, { at: Date.now(), value });
    return value;
  }

  return {
    key,
    name,

    /** Minecraft versions this loader supports. */
    async listGameVersions() {
      const list = await cached(`${metaBase}/versions/game`);
      return list.map((v) => ({ version: v.version, stable: !!v.stable }));
    },

    async listLoaderVersions(mcVersion) {
      const list = await cached(`${metaBase}/versions/loader/${encodeURIComponent(mcVersion)}`);
      const out = list.map((e) => {
        const v = e.loader.version;
        const stable = e.loader.stable !== undefined ? !!e.loader.stable : !/beta|alpha|pre|rc/i.test(v);
        return { version: v, stable };
      });
      out.sort((a, b) => compareVersions(b.version, a.version));
      if (out.length) {
        const rec = out.find((x) => x.stable) || out[0];
        rec.recommended = true;
      }
      return out;
    },

    expectedId(mcVersion, loaderVersion) {
      return `${idPrefix}-${loaderVersion}-${mcVersion}`;
    },

    async isInstalled(paths, mcVersion, loaderVersion) {
      const id = this.expectedId(mcVersion, loaderVersion);
      return (await exists(paths.versionJson(id))) ? id : null;
    },

    async install({ paths, log = () => {} }, mcVersion, loaderVersion) {
      log(`Installing ${name} ${loaderVersion} for Minecraft ${mcVersion}`);
      const profile = await getJson(
        `${metaBase}/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`,
        { timeout: 30000 }
      );
      if (!profile || !profile.id) throw new Error(`${name} did not return a profile for ${mcVersion} / ${loaderVersion}`);
      profile.inheritsFrom = profile.inheritsFrom || mcVersion;
      await writeJson(paths.versionJson(profile.id), profile);
      return profile.id;
    },

    async readProfile(paths, id) {
      return readJson(paths.versionJson(id), null);
    },
  };
}

const fabric = makeFabricLike({ key: 'fabric', name: 'Fabric', metaBase: 'https://meta.fabricmc.net/v2', idPrefix: 'fabric-loader' });
const quilt = makeFabricLike({ key: 'quilt', name: 'Quilt', metaBase: 'https://meta.quiltmc.org/v3', idPrefix: 'quilt-loader' });

module.exports = { fabric, quilt, makeFabricLike };
