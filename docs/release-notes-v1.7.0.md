# 孤男音乐 v1.7.0 发布说明

> 主题：**把播放引擎补成可编排的 —— 交叉淡变 / 无缝衔接 / 节拍分析 / AutoMix / 听歌模式 + 加密音频解码 / 可选 FFmpeg / 插件宿主**

v1.6.0 解决了「音源导入可运维、逐字歌词按词走」；但播放链仍是单实例硬切：曲尾没有重叠窗口，`_fadeIn/_fadeOut` 只服务开播与睡眠定时，节拍、AutoMix、听歌模式全部为零，加密音频、FFmpeg 重排与插件系统也没有落点。

本版按 B1–B11 把这条线一次补齐。所有算法都做成**纯函数 + 独立 node 门禁**，播放器只负责调度；渲染层不新增运行时依赖，服务端不新增 npm 包。

---

## 一、新增

### 1. 交叉淡变（B1–B2）

| 项 | 行为 |
|---|---|
| 时长 | `0.25s – 12s`，且不超过当前曲目时长的一半 |
| 曲线 | `equalPower`（默认）/ `linear` / `sCurve` |
| 默认值 | `crossfadeSec = 0`，**保持 v1.6.0 的硬切行为** |
| 双实例 | 下一首预载到备用 `Audio`，两路 `GainNode` 同时调度 `setValueCurveAtTime` |
| 兜底 | 备用 deck 未 `canplay` 或调度失败时回落 `_hardCut()`，不产生二次错误 |
| 释放 | 淡变结束对旧 deck `pause()` → `removeAttribute('src')` → `load()`，清空缓冲 |

`this.audio` 在淡变开始瞬间即指向新 deck，`app.js` 里所有 `player.audio.paused / currentTime / analyser` 读取的始终是活跃实例；备用 deck 的 `ended` 由活跃性守卫拦截，不会误触 `next()`。

### 2. 无缝衔接（B2）

`gaplessAlign` 默认开启：切歌前把下一首预载进备用 deck，曲间不再等首包。交叉淡变关闭时同样生效；预载失败直接走原切歌路径，不弹二次错误。

### 3. 节拍分析与缓存（B3–B4）

- 离线分析：`fetch` 音频 → `OfflineAudioContext(1, frames, 8000)` 解码 → 单声道 RMS 包络 → 拍点检测 → BPM 估计。
- 缓存按曲目 id 存 `localStorage`，TTL 30 天；`onsets` 最多保留 64 个。
- 输入上限：180 秒 / 4 MB，超限直接放弃分析，不影响播放。
- `beatAnalysis` 默认开启；关闭后不再自动分析，已有缓存仍可读。

### 4. AutoMix 拍点对齐（B5）

- `automix` 默认关闭，且仅在 `crossfadeSec > 0` 时可用；设置页在关闭交叉淡变时把该项置灰并说明原因。
- 读取当前曲与下一首的节拍缓存，把淡变起点对齐到拍点；尾部至少保留 `1.5s`。
- 入场点最大偏移 `0.35s`，超过则放弃对齐，宁可不齐也不硬拽。
- 节拍可信度低于 `0.35`（`automixMinConfidence`）或没有缓存时，**静默回落普通交叉淡变**，不禁用切歌。

### 5. 听歌模式（B6）

| 模式 | 性格 |
|---|---|
| `off` | 关闭，保持用户当前参数 |
| `relax` 舒缓 | 低音 +0.8dB，轻微收窄，慢速光晕 |
| `focus` 专注 | 低音 -0.6dB，中性声场，光晕最弱 |
| `drive` 驾驶 | 低音 +1.2dB，轻微加宽，中速脉冲 |
| `pulse` 律动 | 低音 +1.5dB，加宽，拍点脉冲最强 |

模式以用户当前 `fxWidth / fxReverb` 为底做**增量**，不覆盖手动值；输出全部夹紧到安全范围。`prefers-reduced-motion: reduce` 或关闭动画时 `pulse` 恒为 0，仅保留静态光晕。切换模式不重建音频链，也不打断播放。

### 6. 加密音频解码（B7–B9，服务端库）

