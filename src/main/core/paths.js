'use strict';

const path = require('path');
const os = require('os');

/** Default location for game files (versions, libraries, assets, java runtimes, instances). */
function defaultDataDir() {
  const home = os.homedir();
  switch (process.platform) {
    case 'win32':
      return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), '.lodestone');
    case 'darwin':
      return path.join(home, 'Library', 'Application Support', 'lodestone');
    default:
      return path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'lodestone');
  }
}

/** Builds every path the launcher uses from a single data directory. */
function makePaths(dataDir) {
  const root = path.resolve(dataDir);
  return {
    root,
    versions: path.join(root, 'versions'),
    libraries: path.join(root, 'libraries'),
    assets: path.join(root, 'assets'),
    assetIndexes: path.join(root, 'assets', 'indexes'),
    assetObjects: path.join(root, 'assets', 'objects'),
    logConfigs: path.join(root, 'assets', 'log_configs'),
    runtime: path.join(root, 'runtime'),
    instances: path.join(root, 'instances'),
    cache: path.join(root, 'cache'),
    launcherProfiles: path.join(root, 'launcher_profiles.json'),
    versionDir: (id) => path.join(root, 'versions', id),
    versionJson: (id) => path.join(root, 'versions', id, `${id}.json`),
    versionJar: (id) => path.join(root, 'versions', id, `${id}.jar`),
    nativesDir: (id) => path.join(root, 'versions', id, 'natives'),
  };
}

module.exports = { defaultDataDir, makePaths };
