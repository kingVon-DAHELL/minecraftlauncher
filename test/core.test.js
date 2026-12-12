'use strict';

// Unit tests for the launcher core. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { rulesAllow } = require('../src/main/core/rules');
const { parseCoordinate, mavenPath, libraryKey } = require('../src/main/core/maven');
const { mergeChain, splitLegacyArgs } = require('../src/main/core/versions');
const { offlineUuid, dashedUuid, validateOfflineName } = require('../src/main/core/auth/accounts');
const { splitArgs, compareVersions, safeJoin, slugify } = require('../src/main/core/util');
const { neoForgeToMinecraft } = require('../src/main/core/loaders/forge');
const { buildCommand, LogParser, substitute, redactCommand } = require('../src/main/core/launch');
const { compatibleLoaders, pickBestVersion, loadersForType } = require('../src/main/core/modrinth');
const { normalizeRepoUrl } = require('../src/main/core/installer');

const WIN = { name: 'windows', arch: 'x86_64', version: '10.0' };
const LINUX = { name: 'linux', arch: 'x86_64', version: '6.0' };
const MAC = { name: 'osx', arch: 'arm64', version: '14.0' };

test('rules: last matching rule wins, OS and arch filters', () => {
  const onlyMac = [{ action: 'allow' }, { action: 'disallow', os: { name: 'osx' } }];
  assert.equal(rulesAllow(onlyMac, {}, WIN), true);
  assert.equal(rulesAllow(onlyMac, {}, MAC), false);
  assert.equal(rulesAllow([{ action: 'allow', os: { name: 'windows' } }], {}, LINUX), false);
  assert.equal(rulesAllow(undefined, {}, LINUX), true);
  assert.equal(rulesAllow([{ action: 'allow', os: { arch: 'x86' } }], {}, WIN), false);
});

test('rules: features and version ranges', () => {
  const demo = [{ action: 'allow', features: { is_demo_user: true } }];
  assert.equal(rulesAllow(demo, { is_demo_user: true }, WIN), true);
  assert.equal(rulesAllow(demo, {}, WIN), false);
  const range = [{ action: 'allow', os: { name: 'osx', versionRange: { min: '10.15', max: '14.0' } } }];
  assert.equal(rulesAllow(range, {}, { ...MAC, version: '13.2' }), true);
  assert.equal(rulesAllow(range, {}, { ...MAC, version: '14.0' }), false);
  assert.equal(rulesAllow(range, {}, { ...MAC, version: '10.14' }), false);
});

test('maven: coordinates to paths', () => {
  assert.deepEqual(parseCoordinate('org.lwjgl:lwjgl:3.3.3:natives-windows'), {
    group: 'org.lwjgl',
    artifact: 'lwjgl',
    version: '3.3.3',
    classifier: 'natives-windows',
    ext: 'jar',
  });
  assert.equal(mavenPath('net.fabricmc:fabric-loader:0.16.0'), 'net/fabricmc/fabric-loader/0.16.0/fabric-loader-0.16.0.jar');
  assert.equal(mavenPath('de.oceanlabs.mcp:mcp_config:1.20.1@zip'), 'de/oceanlabs/mcp/mcp_config/1.20.1/mcp_config-1.20.1.zip');
  assert.equal(libraryKey('org.ow2.asm:asm:9.6'), 'org.ow2.asm:asm');
  assert.equal(libraryKey('org.lwjgl:lwjgl:3.3.3:natives-linux'), 'org.lwjgl:lwjgl:natives-linux');
});