| 格式 | 状态 |
|---|---|
| 网易云 `.ncm` | 支持（`CTENFDAM` 魔数 + AES-128-ECB 元信息 + keyBox 循环 XOR） |
| QQ 音乐 `.qmc` | 支持（静态掩码 / Map / RC4 / EncV2 两级 TEA） |
| 酷我 `.kwm` | 支持（可核对表驱动） |
| `.tm2` / `.tm6` | 支持（仅扩展名明确时启用，无魔数不自动嗅探） |
| 汽水 MP4 `cenc` | 支持（AES-128-CTR，多 `mdat`、`senc` IV / subsample） |
| 汽水 MP4 `cbcs` | **明确不支持**，返回 `unsupported-cbcs` |

所有解码器都是纯函数：不落盘、不写日志、不修改输入 `Buffer`；截断/越界输入返回 `{ ok: false, reason }`，不抛未捕获异常。

### 7. 可选 FFmpeg / MP4 重排（B10）

- 只做一件事：把「能播放但无法 seek」的 MP4 重排为 `faststart`。
- 参数固定 `-c copy -movflags +faststart`，**不含任何转码 flag**。
- 二进制由用户自备：优先 `GUMAN_FFMPEG`，其次设置页 `ffmpegPath`；都未配置时只显示「未配置」，播放链路完全不受影响。
- 默认关闭；关闭时 API 直接返回 `{ ok: false, reason: 'disabled' }`，不启动子进程。
- 输出先写 `.part`，成功后原子改名；失败清理；5 分钟超时 `kill()`。

### 8. 插件宿主（B11）

- 能力白名单：`onTrackChange` / `getLyric` / `notify` / `setVar`；白名单外不注入 `require`、`process`、`fs`、网络、`child_process`。
- 每个插件独立 `vm` 上下文，`setTimeout` 由宿主代理并在卸载时全部清理。
- 单个回调抛错只禁用该插件，不影响其它插件与主进程。
- 代码上限 256KB，`id` 必须匹配 `^[a-z0-9_-]{1,32}$`。
- 默认关闭（`pluginsEnabled: false`），关闭时 `loadPlugin` 返回 `{ ok: false, reason: 'disabled' }`。
- 管理 UI 全部使用 `textContent` 渲染，不使用 `innerHTML`；不提供在线商店、不自动下载。

---

## 二、改进

- **设置页**：新增「交叉淡变 / 无缝衔接 / 节拍分析 / AutoMix / 听歌模式 / FFmpeg / 插件」分组；AutoMix 在关闭交叉淡变时自动置灰，插件与 FFmpeg 未启用时不产生任何后台进程。
- **播放条**：`AUTO MIX` 徽标只在 AutoMix 实际生效时出现，点击可直接关闭，避免用户误以为默认开启。
- **图标**：按现有 24×24、`stroke-width: 1.6`、圆头描边风格补 `moon / focus / road / heartbeat` 四个 sprite，不直接搬第三方资源文件。
- **i18n**：新增设置项、模式名、错误提示的中英文词条，语言切换后状态即时刷新。
- **门禁**：`check-all` 从 20 个脚本扩到 **31 个**，新增 11 个 B 线脚本；`ci-gate-check` 的 node-only 白名单同步扩到 **64 项**，确保新脚本真的被聚合执行。
- **测试**：`check:syntax` 覆盖 **110 个 JS 文件**；`ui-smoke` 修正为 **72 项**（此前文档误写 74）。

---

## 三、边界与已知限制

