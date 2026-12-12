'use strict';

const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const { rulesAllow, osName, osArch } = require('./rules');
const { splitArgs, writeFileAtomic } = require('./util');

const LAUNCHER_NAME = 'lodestone';

/** Replace ${placeholders} in a launch argument. Unknown placeholders are left untouched. */
function substitute(arg, vars) {
  return String(arg).replace(/\$\{([^}]+)\}/g, (m, key) => (Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : m));
}

/** Flatten modern argument entries ({ rules, value }) into strings, applying rules and features. */
function flattenArgs(entries, features, env) {
  const out = [];
  for (const entry of entries || []) {
    if (typeof entry === 'string') {
      out.push(entry);
    } else if (entry && typeof entry === 'object') {
      if (!rulesAllow(entry.rules, features, env)) continue;
      const v = entry.value;
      if (Array.isArray(v)) out.push(...v);
      else if (v != null) out.push(v);
    }
  }
  return out;
}

/** JVM arguments for versions from before the "arguments" format (≤ 1.12.2). */
function legacyJvmArgs() {
  const args = [];
  if (osName() === 'osx') args.push('-XstartOnFirstThread');
  if (osName() === 'windows') args.push('-XX:HeapDumpPath=MojangTricksIntelDriversForPerformance_javaw.exe_minecraft.exe.heapdump');
  if (osArch() === 'x86') args.push('-Xss1M');
  args.push('-Djava.library.path=${natives_directory}');
  args.push('-Dminecraft.launcher.brand=${launcher_name}');
  args.push('-Dminecraft.launcher.version=${launcher_version}');
  args.push('-cp', '${classpath}');
  return args;
}

function hasGcFlag(args) {
  return args.some((a) => /^-XX:\+Use\w*GC$/.test(a));
}

/**
 * Build the full java command line for a resolved version.
 * opts: { javaPath, classpath[], launchJar, nativesDir, gameDir, assetsRoot, gameAssets, loggingFile,
 *         auth: { name, uuid, accessToken, userType, xuid, clientId }, memory: { min, max },
 *         jvmArgs, gameArgs, resolution: { width, height, fullscreen }, server: "host:port",
 *         launcherVersion, demo, env }
 */
