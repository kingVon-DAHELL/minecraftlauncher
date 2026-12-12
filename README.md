# Lodestone Launcher

A fast, modern launcher for **Minecraft: Java Edition** on Windows, built with Electron.

- **Every version:** releases, snapshots, betas and alphas, from 26.x back to classic.
- **Mod loaders:** Fabric, Quilt, Forge and NeoForge, installed with one click.
- **Mods tab:** browse Modrinth for mods, modpacks, resource packs and shaders. Required dependencies install automatically, and you can check for and apply updates.
- **Modpacks:** install from Modrinth or import `.mrpack` files.
- **Java:** the correct runtime is downloaded automatically (Java 8, 17, 21 or 25), so you don't need to install Java yourself.
- **Microsoft accounts:** sign in on Microsoft's own page. Tokens are encrypted on your computer.
- **Developer Mode:** test the game with **any username**. See below.
- **Instances:** each has its own mods, worlds, memory, Java and arguments.
- **Console:** live log viewer with search and level filters, plus crash detection that shows the crash report.

## Developer Mode

Turn it on in **Settings → Developer**. You can then:

- type any name in the **Play as** box on the Home screen and press Play;
- add saved **offline accounts** in **Accounts**;
- see the **launcher log** and **copy the full launch command** (tokens are redacted);
- open DevTools with `F12`.

Offline players can use singleplayer, LAN, and servers running with `online-mode=false`. Online-mode servers and Realms need a Microsoft account that owns the game.

## Download

Two Windows builds are available from the GitHub Actions run (artifact **Lodestone-Launcher-Windows**) or from a release:

| File | What it is |
| --- | --- |
| `Lodestone-Launcher-Setup-1.0.0.exe` | Installer, with Start-menu and desktop shortcuts and an uninstaller |
| `Lodestone-Launcher-1.0.0-Portable.exe` | Single file that runs without installing |

The builds are not code-signed, so Windows SmartScreen may warn you the first time. Click **More info → Run anyway**.

## Building from source

You need Node.js 20 or newer.

```bash
npm install
```

```bash
npm start
```

To build the Windows `.exe` files into `dist/`:

```bash
npm run dist:win
```

On Windows this builds both the installer and the portable exe. On Linux or macOS the installer step needs Wine. Without Wine, build just the portable exe:

```bash
npx electron-builder --win portable --x64
```

Run the unit tests:

```bash
npm test
```

There is also a headless end-to-end check. It installs and launches real versions with an offline name:

```bash
node scripts/e2e-install.js ./test-data 1.21.1:fabric 1.20.1:forge 1.21.1:neoforge
```

## Where files go

| What | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Game data: instances, versions, libraries, assets, Java | `%APPDATA%\.lodestone` | `~/Library/Application Support/lodestone` | `~/.local/share/lodestone` |
| Launcher settings and accounts | `%APPDATA%\Lodestone Launcher` | `~/Library/Application Support/Lodestone Launcher` | `~/.config/Lodestone Launcher` |

You can change the game data folder in **Settings → General**. Each instance is a normal `.minecraft`-style folder under `instances/` (`mods`, `saves`, `resourcepacks` and so on).

## How it works

```
src/main/            Electron main process
  core/versions.js   Mojang version manifest, inheritsFrom merging
  core/installer.js  libraries, natives, assets (SHA-1 verified, parallel downloads)
  core/java.js       Mojang Java runtimes
  core/loaders/      Fabric/Quilt (meta APIs), Forge/NeoForge (official installers, run headless)
  core/launch.js     argument building, log4j parsing
  core/auth/         Microsoft → Xbox Live → XSTS → Minecraft services; offline UUIDs
  core/modrinth.js   Modrinth API v2
  core/content.js    installed mods/packs, dependency resolution, updates
  core/modpack.js    .mrpack import
src/renderer/        UI (no framework; sandboxed, context-isolated, strict CSP)
```

## Disclaimer

Lodestone Launcher is not an official Minecraft product. It is not approved by or associated with Mojang or Microsoft. Minecraft is a trademark of Mojang Synergies AB. Game files are downloaded directly from Mojang's servers; the launcher does not redistribute them. Please buy the game to support its developers.

Mod data comes from [Modrinth](https://modrinth.com).

## License

MIT