test('versions: merging a loader profile onto vanilla', () => {
  const vanilla = {
    id: '1.20.1',
    type: 'release',
    mainClass: 'net.minecraft.client.main.Main',
    assets: '5',
    assetIndex: { id: '5' },
    downloads: { client: { url: 'x', sha1: 'y' } },
    javaVersion: { component: 'java-runtime-gamma', majorVersion: 17 },
    arguments: { game: ['--username', '${auth_player_name}'], jvm: ['-cp', '${classpath}'] },
    libraries: [
      { name: 'org.ow2.asm:asm:9.3', downloads: { artifact: { path: 'a' } } },
      { name: 'com.mojang:blocklist:1.0.10', downloads: { artifact: { path: 'b' } } },
      { name: 'mac:only:1', rules: [{ action: 'allow', os: { name: 'osx' } }] },
    ],
  };
  const fabric = {
    id: 'fabric-loader-0.16.0-1.20.1',
    inheritsFrom: '1.20.1',
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    arguments: { game: [], jvm: ['-DFabricMcEmu= net.minecraft.client.main.Main '] },
    libraries: [{ name: 'org.ow2.asm:asm:9.7', url: 'https://maven.fabricmc.net/' }, { name: 'net.fabricmc:fabric-loader:0.16.0', url: 'https://maven.fabricmc.net/' }],
  };
  const m = mergeChain([vanilla, fabric], LINUX);
  assert.equal(m.id, 'fabric-loader-0.16.0-1.20.1');
  assert.equal(m.jarId, '1.20.1');
  assert.equal(m.mainClass, 'net.fabricmc.loader.impl.launch.knot.KnotClient');
  assert.equal(m.javaVersion.majorVersion, 17);
  const names = m.libraries.map((l) => l.name);
  assert.ok(names.includes('org.ow2.asm:asm:9.7'), 'child library wins');
  assert.ok(!names.includes('org.ow2.asm:asm:9.3'), 'parent duplicate removed');
  assert.ok(!names.includes('mac:only:1'), 'OS rules applied');
  assert.deepEqual(m.gameArgs, ['--username', '${auth_player_name}']);
  assert.equal(m.jvmArgs.length, 3);
});

test('versions: legacy arguments are split and child arguments replace parent', () => {
  assert.deepEqual(splitLegacyArgs('--username ${auth_player_name}  --version ${version_name}'), ['--username', '${auth_player_name}', '--version', '${version_name}']);
  const m = mergeChain(
    [
      { id: '1.12.2', minecraftArguments: '--username ${auth_player_name}', mainClass: 'net.minecraft.client.main.Main', downloads: { client: {} }, libraries: [] },
      { id: '1.12.2-forge', inheritsFrom: '1.12.2', minecraftArguments: '--username ${auth_player_name} --tweakClass x', mainClass: 'net.minecraft.launchwrapper.Launch', libraries: [] },
    ],
    WIN
  );
  assert.deepEqual(m.gameArgs, ['--username', '${auth_player_name}', '--tweakClass', 'x']);
  assert.equal(m.hasJvmArgs, false);
});

test('accounts: offline UUIDs match the vanilla server algorithm', () => {
  // Same as Java's UUID.nameUUIDFromBytes("OfflinePlayer:Notch")
  assert.equal(offlineUuid('Notch'), 'b50ad385829d3141a2167e7d7539ba7f');
  assert.equal(dashedUuid('b50ad385829d3141a2167e7d7539ba7f'), 'b50ad385-829d-3141-a216-7e7d7539ba7f');
  assert.notEqual(offlineUuid('notch'), offlineUuid('Notch'));
});

test('accounts: offline name validation', () => {
  assert.deepEqual(validateOfflineName('  Steve_1 '), { name: 'Steve_1', standard: true });
  assert.equal(validateOfflineName('Ab').standard, false);
  assert.equal(validateOfflineName('dev-tester').standard, false);
  assert.throws(() => validateOfflineName(''), /username/);
  assert.throws(() => validateOfflineName('has space'), /spaces/);
  assert.throws(() => validateOfflineName('x'.repeat(17)), /16/);
});

test('util: argument splitting honours quotes', () => {
  assert.deepEqual(splitArgs('-Xss2M  -Dfoo="a b" \'-Dbar=c d\''), ['-Xss2M', '-Dfoo=a b', '-Dbar=c d']);
  assert.deepEqual(splitArgs(''), []);
});

test('util: version comparison', () => {
  assert.ok(compareVersions('0.16.10', '0.16.9') > 0);
  assert.ok(compareVersions('1.20.1', '1.20') > 0);
  assert.ok(compareVersions('0.30.0', '0.30.0-beta.1') > 0, 'release sorts above pre-release');
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
});