function buildCommand(resolved, opts) {
  const env = opts.env;
  const sep = path.delimiter;
  const classpath = [...opts.classpath, opts.launchJar];
  const cp = [...new Set(classpath)].join(sep);
  const res = opts.resolution || {};
  const customRes = !!(res.width && res.height) && !res.fullscreen;
  const server = opts.server ? String(opts.server).trim() : '';
  const modernQuickPlay = resolved.gameArgs.some(
    (a) => a && typeof a === 'object' && a.rules && a.rules.some((r) => r.features && 'is_quick_play_multiplayer' in r.features)
  );

  const features = {
    is_demo_user: !!opts.demo,
    has_custom_resolution: customRes,
    has_quick_plays_support: false,
    is_quick_play_singleplayer: false,
    is_quick_play_multiplayer: !!server && modernQuickPlay,
    is_quick_play_realms: false,
  };

  const auth = opts.auth;
  const vars = {
    auth_player_name: auth.name,
    version_name: resolved.id,
    game_directory: opts.gameDir,
    assets_root: opts.assetsRoot,
    game_assets: opts.gameAssets || opts.assetsRoot,
    assets_index_name: resolved.assetIndex ? resolved.assetIndex.id : resolved.assets || 'legacy',
    auth_uuid: auth.uuid,
    auth_access_token: auth.accessToken,
    auth_session: auth.accessToken && auth.accessToken !== '0' ? `token:${auth.accessToken}:${auth.uuid}` : '-',
    auth_xuid: auth.xuid || '0',
    clientid: auth.clientId || '0',
    user_type: auth.userType || 'legacy',
    user_properties: '{}',
    version_type: opts.versionType || resolved.type || 'release',
    resolution_width: res.width || 854,
    resolution_height: res.height || 480,
    natives_directory: opts.nativesDir,
    launcher_name: LAUNCHER_NAME,
    launcher_version: opts.launcherVersion || '1.0.0',
    classpath: cp,
    classpath_separator: sep,
    library_directory: opts.librariesDir,
    quickPlayMultiplayer: server,
    quickPlayPath: '',
    quickPlaySingleplayer: '',
    quickPlayRealms: '',
  };

  // ---- JVM arguments ----
  const userJvm = splitArgs(opts.jvmArgs || '');
  const jvm = [];
  const mem = opts.memory || {};
  if (mem.min) jvm.push(`-Xms${Math.round(mem.min)}M`);
  if (mem.max) jvm.push(`-Xmx${Math.round(mem.max)}M`);
  if (resolved.defaultUserJvm && userJvm.length === 0) {
    // Mojang's recommended defaults for new versions (GC selection etc). Skipped when the user sets their own flags.
    jvm.push(...flattenArgs(resolved.defaultUserJvm, features, env).filter((a) => !/^-XX:MaxRAMPercentage|^-XX:ErgoHeapSizeLimit/.test(a) || !mem.max));
  }
  const versionJvm = resolved.hasJvmArgs ? flattenArgs(resolved.jvmArgs, features, env) : legacyJvmArgs();
  jvm.push(...versionJvm);
  if (resolved.hasJvmArgs && !versionJvm.includes('-cp') && !versionJvm.includes('-classpath')) {
    jvm.push('-cp', '${classpath}');
  }
  if (opts.loggingFile && resolved.logging && resolved.logging.client && resolved.logging.client.argument) {
    jvm.push(resolved.logging.client.argument.replace('${path}', opts.loggingFile));
  }
  jvm.push('-Dlog4j2.formatMsgNoLookups=true');
  if (userJvm.length) {
    if (hasGcFlag(userJvm)) {
      // Avoid "conflicting collector combinations" when both Mojang defaults and user flags pick a GC.
      for (let i = jvm.length - 1; i >= 0; i--) if (/^-XX:\+Use\w*GC$/.test(jvm[i])) jvm.splice(i, 1);
    }
    jvm.push(...userJvm);
  }

  // ---- Game arguments ----
  const game = flattenArgs(resolved.gameArgs, features, env);
  if (!resolved.hasJvmArgs || !modernQuickPlay) {
    // Older versions: add resolution / server flags manually.
    if (customRes && !game.includes('--width')) game.push('--width', '${resolution_width}', '--height', '${resolution_height}');
    if (server) {
      const [host, port] = server.split(':');
      game.push('--server', host, '--port', port || '25565');
    }
  }
  if (res.fullscreen && !game.includes('--fullscreen')) game.push('--fullscreen');
  if (opts.demo && !game.includes('--demo')) game.push('--demo');
  game.push(...splitArgs(opts.gameArgs || ''));

  const finalJvm = jvm.map((a) => substitute(a, vars));
  const finalGame = game.map((a) => substitute(a, vars));
  return { java: opts.javaPath, args: [...finalJvm, resolved.mainClass, ...finalGame], vars };
}

/** Quote an argument for a Java @argfile. */
function argfileQuote(arg) {
  return `"${String(arg).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * Windows limits command lines to 32767 characters. Java 9+ supports @argfiles, so long
 * command lines (big modpacks) are written to a file instead.
 */
async function maybeUseArgfile(cmd, { javaMajor, dir }) {
  const length = cmd.java.length + cmd.args.reduce((s, a) => s + a.length + 3, 0);
  if (process.platform !== 'win32' || length < 30000 || !javaMajor || javaMajor < 9) return cmd;
  const file = path.join(dir, `launch-${Date.now()}.args`);
  await writeFileAtomic(file, cmd.args.map(argfileQuote).join('\n'));
  return { ...cmd, args: [`@${file}`], argfile: file };
}

/** Hide secrets when showing a command line to the user. */
function redactCommand(cmd, secrets = []) {
  const s = secrets.filter((x) => x && x.length > 4 && x !== '0');
  return [cmd.java, ...cmd.args].map((a) => {
    let out = a;
    for (const secret of s) out = out.split(secret).join('<redacted>');
    return out;
  });
}

function quoteForShell(arg) {
  if (/^[\w@%+=:,./\\-]+$/.test(arg)) return arg;
  return process.platform === 'win32' ? `"${arg.replace(/"/g, '\\"')}"` : `'${arg.replace(/'/g, "'\\''")}'`;
}

// ---------- Log4j XML log parsing ----------

const XML_ENTITIES = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&apos;': "'" };
function unescapeXml(s) {
  return s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m) => {
    if (XML_ENTITIES[m]) return XML_ENTITIES[m];
    if (m[1] === '#') {
      const code = m[2] === 'x' || m[2] === 'X' ? parseInt(m.slice(3, -1), 16) : parseInt(m.slice(2, -1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return m;
  });
}

function extractCdata(xml, tag) {
  const re = new RegExp(`<log4j:${tag}>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([\\s\\S]*?))</log4j:${tag}>`);
  const m = xml.match(re);
  if (!m) return null;
  return m[1] !== undefined ? m[1] : unescapeXml(m[2] || '');
}

function attr(xml, name) {
  const m = xml.match(new RegExp(`${name}="([^"]*)"`));
  return m ? unescapeXml(m[1]) : '';
}