1. **加密音频目前是「库能力」，不是「播放能力」。** `server/decrypt/index.js` 的 `decodeAudioBuffer(buf, hint)` 只有 node 单测覆盖，**没有接到 IPC、HTTP 路由或播放器**；界面里也没有「导入加密音频」入口。因此本版不能声称「加密音频可直接播放」。接线需要单独的下载/导入链路与格式验收，留待后续版本。
2. **不是全格式兼容。** 只声明上表列出的容器；`cbcs`、Widevine、FairPlay 等 DRM 一律不支持，也不在路线图内。
3. **不做实时节拍检测。** 只有离线分析 + 缓存；首次播放一首新歌时 AutoMix 可能尚无缓存，此时按普通交叉淡变处理。
4. **AutoMix 依赖可信节拍。** 可信度低于 `0.35`、拍点少于 4 个或缓存过期时，静默回落普通淡变，不保证每首歌都「踩点」。
5. **FFmpeg 不转码。** 只做 `-c copy` 重排；源文件编码不受支持时 FFmpeg 自己会失败，本项目不负责转码，也不会自动下载二进制。
6. **插件宿主不是安全沙箱。** `vm` 只能隔离全局变量，不能阻止 CPU/内存耗尽；只应加载可信的本地插件，不提供在线市场与远程安装。
7. **听歌模式是音效增量，不是独立解码链。** 它叠加在现有 `FX_SCENES` 与用户手动参数之上，不会改变曲目本身的声道布局。
8. **加密格式的常量来自可核对来源**（`ncm-decrypt@0.0.4`、`unlock-music@1.10.3`），并用 SHA-256 钉死；但厂商私有变体仍可能解析失败，失败时返回 `unsupported-*`，不会产出损坏文件。

---

## 四、验证

| 项目 | 结果 |
|---|---|
| `npm run check:syntax` | 110 个 JS 文件全部通过 |
| `npm run check:all` | 31/31 脚本通过，0 失败 |
| `crossfade-check` | 47 项 |
| `crossfade-wiring-check` | 36 项 |
| `beat-check` | 23 项 |
| `beat-cache-check` | 21 项 |
| `automix-check` | 31 项 |
| `listening-modes-check` | 42 项 |
| `ncm-check` | 51 项 |
| `mp4-cenc-check` | 40 项 |
| `qmc-check` | 55 项 |
| `ffmpeg-check` | 37 项 |
| `plugins-check` | 57 项 |
| 本版新增断言 | **440 项** |
| `ci-gate-check` | 64 项 |

---

## 五、变更文件

| 文件 | 变更 |
|---|---|
| `renderer/js/crossfade.js` | **新增**：等功率 / 线性 / S 曲线、淡变窗口与曲线表 |
| `renderer/js/beat.js` | **新增**：RMS 包络、onset 强度、拍点检测、BPM 估计、拍点网格 |
| `renderer/js/beat-cache.js` | **新增**：30 天 TTL、损坏 JSON 兜底、`prune` |
| `renderer/js/beat-analyzer.js` | **新增**：`fetch` → `OfflineAudioContext(8kHz)` → 单声道分析 |
| `renderer/js/automix.js` | **新增**：拍点对齐、偏移上限、`mixDecision` 三分支 |
| `renderer/js/listening-modes.js` | **新增**：五种模式、增量参数、`pulseAt` 节拍脉冲 |
| `renderer/js/player.js` | 双 deck、交叉淡变调度、无缝衔接、活跃性守卫、AutoMix 接线 |
| `renderer/js/app.js`、`renderer/js/visualizer.js` | 听歌模式与节拍脉冲消费 |
| `renderer/js/settings.js`、`renderer/js/api.js`、`renderer/js/store.js` | 新设置项、FFmpeg 探测/重排、插件管理 |
| `renderer/js/plugins-ui.js` | **新增**：插件列表与卸载 UI（`textContent`） |
| `renderer/index.html`、`renderer/styles.css` | AutoMix 徽标、四个 sprite 图标、设置分组样式 |
| `server/decrypt/ncm.js`、`qmc.js`、`kwm.js`、`tm2.js`、`mp4-cenc.js`、`tea.js`、`sniff.js`、`index.js` | **新增**：加密音频解码分派 |
| `server/decrypt/tables/*.json` | **新增**：带 `source` 的可核对表 |
| `server/ffmpeg.js` | **新增**：探测、超时、`.part` 原子改名、路径校验 |
| `server/plugins.js` | **新增**：能力白名单、`vm` 上下文、定时器清理 |
| `server/index.js` | 新增 decrypt / ffmpeg / plugins 路由 |
| `scripts/*-check.js` | 新增 11 个门禁脚本，聚合 20 → 31 |
| `scripts/check-all.js`、`scripts/ci-gate-check.js`、`scripts/ui-smoke.js` | 门禁清单与计数同步 |
| `README.md`、`README_EN.md`、`package.json` | 版本 1.7.0、能力边界、测试清单 |