test('util: safeJoin blocks path traversal', () => {
  const root = path.resolve('/tmp/root');
  assert.equal(safeJoin(root, 'mods/a.jar'), path.join(root, 'mods', 'a.jar'));
  assert.throws(() => safeJoin(root, '../evil'));
  assert.throws(() => safeJoin(root, '/etc/passwd'));
  assert.throws(() => safeJoin(root, 'C:\\Windows\\x'));
  assert.throws(() => safeJoin(root, 'mods\\..\\..\\x'));
});

test('util: slugify makes safe folder names', () => {
  assert.equal(slugify('My Cool Pack! 1.20'), 'my-cool-pack-1.20');
  assert.equal(slugify('Café Créme'), 'cafe-creme');
  assert.equal(slugify('..'), 'instance');
  assert.equal(slugify('pack...'), 'pack');
  assert.equal(slugify('a..b'), 'a.b');
  assert.equal(slugify('CON'), 'con-1');
  assert.equal(slugify('nul.txt'), 'nul.txt-1');
  assert.equal(slugify('★★★'), 'instance');
});

test('neoforge: version to Minecraft version', () => {
  assert.equal(neoForgeToMinecraft('21.1.172'), '1.21.1');
  assert.equal(neoForgeToMinecraft('21.0.167'), '1.21');
  assert.equal(neoForgeToMinecraft('20.4.237'), '1.20.4');
  assert.equal(neoForgeToMinecraft('26.1.0.5'), '26.1');
  assert.equal(neoForgeToMinecraft('26.1.2.11'), '26.1.2');
});

test('installer: old repository URLs are rewritten', () => {
  assert.equal(normalizeRepoUrl('http://files.minecraftforge.net/maven/'), 'https://maven.minecraftforge.net/');
  assert.match(normalizeRepoUrl('http://repo.maven.apache.org/maven2/'), /^https:/);
});

test('launch: building a command line', () => {
  const resolved = {
    id: '1.20.1',
    mainClass: 'net.minecraft.client.main.Main',
    type: 'release',
    assetIndex: { id: '5' },
    hasJvmArgs: true,
    jvmArgs: ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}'],
    gameArgs: [
      '--username',
      '${auth_player_name}',
      '--uuid',
      '${auth_uuid}',
      '--accessToken',
      '${auth_access_token}',
      { rules: [{ action: 'allow', features: { has_custom_resolution: true } }], value: ['--width', '${resolution_width}', '--height', '${resolution_height}'] },
    ],
    defaultUserJvm: ['-XX:+UseG1GC', '-XX:MaxRAMPercentage=50'],
    libraries: [],
  };
  const cmd = buildCommand(resolved, {
    env: LINUX,
    javaPath: '/java',
    classpath: ['/libs/a.jar'],
    launchJar: '/v/1.20.1.jar',
    gameDir: '/game',
    assetsRoot: '/assets',
    nativesDir: '/natives',
    librariesDir: '/libs',
    memory: { min: 512, max: 4096 },
    jvmArgs: '',
    resolution: { width: 1280, height: 720 },
    auth: { name: 'DevTester', uuid: offlineUuid('DevTester'), accessToken: '0', userType: 'legacy' },
  });
  const a = cmd.args;
  assert.equal(a[0], '-Xms512M');
  assert.equal(a[1], '-Xmx4096M');
  assert.ok(a.includes('-XX:+UseG1GC'));
  assert.ok(!a.some((x) => x.startsWith('-XX:MaxRAMPercentage')), 'RAM percentage dropped when Xmx is set');
  assert.ok(a.includes('-Djava.library.path=/natives'));
  assert.equal(a[a.indexOf('-cp') + 1], ['/libs/a.jar', '/v/1.20.1.jar'].join(path.delimiter));
  assert.ok(a.indexOf('net.minecraft.client.main.Main') > a.indexOf('-cp'));
  assert.equal(a[a.indexOf('--username') + 1], 'DevTester');
  assert.equal(a[a.indexOf('--width') + 1], '1280');

  // A user GC flag replaces Mojang's default GC and suppresses the default-user-jvm block.
  const withGc = buildCommand(resolved, { env: LINUX, javaPath: '/java', classpath: [], launchJar: '/j', memory: {}, jvmArgs: '-XX:+UseZGC', auth: { name: 'A', uuid: 'u', accessToken: '0' } });
  assert.ok(withGc.args.includes('-XX:+UseZGC'));
  assert.ok(!withGc.args.includes('-XX:+UseG1GC'));
});