function levelOf(line) {
  const m = line.match(/\/(FATAL|ERROR|WARN|INFO|DEBUG|TRACE)\]/) || line.match(/\[(FATAL|ERROR|WARN|INFO|DEBUG|TRACE)\]/);
  if (m) return m[1];
  if (/^\s*(at |Caused by:|Exception in thread|java\.\w+\.\w*Exception)/.test(line)) return 'ERROR';
  return 'INFO';
}

/**
 * Turns the game's stdout (which mixes log4j XML events and plain text) into readable lines.
 * push(chunk) returns an array of { text, level }.
 */
class LogParser {
  constructor() {
    this.buf = '';
  }

  push(chunk) {
    this.buf += chunk;
    const out = [];
    for (;;) {
      const start = this.buf.indexOf('<log4j:Event');
      if (start === -1) {
        // Plain text; keep a partial line (or a partial "<log4j:Ev" tag) for the next chunk.
        const lastNl = this.buf.lastIndexOf('\n');
        if (lastNl === -1) {
          if (this.buf.length > 16384) {
            out.push(...this.plain(this.buf));
            this.buf = '';
          }
          break;
        }
        out.push(...this.plain(this.buf.slice(0, lastNl)));
        this.buf = this.buf.slice(lastNl + 1);
        break;
      }
      if (start > 0) {
        out.push(...this.plain(this.buf.slice(0, start)));
        this.buf = this.buf.slice(start);
        continue;
      }
      const end = this.buf.indexOf('</log4j:Event>');
      if (end === -1) {
        if (this.buf.length > 1024 * 1024) {
          out.push(...this.plain(this.buf));
          this.buf = '';
        }
        break;
      }
      const xml = this.buf.slice(0, end + '</log4j:Event>'.length);
      this.buf = this.buf.slice(end + '</log4j:Event>'.length);
      out.push(...this.event(xml));
    }
    return out;
  }

  flush() {
    const rest = this.buf;
    this.buf = '';
    return rest.trim() ? this.plain(rest) : [];
  }

  plain(text) {
    return text
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0)
      .map((l) => ({ text: l.replace(/\r$/, ''), level: levelOf(l) }));
  }

  event(xml) {
    const ts = parseInt(attr(xml, 'timestamp'), 10);
    const level = (attr(xml, 'level') || 'INFO').toUpperCase();
    const thread = attr(xml, 'thread');
    const d = Number.isFinite(ts) ? new Date(ts) : new Date();
    const time = d.toTimeString().slice(0, 8);
    const message = extractCdata(xml, 'Message') || '';
    const throwable = extractCdata(xml, 'Throwable');
    const lines = [];
    const msgLines = message.split(/\r?\n/);
    lines.push({ text: `[${time}] [${thread}/${level}]: ${msgLines[0]}`, level });
    for (const l of msgLines.slice(1)) if (l.length) lines.push({ text: l, level });
    if (throwable) for (const l of throwable.split(/\r?\n/)) if (l.trim()) lines.push({ text: l, level: 'ERROR' });
    return lines;
  }
}

async function findNewCrashReport(gameDir, sinceMs) {
  const dir = path.join(gameDir, 'crash-reports');
  try {
    const files = await fsp.readdir(dir);
    let best = null;
    for (const f of files) {
      if (!f.endsWith('.txt')) continue;
      const st = await fsp.stat(path.join(dir, f));
      if (st.mtimeMs >= sinceMs - 2000 && (!best || st.mtimeMs > best.mtime)) best = { file: path.join(dir, f), mtime: st.mtimeMs };
    }
    return best ? best.file : null;
  } catch {
    return null;
  }
}

function totalMemoryMb() {
  return Math.floor(os.totalmem() / 1024 / 1024);
}

module.exports = {
  buildCommand,
  substitute,
  flattenArgs,
  legacyJvmArgs,
  maybeUseArgfile,
  redactCommand,
  quoteForShell,
  LogParser,
  findNewCrashReport,
  totalMemoryMb,
  LAUNCHER_NAME,
};
