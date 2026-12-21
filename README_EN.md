<p align="center">
  <img src="docs/icon.png" width="128" alt="Guman Music icon">
</p>

<h1 align="center">Guman Music</h1>

<h3 align="center">Your library and soundstage, on one screen.</h3>

<p align="center">
  An Electron desktop music client for Windows, macOS and Linux.<br>
  Multi-platform search · LX custom sources · word-by-word lyrics · spatial audio · live spectrum · local library
</p>

<p align="center">Windows · macOS · Linux · 简体中文 / 繁體中文 / English · Free and open source</p>

<p align="center">
  <a href="https://github.com/kedamano/Lonely-Guy-Music/releases"><img src="https://img.shields.io/badge/version-1.9.0-7c8cff?style=flat-square" alt="Version"></a>
  <a href="https://www.electronjs.org/"><img src="https://img.shields.io/badge/Electron-44-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron"></a>
  <a href="https://github.com/kedamano/Lonely-Guy-Music/releases"><img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-8957e5?style=flat-square" alt="Platform"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-c9d1d9?style=flat-square" alt="License"></a>
  <a href="#-testing--release-gates"><img src="https://img.shields.io/badge/release%20gates-31%20passing-3fb950?style=flat-square" alt="Release gates"></a>
  <a href="#-quick-start"><img src="https://img.shields.io/badge/i18n-简体%20%7C%20繁體%20%7C%20EN-7c8cff?style=flat-square" alt="i18n"></a>
</p>

<p align="center">
  <b>English</b> · <a href="README.md">简体中文</a>
</p>

<p align="center">
  <a href="#-quick-start">Download</a> ·
  <a href="#-feature-map">Feature map</a> ·
  <a href="#-architecture">Architecture</a> ·
  <a href="#-lx-source-system">Source system</a> ·
  <a href="#-faq">FAQ</a>
</p>

<p align="center">
  <img src="docs/screenshots/discover.png" width="100%" alt="Guman Music Discover page: hear yourself late at night">
</p>

---

## Why Guman Music

Desktop music players often end up as one of two things: a web wrapper that can only search, or a local player that treats "it can play a file" as the finish line.

Guman Music connects both sides:

- **Library side** — discovery, Explore, search, artist and album pages, together with an LX-compatible custom-source system. Import a community script and search, resolve and play across platforms.
- **Soundstage side** — live spectrum, 10-band graphic EQ, spatial audio, dual-deck crossfade, AutoMix and word-by-word lyrics, all connected to the real Web Audio graph rather than rendered as decoration.

