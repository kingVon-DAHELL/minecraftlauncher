'use strict';
// End-to-end check of the engine outside Electron: installs instances and launches them briefly.
// Usage: node scripts/e2e-install.js <dataDir> <spec...>   spec = mcVersion[:loader[:loaderVersion]]
const path = require('path');
const { Engine } = require('../src/main/core/engine');
const { AccountStore } = require('../src/main/core/auth/accounts');

const dataDir = path.resolve(process.argv[2]);
const specs = process.argv.slice(3);
const settings = { dataDir, concurrentDownloads: 24, memoryMax: 2048, memoryMin: 512, developerMode: true, jvmArgs: '' };
const accounts = new AccountStore(path.join(dataDir, 'accounts.json'), null, () => settings);
const engine = new Engine({ getSettings: () => settings, accounts, appVersion: 'test' });
let lastMsg = '';
engine.tasks.on('update', (tasks) => {
  for (const t of tasks) {
    const m = `[task] ${t.title}: ${t.status} ${t.message} ${t.detail || ''}`;
    if (m !== lastMsg && (t.status !== 'running' || !t.detail)) { console.log(m); lastMsg = m; }
  }
});
engine.on('launcher-log', (l) => process.env.VERBOSE && console.log('[log]', l.text));

(async () => {
  const wanted = /Sound engine started|Created: \d+x\d+x\d+ .*atlas|Backend library: LWJGL|Stopping!|LWJGL Version|Setting user/;
  for (const spec of specs) {
    const [mc, loader = 'vanilla', loaderVersion] = spec.split(':');
    const t0 = Date.now();
    const inst = await engine.createInstance({ name: `t ${spec}`, mcVersion: mc, loader, loaderVersion }, { install: false });
    try {
      await engine.installInstance(inst.id);
      console.log(`INSTALLED ${spec} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    } catch (e) {
      console.log(`INSTALL FAILED ${spec}: ${e.stack}`);
      continue;
    }
    if (process.env.NOLAUNCH) continue;
    const seen = [];
    const onLog = ({ instanceId, lines }) => {
      if (instanceId !== inst.id) return;
      for (const l of lines) {
        if (process.env.SHOWLOG) console.log('  |', l.text);
        if (wanted.test(l.text)) seen.push(l.text);
      }
    };
    engine.on('game-log', onLog);
    const exit = new Promise((r) => engine.once('game-exit', r));
    try {
      await engine.launch(inst.id, { offlineName: 'DevTester' });
    } catch (e) {
      console.log(`LAUNCH FAILED ${spec}: ${e.stack}`);
      engine.off('game-log', onLog);
      continue;
    }
    const timeout = Number(process.env.RUN_SECONDS || 90) * 1000;
    const res = await Promise.race([exit, new Promise((r) => setTimeout(() => r('timeout'), timeout))]);
    if (res === 'timeout') engine.kill(inst.id), await exit;
    engine.off('game-log', onLog);
    const s = engine.sessionLog(inst.id);
    console.log(`RESULT ${spec}: ${res === 'timeout' ? 'still running after timeout (good)' : `exited code=${res.code}`}`);
    for (const l of seen.slice(0, 8)) console.log('   >', l);
    if (res !== 'timeout') for (const l of s.lines.slice(-25)) console.log('   !', l.text);
  }
  process.exit(0);
})();