test('launch: legacy versions get --server/--port for auto-join', () => {
  const resolved = { id: '1.8.9', mainClass: 'M', hasJvmArgs: false, jvmArgs: [], gameArgs: ['--username', '${auth_player_name}'], libraries: [] };
  const cmd = buildCommand(resolved, { env: WIN, javaPath: 'java', classpath: [], launchJar: 'x.jar', memory: {}, server: 'play.example.net:25570', auth: { name: 'A', uuid: 'u', accessToken: '0' } });
  const a = cmd.args;
  assert.equal(a[a.indexOf('--server') + 1], 'play.example.net');
  assert.equal(a[a.indexOf('--port') + 1], '25570');
});

test('launch: substitution and redaction', () => {
  assert.equal(substitute('${a}-${b}-${missing}', { a: 1, b: 'x' }), '1-x-${missing}');
  assert.deepEqual(redactCommand({ java: 'java', args: ['--accessToken', 'secret-token-123'] }, ['secret-token-123']), ['java', '--accessToken', '<redacted>']);
});

test('launch: log4j XML parsing works across arbitrary chunk boundaries', () => {
  const xml =
    'Plain startup line\n' +
    '<log4j:Event logger="x" timestamp="1700000000000" level="WARN" thread="Render thread">\n' +
    '  <log4j:Message><![CDATA[Hello <world> & friends]]></log4j:Message>\n' +
    '</log4j:Event>\n' +
    '<log4j:Event logger="x" timestamp="1700000000000" level="ERROR" thread="main">\n' +
    '  <log4j:Message><![CDATA[Boom]]></log4j:Message>\n' +
    '  <log4j:Throwable><![CDATA[java.lang.RuntimeException: bad\n\tat a.b(C.java:1)]]></log4j:Throwable>\n' +
    '</log4j:Event>\n' +
    'trailing\n';
  for (const size of [1, 7, 64, xml.length]) {
    const p = new LogParser();
    const lines = [];
    for (let i = 0; i < xml.length; i += size) lines.push(...p.push(xml.slice(i, i + size)));
    lines.push(...p.flush());
    const texts = lines.map((l) => l.text);
    assert.equal(texts[0], 'Plain startup line', `chunk ${size}`);
    assert.match(texts[1], /\[Render thread\/WARN\]: Hello <world> & friends$/);
    assert.equal(lines[1].level, 'WARN');
    assert.match(texts[2], /\[main\/ERROR\]: Boom$/);
    assert.equal(texts[3], 'java.lang.RuntimeException: bad');
    assert.equal(lines[4].level, 'ERROR');
    assert.equal(texts[texts.length - 1], 'trailing');
  }
});

test('modrinth: loader compatibility and version choice', () => {
  assert.deepEqual(compatibleLoaders('quilt'), ['quilt', 'fabric']);
  assert.deepEqual(compatibleLoaders('vanilla'), []);
  assert.deepEqual(loadersForType('mod', 'neoforge'), ['neoforge']);
  assert.equal(loadersForType('resourcepack', 'fabric'), undefined);
  const best = pickBestVersion([
    { id: 'beta-new', version_type: 'beta', date_published: '2026-05-01' },
    { id: 'rel-old', version_type: 'release', date_published: '2025-01-01' },
    { id: 'rel-new', version_type: 'release', date_published: '2026-01-01' },
  ]);
  assert.equal(best.id, 'rel-new');
  assert.equal(pickBestVersion([]), null);
});