> Visual and interaction references: [Moli Music](https://yy.juhuang.xyz/). The source protocol is compatible with the [LX Music custom source API](https://lxmusic.toside.cn/desktop/custom-source). Respect and credit to both projects.

---

## Search for a song without deciding which platform owns it

Aggregate, NetEase, QQ Music, Kugou, Kuwo, Migu and Qishui sit in one row. Aggregate search merges the same track across platforms into one result, shows its sources and an "N sources" badge, and falls through to the next source when the current one cannot play.

QQ, Kugou and Kuwo search and play without importing a source script. Migu searches natively and uses cross-platform matching as a playback fallback. Search-as-you-type uses a 300 ms debounce, Enter executes immediately, and keywords plus results survive tab switches.

<p align="center">
  <img src="docs/screenshots/search.png" width="100%" alt="Multi-platform search: aggregate, NetEase, QQ Music, Kugou, Kuwo, Migu and Qishui">
</p>

## Lyrics are not a progress bar. They are sung one word at a time.

Kugou KRC, Kuwo LRCX, QQ Music YRC/QRC and TTML word timelines are supported. The active line scales with the vocal, a highlight sweeps from the word currently being sung, and clicking any line seeks to that point.

Plain LRC falls back to an even per-line fill, so the panel never goes blank. Desktop lyrics live in a separate transparent, always-on-top window with three configurable colors, font size, weight, alignment and mouse click-through. The lyrics page can use a blurred cover, the cover's dominant color or a clean solid background.

<p align="center">
  <img src="docs/screenshots/lyrics-karaoke.png" width="100%" alt="Word-by-word lyrics with active-line highlight and karaoke progress">
</p>

## The soundstage is a real signal in the audio chain, not decoration

The 10-band graphic EQ, five spatial-audio scenes, live circular spectrum and waveform all process the actual Web Audio chain. Dual-deck crossfade supports equal-power, linear and S-curve windows. The default remains a hard cut at `0` seconds; when enabled, the next track is preloaded into the standby deck so the transition does not wait for the first byte.

AutoMix analyzes BPM and beats offline, caches the result per track for 30 days and aligns the fade exit to a beat. When confidence is low it silently falls back to a normal crossfade instead of blocking playback. Relax, Focus, Drive and Pulse listening modes apply incremental changes without overwriting parameters you adjusted by hand.

<p align="center">
  <img src="docs/screenshots/soundstage.png" width="100%" alt="Soundstage panel: live spectrum, graphic EQ, sleep timer and accent themes">
</p>

## Discovery can be a wall worth browsing

Discover presents a fresh set of featured playlists and recommendations every day, while Explore browses popular playlists by genre. Every playlist card can play all, shuffle or append the whole list to the queue. Long playlists use client-side pagination instead of placing hundreds of DOM rows on the page at once.

Scroll position and keywords survive navigation. Cards enter in sequence after the skeleton completes. Failed cover loads fall back to a generated gradient cover with a music-note icon instead of leaving a broken image.

<p align="center">
  <img src="docs/screenshots/hall.png" width="100%" alt="Explore: browse popular playlists by genre">
</p>

## Artists and albums deserve a complete page

Click an artist or album name to open its detail page. Artist pages show an avatar, biography, popular tracks and every album; album pages show cover art, release information and the full track list. Both pages can play all, shuffle or add to the queue, and artist and album names inside track rows remain clickable.

<p align="center">
  <img src="docs/screenshots/artist.png" width="49%" alt="Artist detail page: avatar, biography, popular tracks and albums">
  <img src="docs/screenshots/album.png" width="49%" alt="Album detail page: cover, release information and track list">
</p>

## You import the sources, and you decide their order

Guman Music implements the `globalThis.lx` event model used by LX Music custom source scripts (`inited` / `request` / `updateAlert`) and adds its own `@userVariables` extension. Variables declared in a script's documentation block are rendered as a settings form (text, password, number, select and checkbox, with optional required fields). Values persist and are injected into the sandbox across reloads.

Install from a local `.js` file or URL, enable, disable, delete, or move sources up and down to set priority. The list order is the resolution order, and the registry is rebuilt immediately without a restart. Scripts can call `lx.send` to publish a version update alert; a bottom-right toast and card badge show it, with "later" and "ignore this version" actions.

<p align="center">
  <img src="docs/screenshots/sources.png" width="100%" alt="Custom source management: URL install, local import, enabled state and update alerts">
</p>

## What a desktop app should feel like

The tray menu uses custom monochrome icons, with play/pause swapping to match playback state. Mini mode, global media keys, the Windows/macOS media panel and sleep prevention during playback are wired in. QR code, phone verification code and email/password sign-in are supported; after signing in, cloud playlists can be read and edited.

Drop local music in to play it through the same player and soundstage as online tracks. Downloads can write lyrics and cover art to disk. Storage settings show cache usage and offer one-click cleanup. Six accent colors, cover-derived dynamic themes, six font sizes, four window sizes and a reduced-motion switch are all available in Settings.

<p align="center">
  <img src="docs/screenshots/login.png" width="49%" alt="Sign in: QR code, phone and email methods">
  <img src="docs/screenshots/about.png" width="49%" alt="About page: brand card, version information and project links">
</p>

## And more

- **AutoMix / gapless** — offline BPM and beat analysis; the fade exit aligns to a beat and silently falls back when analysis is unreliable.
- **Word-level lyric formats** — automatic KRC, LRCX, YRC, QRC and A2 detection, with `[language:]` multi-language sections and NetEase's absolute word timeline; TTML requires your own template containing `{id}`.
- **Japanese romanization** — kana lines get Hepburn romaji automatically, preferring the platform's `romalrc` and falling back to local transliteration.
- **Listening modes** — Relax, Focus, Drive and Pulse as incremental presets integrated with reduced motion.
- **Four-layer track resolution** — LX source → platform native → aggregate alternatives → cross-platform match, with a 60-second negative cache for failures.
- **Source priority and default-source sync** — five community sources are imported on first run, and their list page is probed periodically for updated addresses.
- **Local plugin system** — capability allowlist and a separate `vm` context, disabled by default; **it is not a security sandbox**, so load trusted plugins only.
- **Optional FFmpeg** — bring your own binary; the only operation is `-c copy -movflags +faststart` remuxing, never transcoding.
- **Encrypted-audio import** — drag ncm, qmc, mflac, mgg, kwm, tm2, tm6 and similar files into Local Music and they are decrypted on import into `userData/decoded`; Qishui MP4 `cenc` is supported, while `cbcs` and DRM are not.
- **Reliable playback** — automatically skip to the next track on error, restore the last song and position on launch, and serve covers and audio through the same-origin proxy.
- **In-app updates** — `electron-updater` plus GitHub Releases; new versions prompt on launch.

---

## Feature map

| Module | What it does |
| --- | --- |
| Discover / Explore / Search | Featured playlist wall, category browsing, multi-platform search, aggregate dedupe, source badges and server-side pagination |
| Artist / Album | Avatar, biography, popular tracks, albums, release information, full track list and play-all actions |
| Playback | Play/pause, previous/next, list/single/sequential repeat, draggable seek and volume, play queue |
| Favorites / History | Persists across sessions, removable and clearable, with a resume position per track |
| Cloud playlists | Read "Liked Songs" and every cloud playlist; create, rename and delete; add or remove tracks and write changes back to the account |
| Soundstage | 10-band EQ, five spatial-audio scenes, live spectrum, dual-deck crossfade, AutoMix and listening modes |
| Lyrics | KRC/LRCX/YRC/QRC/A2/TTML word-level lyrics, Japanese romaji, desktop lyrics and three lyrics-page backgrounds |
| Sources | LX script sandbox, URL/local import, priority ordering, user variables, update alerts and network proxy |
| Local music | Drag in plain or encrypted audio (decrypted on import), download lyrics and covers, cache statistics and cleanup |
| Desktop | Tray menu, mini mode, global media keys, OS media session, sleep prevention and auto-update |
| Appearance | Six accent colors, cover-derived dynamic theme, six font sizes, four window sizes and reduced motion |
| Languages | Simplified Chinese, Traditional Chinese and English, switched instantly |

---

## Interface tour

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/discover.png" alt="Discover"></td>
    <td width="50%"><img src="docs/screenshots/hall.png" alt="Explore"></td>
  </tr>
  <tr>
    <td align="center"><sub>Discover · hear yourself late at night</sub></td>
    <td align="center"><sub>Explore · browse by genre</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/search.png" alt="Multi-platform search"></td>
    <td width="50%"><img src="docs/screenshots/artist.png" alt="Artist detail"></td>
  </tr>
  <tr>
    <td align="center"><sub>Search · multi-platform aggregation</sub></td>
    <td align="center"><sub>Artist · popular tracks and albums</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/album.png" alt="Album detail"></td>
    <td width="50%"><img src="docs/screenshots/soundstage.png" alt="Soundstage panel"></td>
  </tr>
  <tr>
    <td align="center"><sub>Album · release information and tracks</sub></td>
    <td align="center"><sub>Soundstage · spectrum, EQ and sleep timer</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/lyrics-karaoke.png" alt="Word-by-word lyrics"></td>
    <td width="50%"><img src="docs/screenshots/sources.png" alt="Custom source management"></td>
  </tr>
  <tr>
    <td align="center"><sub>Lyrics · word-level sweep</sub></td>
    <td align="center"><sub>Sources · custom source management</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/login.png" alt="Sign in"></td>
    <td width="50%"><img src="docs/screenshots/about.png" alt="About"></td>
  </tr>
  <tr>
    <td align="center"><sub>Sign in · three methods</sub></td>
    <td align="center"><sub>About · brand and version information</sub></td>
  </tr>
</table>

---

## Quick start

### Option 1: Download an installer (recommended)

Download the build for your platform from [**Releases**](https://github.com/kedamano/Lonely-Guy-Music/releases):

| Platform | File | Notes |
| --- | --- | --- |
| Windows x64 | `GumanMusic-x.y.z-x64.exe` | NSIS installer |
| macOS Intel | `GumanMusic-x.y.z-x64.dmg` | Use `-arm64.dmg` on Apple Silicon |
| Linux x64 | `GumanMusic-x.y.z-x86_64.AppImage` | Portable; run after `chmod +x` |
| Debian / Ubuntu | `GumanMusic-x.y.z-amd64.deb` | Install with `sudo dpkg -i` |

> **Signing and notarization:** since v1.4.3 the build pipeline has supported Windows code signing and macOS Developer ID signing plus notarization. Certificates are read only from environment variables or GitHub Secrets. The repository contains no certificate, so **default artifacts remain unsigned** — on Windows, choose "More info → Run anyway" on the first SmartScreen warning, and on macOS allow the app under System Settings → Privacy & Security. With the macOS secrets configured, signing and notarization happen automatically. Because CAs stopped issuing exportable `.pfx` files in 2023, public Windows distribution requires a cloud signing service and an additional post-build signing step in CI. See [docs/code-signing.md](docs/code-signing.md) for application steps and provider options.

### Option 2: Run from source

```bash
git clone https://github.com/kedamano/Lonely-Guy-Music.git
cd Lonely-Guy-Music
npm install
npm start
```

- `npm start` boots a local NetEase Cloud Music API on a dynamic port and serves the UI in **online mode**;
- If the NetEase API is unreachable, the app falls back to a built-in demo library, so all interactions remain available offline;
- Offline demo only: `ENABLE_NCM=0 npm start`;
- Backend debugging in a browser: `ENABLE_NCM=0 npm run server`, then open `http://localhost:3000`.

### Build from source

```bash
npm run dist        # NSIS installer in dist/
npm run dist:dir    # unpacked directory only
```

---

## Architecture

```mermaid
flowchart LR
    subgraph Electron["Electron app"]
        MAIN["main.js<br/>main process<br/>windows / tray / media keys / IPC / auto-update"]
        PRE["preload.js<br/>secure contextBridge"]
        RENDER["renderer/<br/>ES Modules<br/>store · player · ui · settings · i18n"]
        LYRIC["lyric-window.html<br/>desktop lyrics window"]
        MAIN <-->|IPC| PRE --> RENDER
        RENDER -.-> LYRIC
    end

    subgraph HostServer["Express host server (same process, 127.0.0.1)"]
        UI["static renderer/"]
        API["/api/* NetEase reverse proxy"]
        PROXY["/api/proxy<br/>same-origin audio / cover proxy"]
        SOURCES["source-manager.js<br/>LX source runtime (vm sandbox)"]
        PLAT["platform-aggregate / platform-url<br/>multi-platform search and resolution"]
    end

    NCM["NeteaseCloudMusicApi<br/>child process (dynamic port)"]
    NET["Internet music APIs<br/>kw / kg / tx / wy / mg / qs"]

    RENDER -->|same-origin /api| HostServer
    HostServer --> NCM
    SOURCES --> NET
    PROXY -->|same-origin stream| RENDER
```

**Three key design decisions:**

1. **Single-origin architecture, no CORS** — the backend serves both the UI and `/api`; the renderer talks only to same-origin endpoints, so Electron `webSecurity` stays enabled.
2. **Same-origin audio proxy** — cross-origin media becomes tainted and is muted when routed into Web Audio. `/api/proxy` re-serves remote audio as a same-origin stream so the EQ and spectrum work for real.
3. **Source-script sandbox** — internet source scripts run inside `vm.runInNewContext` with only standard JS globals plus the `lx` API. `require` and `fs` are unavailable, and all HTTP traffic goes through the backend.

<details>
<summary><b>📁 Project structure</b> (click to expand)</summary>

```text
main.js               Electron main process: windows / tray / media keys / IPC / log fallback / auto-update
preload.js            contextBridge surface (contextIsolation, no nodeIntegration)
main-log.js           Log persistence and rotation (userData/logs/guman.log, 2 MB rotation)
server/
  index.js            Host backend: UI + /api reverse proxy or offline mock + source API + audio proxy
  mock.js             Offline demo data (NetEase-compatible response shapes)
  source-manager.js  LX source runtime: vm sandbox, lx API, parallel resolution and timeouts
  source-vars.js      @userVariables parsing, normalization and masking
  source-alert.js     updateAlert validation and single-use behavior
  sound-sources.js    Default source import and community-list sync
  song-utils.js       Text normalization (NFKC / Traditional-Simplified), relevance, dedupe and cross-platform merge (pure)
  loose-json.js       Tolerant Kuwo pseudo-JSON parser (no eval)
  audio-probe.js      Range-probes audio headers to detect preview placeholders / error pages / abnormal bitrates (pure)
  ncm-client.js       Local NeteaseCloudMusicApi wrapper (cross-source fallback; cookies never logged)
  platform-search.js  Single-platform search facade: shared post-processing + 5-minute cache (QQ / Kugou / Kuwo / Migu)
  platform-aggregate.js Aggregate search: concurrent recall, merged rows, alternatives and cache
  platform-url.js     Resolution orchestration: native direct links + aggregate alternatives + NetEase/Kuwo/Kugou fallback + validation/cache
  platform-auth.js    Local QQ Music cookie / uin / qm_keyst credentials
  health-probe.js     Active platform health probes and failure history
  ttml.js             TTML template validation, fetch and 6-hour cache
  ffmpeg.js           Optional FFmpeg faststart remux (no transcoding)
  decrypt/            Decrypt-on-import store with content-addressed cache (ncm / qmc / kwm / tm2 / tm6 / MP4-CENC)
  plugins.js          Local plugin host (capability allowlist + isolated vm context)
  account.js          Account capabilities
  library.js          Local library
  download.js         Download and naming rules
  translate.js        Lyric translation
  platforms/          Platform adapters: qq / kugou / kuwo / migu + metadata registry
renderer/
  index.html          Structure (SVG icon system / title bar / sidebar / views / soundstage / playbar / queue / lyrics)
  lyric-window.html   Standalone desktop lyrics window (transparent, frameless, always on top)
  styles.css          Design system (cool soundstage themes, responsive and mini mode)
  assets/fonts/       Self-hosted fonts (@fontsource subsets, 113 woff2 files, no external requests)
  js/
    store.js          State and persistence (settings / favorites / history / local library / queue / playback position)
    api.js            API client (timeouts, track normalization, source-availability cache)
    i18n.js           Trilingual runtime (dictionary + templates + dynamic sentence matching)
    lyrics.js         Unified LRC/word-level lyrics entry point and line seeking
    lyrics-formats.js KRC / LRCX / YRC / QRC / A2 decoders
    lyrics-roman.js   Japanese Hepburn romanization
    lyrics-ttml.js    TTML word-level lyrics parser
    karaoke.js        Word-level progress and highlight calculations
    visualizer.js     Live spectrum (circular spectrum + waveform, including idle animation)
    player.js         Playback engine (Web Audio: queue / EQ / analysis / sleep fade / source resolution / media session)
    crossfade.js      Equal-power / linear / S-curve crossfade
    beat-analyzer.js  Offline envelope, onset and BPM analysis
    beat-cache.js     Beat-analysis cache (30-day TTL)
    automix.js        AutoMix beat alignment and fallback decisions
    listening-modes.js Incremental listening-mode parameters and beat pulse
    palette.js        Cover-derived dynamic theme
    ambient.js        Full-window cover ambient light
    ui.js             DOM / icons / covers / empty states / lists / paginator components
    settings.js       Settings page (10 sections)
    plugins-ui.js     Plugin management UI
    app.js            Orchestration: routing / views / search / queue / playback / shortcuts / settings dispatch
assets/
  icon.js             Self-contained icon generation (zlib-encoded PNG / ICO, no binary assets)
  tray-icons.js       Monochrome tray icons
  tray-menu.js        Tray menu template
scripts/
  build-fonts.js      Font subset build
  capture-readme-shots.js README screenshots (Playwright)
  ui-check.js         Playwright UI regression (104 checks + screenshots)
  ui-smoke.js         Full button smoke test (72 checks)
  check-all.js        Release-gate aggregation (31 node-only scripts)
```

</details>

---

## LX source system

Guman Music implements the public [LX Music custom source script](https://lxmusic.toside.cn/desktop/custom-source) interface (`globalThis.lx` event model: `inited` / `request` / `updateAlert`) and adds its own `@userVariables` extension:

- **Sandboxed execution** — scripts run in a Node `vm` sandbox with `lx.request` (headers, body, form, formData, timeout, redirects and byte limits) and `lx.utils` (buffer, crypto and zlib). Loopback and private-network literal targets are rejected by default (best-effort SSRF protection; `allowPrivateHost` can opt in). `vm` is **not a security boundary** — run only trusted scripts.
- **All platforms** — Kuwo (kw), Kugou (kg), QQ (tx), NetEase (wy), Migu (mg) and Qishui (qs).
- **Quality fallback** — FLAC 24-bit, FLAC, 320K, 192K and 128K, with automatic downward fallback.
- **Multi-source fault tolerance** — enabled sources resolve in parallel with an 8-second timeout per source, and the first success wins. When all fail, the toast summarizes every source's failure in registration order.
- **Source management** — Settings → Custom Sources supports local `.js` import, URL install, enable/disable, delete and **reorder to set priority**. The order is the resolution order, and the registry is rebuilt immediately without a restart.
- **User variables (Guman extension)** — scripts can declare `@userVariables` in their doc block, and Settings renders a form (text, password, number, select and checkbox, with optional required fields). Values persist and are injected as `lx.userVariables` after reload. Password fields are write-only and always masked on read. **This is not an official LX API**; it is this project's own convention.
- **Update alerts** — scripts can call `lx.send(lx.EVENT_NAMES.updateAlert, { log, updateUrl })`. A bottom-right toast and card badge show the alert with "later" and "ignore this version" actions. `log` is required and anything over 1024 characters is dropped entirely; only one alert per run takes effect.
- **Explicit proxy control** — source requests are **direct by default and never read system proxy environment variables**, so a broken local proxy cannot take down every source. Set one under Settings → Network Proxy when needed; it takes effect immediately.

> ⚠️ `vm` raises the bar for abuse; it is **not a security boundary**. Only import source scripts you trust.

<details>
<summary><b>🔌 Source HTTP API</b> (for secondary development; click to expand)</summary>

| Method | Description |
| --- | --- |
| `GET /api/sources` | List sources and configuration |
| `POST /api/sources/load` | Load a source `{ path?, url?, code? }` |
| `POST /api/sources/toggle` | Enable/disable `{ id, enabled }` |
| `POST /api/sources/remove` | Remove `{ id }` |
| `POST /api/sources/quality` | Set the default quality `{ quality }` |
| `POST /api/sources/reorder` | Reorder sources `{ ids: [] }` — the order is the resolution order |
| `POST /api/sources/variables` | Set source user variables `{ id, values }` (`@userVariables`, Guman extension) |
| `POST /api/sources/ttml` | Save a TTML template `{ template }`; must be http(s) and contain `{id}` |
| `GET /api/lyric/ttml?id=` | Fetch TTML word-level lyrics through the template (6-hour cache, failures are not cached) |
| `POST /api/sources/proxy` | Set network proxy `{ proxy }`; empty restores direct access |
| `POST /api/sources/resolve` | Resolve a playback URL `{ sourcePlatform, musicInfo, quality?, sourceId? }` |
| `POST /api/sources/action` | Generic action `{ action: 'musicUrl' / 'lyric' / 'pic', ... }` |
| `GET /api/platform/list` | Platform list (with `available` / `reason` / `playback`) |
| `GET /api/platform/search` | Single-platform search `{ platform, keywords, page, limit }` |
| `GET /api/platform/search-all` | Aggregate search `{ keywords, page, limit, sources? }`; returns merged rows + `sources[]` |
| `POST /api/platform/alternatives` | Alternative sources `{ platform, name, artist, duration }` for "switch source" |
| `POST /api/platform/url` | Platform resolution `{ platform, musicInfo, name, artist, duration, quality, alternatives? }` |
| `GET /api/cache/stats` · `POST /api/cache/clear` | Cache statistics / one-click cleanup (covers, resolved URLs, single-platform search, aggregate search) |
| `GET /api/decrypt` | Encrypted-audio capabilities: supported formats, per-file limit and decoded-cache statistics |
| `POST /api/decrypt/clear` | Clear the decoded cache under `userData/decoded` (library entries are kept) |

</details>

---

## Multi-platform track resolution

QQ, Kugou, Kuwo and Migu playback does not hard-depend on NetEase or on source scripts. Resolution degrades through four layers:

| Order | Layer | Description |
| --- | --- | --- |
| 1 | LX source | Preferred when an enabled source supports the platform and can return FLAC or 320K |
| 2 | Platform native | Kugou mobile `playInfo` and Kuwo `anti.s` return complete direct links anonymously; QQ uses the official `vkey` after a cookie is pasted under Settings → QQ Music sign-in; NetEase goes through local NCM |
| 3 | Aggregate alternatives | Aggregate result rows carry `sources[]`; when the current platform fails, other platforms' recordings of the same track are tried by relevance, and every candidate is validated |
| 4 | Cross-platform fallback | Search NetEase, Kuwo and Kugou by title, artist and duration, then play the matching track |

Every platform-resolution candidate is first probed with `Range: bytes=0-65535`. HTML/JSON error pages, Kuwo's 181521-byte preview placeholder, tiny files, abnormal bitrates and clips with a large duration mismatch are rejected. **Only validated results are cached**, the cache key includes quality, and failures receive a 60-second negative cache. When playback falls back or switches to another recording, the playbar and toast name the actual source instead of swapping silently.

**Why QQ cannot be reverse-proxied like NetEase:** NetEase's URL endpoint returns a stateless, server-signed CDN link at 128K even when anonymous. QQ's `vkey` is bound to `uin + guid`, and anonymous `purl` requests are always empty (observed `104003` / `1000`), so a signed-in state is mandatory. Kugou's `play/songinfo` requires a `signature` whose salt changes with each web release, but its mobile `playInfo` endpoint works anonymously. Kuwo's `antiserver` is anonymous as well, which is why native resolution is enabled by default for Kugou and Kuwo.

**Known limitations:**

- Free catalogue entries are mostly 128K. VIP tracks such as original Jay Chou recordings usually resolve only to covers or other recordings.
- Native QQ quality requires a cookie from a signed-in account (Settings → QQ Music sign-in; paste the entire cookie and the app extracts it automatically). Credentials stay on this machine in `userData/platform-auth.json` and must be pasted again when they expire.
- Cloud playlist writes depend on the online NetEase API and a signed-in account. Offline mode can browse cached playlists but blocks writes with a clear message.

---

## Testing and release gates

The release gate consists of 31 node-only scripts with **982 reproducible assertions**. Electron and Playwright UI regressions still run locally with the commands below:

```bash
npm start                        # or ENABLE_NCM=0 node server/index.js
node scripts/ui-check.js         # 104 interaction checks + screenshots
node scripts/ui-smoke.js         # 72 full smoke checks (covers / pagination / settings / language / cache / prefetch...)
node scripts/proxy-check.js      # 12 proxy mechanism unit tests
node scripts/search-guide-check.js # 19 search-guide and i18n checks
node scripts/platform-search-check.js --offline # 51 aggregate-search / resolution checks (normalization / merge / probe / SSRF)
node scripts/platform-url-check.js # 12 multi-platform resolution checks (scoring + Kugou direct link + four-layer fallback)
node scripts/version-check.js     # 5 version contract checks (main/renderer do not double-prefix v)
node scripts/source-search-check.js # 23 source-search checks (parallel fallback + capability query + Qishui)
node scripts/lx-url-validate-check.js # 10 source URL validation checks (dead-link block + source fallback + negative cache)
node scripts/sound-sources-check.js # 17 default-source checks (page parsing + idempotent import + address updates)
node scripts/platform-auth-check.js # 47 platform sign-in checks (cookie parsing + atomic write + no credential leak + wiring)
node scripts/cloud-playlist-check.js # 47 cloud-playlist editing checks (NCM write contract + cache invalidation + UI wiring)
node scripts/np-overlay-check.js # 26 detail-page isolation checks (opaque base + stacking + fade without bleed + queue/mini regressions)
GUMAN_NP_URL=http://127.0.0.1:3000/ node scripts/np-overlay-check.js # adds 7 real Chromium hit-test checks
node scripts/signing-check.js    # 52 signing configuration checks (state machine + entitlements + no certs in repo + CI injection + naming)
node scripts/ci-gate-check.js    # 64 release-gate contracts (needs graph + aggregation list + secrets + README version sync)
node scripts/tray-menu-check.js  # 14 tray-menu checks (icon table + play-state switching + IPC path + template isolation)
node scripts/hero-pages-check.js # 47 artist/album detail contracts (routing + data normalization + track table + empty states + copy rules)
node scripts/source-vars-check.js    # 29 source user-variable checks (@userVariables parsing + normalization + masking + required fields)
node scripts/source-alert-check.js   # 17 source update-alert checks (length limit + single use + URL allowlist)
node scripts/source-order-check.js   # 11 source-priority checks (configuration order + registry rebuild)
node scripts/lyrics-formats-check.js # 52 word-level lyric-format checks (KRC / LRCX / YRC / QRC / A2 + absolute timeline + language sections + romaji)
node scripts/karaoke-check.js        # 17 word-progress checks (line progress + word progress + boundary clamping)
node scripts/ttml-check.js           # 9 TTML fetch checks (template validation + cache TTL + no failure caching)
node scripts/crossfade-check.js      # 47 crossfade-curve checks (equal-power / linear / S-curve + window clamping)
node scripts/crossfade-wiring-check.js # 36 dual-deck wiring contracts (active deck + event guards + release + sleep-fade exclusion)
node scripts/beat-check.js           # 23 beat-analysis checks (envelope / onsets / BPM / beat grid)
node scripts/beat-cache-check.js     # 21 beat-cache checks (key format + 30-day TTL + corrupt JSON + truncation)
node scripts/automix-check.js        # 31 AutoMix checks (beat alignment + offset limit + three-branch decision + fallback)
node scripts/listening-modes-check.js # 42 listening-mode checks (incremental parameters + pulse + reduced motion + safe clamping)
node scripts/ncm-check.js            # 51 ncm-container checks (round trip + pinned SHA-256 + truncation)
node scripts/mp4-cenc-check.js       # 40 Qishui MP4-CENC checks (multiple mdat + subsample + cbcs rejection)
node scripts/qmc-check.js            # 55 qmc / tm2 / kwm checks (bijective table + 256-byte round trip + container headers)
node scripts/ffmpeg-check.js         # 37 FFmpeg remux checks (fixed flags + timeout + path traversal + .part cleanup)
node scripts/plugins-check.js        # 57 plugin-host checks (allowlist + oversized-code rejection + timer cleanup + innerHTML assertions)
npm run check:syntax             # Full JS syntax check (cross-platform, Node implementation)
npm run check:all               # Release gate: aggregates 31 node-only regression scripts and fails on any error
npx electron scripts/tray-check.js # 15 tray-icon checks (ICO empty-image regression + real tray bounds + menu construction)
npx electron scripts/cache-check.js # 7 disk-cache checks (write → statistics → cleanup → idempotence)
node scripts/cache-e2e.js         # 7 real-storage checks (requires a GUI and the full IPC path)
```

Coverage includes live search, tab switching, playback, seek dragging, favorites, queue, lyrics overlay, soundstage EQ and sleep timer, local audio import and playback, mini mode, responsive layout, every settings section, real cover-load assertions and runtime console-error checks. Screenshots are written to `scripts/shots/`.

---

## Roadmap

- [x] **Multi-platform search** — Aggregate, NetEase, QQ Music, Kugou, Kuwo and Migu queried directly, with Qishui through LX sources; cross-platform dedupe, source badges and one-click source switching
- [x] **Cloud playlist sync / account sign-in** — QR code, phone verification code and email/password; cloud playlists play directly
- [x] **macOS / Linux installers** — dmg, zip, AppImage and deb, built by a three-platform GitHub Actions matrix
- [x] **Audio-chain extensions** — spatial audio (M/S widening + convolution reverb + compression) and five scene presets
- [x] Native Migu search; Qishui search requires an imported LX source that supports it
- [x] **Offline download management** — save online tracks with lyrics and covers into the local library so they remain playable offline or after upstream failures; configurable path, naming and quota cleanup
- [x] **Active platform health probes** — periodically probe each platform's search and URL health, persist the result, show a first-screen banner explaining which platform is unavailable and since when, and expose status, failure history and manual checks in Settings
- [x] **Source URL validation and automatic fallback** — content-probe resolved links, move to the next source on a dead or expired link, and fall back to native plus cross-platform resolution when every source fails; retry once with another source after playback failure
- [x] **Built-in default sources + periodic LX list probing** — automatically import and enable five community sources (SixYin / LX Official / Flower / Huibq / JuheApi) on first launch, periodically probe the lxmusic.ijinshan.com list for current addresses, and allow an immediate refresh in Settings
- [x] **Bidirectional cloud playlist editing + QQ sign-in UI** — create, rename and delete cloud playlists, add and remove tracks, and write changes back to NetEase immediately; paste a QQ Music cookie in Settings to extract `uin` and `qm_keyst` without editing `platform-auth.json` by hand
- [x] **Site-wide UI refresh** — unified hero sections, card and skeleton rhythm, and consistent spacing and hierarchy across library, queue and Settings, without translucent muddy backgrounds
- [x] **Tray menu rebuild** — custom monochrome icons instead of emoji, state-aware play/pause icons, one shared IPC path with the player, and mini mode separated from show/hide
- [x] **Artist / album detail pages** — artist pages with avatar, biography, popular tracks and albums; album pages with cover, release information and full track list; play-all and add-to-queue actions on both
- [x] **Dynamic theme** — cover colors write `--pal-*` variables used by the sidebar glow, playbar, lyrics background and spectrum; can be disabled in Settings
- [x] **Release test gate** — the tag-triggered release workflow includes a `test` job (syntax check + 31 node-only regression scripts), and all three platform builds plus publishing `need: test`; no package is produced when tests fail
- [x] **Source import parity** — user-variable forms (`@userVariables`, Guman extension), `updateAlert` notices and source priority ordering
- [x] **Word-level lyrics parity** — KRC, LRCX, YRC and QRC decoders, an optional TTML template and a sweep driven by real word timings
- [x] **Playback-engine parity** — dual-deck crossfade (equal-power, linear and S-curve), gapless handoff, offline beat analysis and AutoMix beat alignment
- [x] **Listening modes** — Relax, Focus, Drive and Pulse as incremental soundstage presets, with beat pulses and reduced-motion integration
- [x] **Optional media and extension capabilities** — encrypted-audio decoders (ncm / qmc / kwm / tm2 / tm6 / MP4-CENC), user-supplied FFmpeg faststart remuxing and a restricted local plugin host
- [x] **Code signing / notarization pipeline** — `electron-builder.config.js` dynamically enables Windows SHA256 + RFC3161 timestamp signing and macOS Developer ID + hardened runtime + notarization; builds degrade to unsigned when certificates are absent, and certificates never enter the repository
- [x] **In-app auto-update** — `electron-updater` plus GitHub Releases, with a prompt on launch after a new version is published
- [x] **Encrypted audio wired into the player** — drag ncm / qmc / mflac / mgg / kwm / tm2 / tm6 files into Local Music; they are decrypted to plain audio on import and stored in a content-addressed cache, with a decrypted badge, one-click cache cleanup and automatic rebuild from the source file if plaintext is lost
- [x] **More complete word-level lyric sources** — A2 enhanced LRC, NetEase YRC absolute timelines, automatic translation merging for KRC `[language:]` sections and Japanese Hepburn romaji (platform `romalrc` first, local transliteration as fallback)
- [ ] **Windows cloud signing** — integrate a cloud signing service and add the post-build CI signing step

---

## ❓ FAQ

<details>
<summary><b>Why do some tracks fail to play?</b></summary>

Some NetEase VIP tracks return an empty URL from `/song/url`. After importing a source, most tracks can resolve through it. When every source fails, the app summarizes the reason for each one.
</details>

<details>
<summary><b>What should I do when a source stops working?</b></summary>

Sources are maintained by third parties and can go offline. The app automatically skips a failing source and tries the next one. You can also disable a dead source or install a replacement under Settings → Custom Sources.
</details>

<details>
<summary><b>Why does the installer trigger SmartScreen?</b></summary>

The repository does not include a code-signing certificate, so default artifacts are unsigned. Click "More info → Run anyway" on Windows, or allow the app under System Settings → Privacy & Security on macOS. To show a verified publisher and remove the macOS Gatekeeper block, obtain certificates according to [docs/code-signing.md](docs/code-signing.md): macOS signs and notarizes automatically once the secrets are configured, while Windows needs a cloud signing service and a post-build CI signing step. Signing does not make SmartScreen warnings disappear immediately — a new certificate builds publisher reputation over several weeks of downloads, regardless of OV, IV or EV.
</details>

<details>
<summary><b>How much space does the cache use, and can I clear it?</b></summary>

Settings → Storage shows disk-cache usage (covers, fonts and API responses), provides one-click cleanup and supports a limit (256 MB / 512 MB / 1 GB / 2 GB / unlimited) that is enforced in the background. Cleanup **only removes the HTTP cache**; sign-in state, playlists, downloaded files and source configuration remain untouched.
</details>

<details>
<summary><b>The app crashes on launch or shows a black window</b></summary>

A small number of GPU drivers make Electron's GPU process crash repeatedly (`GPU process isn't usable` in the log). Start with `GUMAN_DISABLE_GPU=1` to run the GPU in-process; the UI and playback are unaffected.
</details>

<details>
<summary><b>Do I need a proxy?</b></summary>

Direct connections are the default, and **system proxy environment variables are intentionally ignored** so a broken local proxy cannot stall source loading. If your network requires a proxy for source APIs, set one under Settings → Network Proxy; it takes effect immediately.
</details>

<details>
<summary><b>Does local music survive a restart?</b></summary>

Favorites, playback history, search history and settings persist across sessions. Local music imports are currently session-scoped because of browser objectURL limitations, so they must be imported again after a restart.
</details>

<details>
<summary><b>How complete is word-level lyric support?</b></summary>

Kugou KRC, Kuwo LRCX, QQ Music YRC / QRC, A2 enhanced LRC (`[mm:ss.xx]<mm:ss.xx>text`) and TTML (with your own template) are supported. `[language:...]` sections inside KRC are split automatically and the later sections are merged as translations; NetEase YRC word tags are parsed as absolute milliseconds while QQ QRC stays relative. Kana lyric lines can enable Japanese romaji: the platform's `romalrc` is preferred, with local Hepburn transliteration as fallback (including sokuon, moraic n and yōon). **No TTML lyric library is bundled** — services such as `amll-ttml-db` must be deployed yourself, or you can enter an http(s) template containing `{id}` in Settings; otherwise no request is made. Plain LRC falls back to an even per-line fill; vendor variants without word timings silently fall back to LRC instead of leaving the lyrics panel blank.
</details>

<details>
<summary><b>Are encrypted-audio decryption and AutoMix supported?</b></summary>

Encrypted audio is wired into the player: ncm, qmc, mflac, mgg, kwm, tm2, tm6 and Qishui MP4 `cenc` can be dragged straight into Local Music, decrypted on import to `userData/decoded`, after which Range requests, seeking, the spectrum and AutoMix all operate on a plain audio file. The cache is keyed by source path + size + mtime, so editing the source rotates the entry; the per-file limit is 256 MB, and `cbcs` plus DRM are unsupported. Failed imports report a concrete reason (missing key, truncated file, unsupported version) instead of a generic error. AutoMix, offline beat analysis, crossfade and gapless handoff are implemented; crossfade defaults to `0` seconds and AutoMix is off until explicitly enabled in Settings.
</details>

<details>
<summary><b>Where is my data stored, and is it uploaded?</b></summary>

Settings, favorites, history, queue, local-library index and platform credentials stay in the local `userData` directory. Source requests are forwarded by the local backend and do not pass through a server operated by the project maintainers. The app has no account system of its own; sign-in uses NetEase's official APIs.
</details>

---

## Third-party acknowledgements

The following projects informed protocols, formats, algorithms or visual direction. Except for runtime and build dependencies, their code is not bundled directly with this repository; the related capabilities are independently implemented. If you use these projects in your own distribution, comply with their respective licenses.

| Project | Role in this project |
| --- | --- |
| [missuo/kumone](https://github.com/missuo/kumone) | Upstream project and product-direction reference |
| [youshen2/MeloX](https://github.com/youshen2/MeloX) | Playback engine, AutoMix, word-level lyrics and scrolling-motion reference |
| [mjhydri/BeatNet](https://github.com/mjhydri/BeatNet) | AutoMix beat-analysis model and parameter reference (not redistributed) |
| [dimitris-c/AudioStreaming](https://github.com/dimitris-c/AudioStreaming) | Streaming-playback design reference |
| [amll-dev/amll-ttml-db](https://github.com/amll-dev/amll-ttml-db) | TTML word-level lyric format reference (no lyric library bundled; bring your own template) |
| [WXRIW/Lyricify-Lyrics-Helper](https://github.com/WXRIW/Lyricify-Lyrics-Helper) | Lyric retrieval and KRC decoding reference |
| [sodahub-org/libresoda](https://github.com/sodahub-org/libresoda) · [guohuiyuan/music-lib](https://github.com/guohuiyuan/music-lib) | Encrypted-audio decryption algorithm reference |
| [Mintcolour/bodian-music-api](https://github.com/Mintcolour/bodian-music-api) | `lrcx` word-level lyric decoding reference |
| [XIaodou0416/Beans-Music](https://github.com/XIaodou0416/Beans-Music) | Platform data-model and error-type reference |
| [sodahub-org/sodam](https://github.com/sodahub-org/sodam) | Listening-mode icon and interaction reference |
| [lucide-icons/lucide](https://github.com/lucide-icons/lucide) | UI icon-style reference (icons are hand-drawn SVG) |
| [sparkle-project/Sparkle](https://github.com/sparkle-project/Sparkle) | macOS auto-update approach reference (the project uses `electron-updater`, not Sparkle) |
| [chthollyphile/folia-major](https://github.com/chthollyphile/folia-major) | Plugin capability interface and data-shape reference |
| [lyswhut/lx-music-mobile](https://github.com/lyswhut/lx-music-mobile) | Custom source-script protocol reference |
| [jiajia2222/Moumusic](https://github.com/jiajia2222/Moumusic) | Custom source import and JavaScriptCore host reference |
| [jayfunc/BetterLyrics](https://github.com/jayfunc/BetterLyrics) | Flowing background and lyric-highlight visual reference |
| [FFmpeg/FFmpeg](https://github.com/FFmpeg/FFmpeg) | MP4 remux parameter and approach reference (user supplies the binary) |

**Runtime and build dependencies:** [Electron](https://www.electronjs.org/) · [Express](https://expressjs.com/) · [NeteaseCloudMusicApi](https://github.com/Binaryify/NeteaseCloudMusicApi) · [electron-updater](https://github.com/electron-userland/electron-builder) · [opencc-js](https://github.com/nk2028/opencc-js) · [electron-builder](https://www.electron.build/) · [Playwright](https://playwright.dev/) · [@fontsource](https://fontsource.org/) (Anton / IBM Plex Sans / IBM Plex Mono / Noto Sans SC; see [NOTICE.txt](renderer/assets/fonts/NOTICE.txt) for the self-hosted font licenses)

---

## 🤝 Contributing

Issues and pull requests are welcome:

1. Fork → create a branch (`feat/xxx`) → commit;
2. For UI changes, include a passing `node scripts/ui-smoke.js` run or screenshots;
3. Do not commit any source scripts themselves (see the disclaimer below);
4. Before submitting, run at least `npm run check:syntax` and `npm run check:all`.

---

## ⚠️ Disclaimer

- The online library relies on **third-party unofficial NetEase APIs** and is intended for learning and research only. Follow the relevant platform terms of service and do not use it for commercial or infringing purposes.
- This project **does not distribute or bundle any source script**. Sources are imported by users and maintained by third parties; their availability and content are unrelated to this project.
- Music copyrights belong to their respective owners. Please support official releases.

## 📄 License

[MIT](LICENSE) © Guman Music

Font resources (Anton / IBM Plex Sans / IBM Plex Mono / Noto Sans SC) are self-hosted through [@fontsource](https://fontsource.org/) under their respective open-source licenses. See [NOTICE.txt](renderer/assets/fonts/NOTICE.txt).

<div align="center">

**If this project helps you, consider giving it a ⭐ Star**

</div>
