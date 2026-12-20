# 播放引擎与高风险能力对齐计划（B 线 · B1–B12）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在不破坏现有单实例播放链路的前提下，补齐交叉淡变、节拍分析、AutoMix、听歌模式、加密音频解密、可选 FFmpeg 重排与插件系统，并保持全部核心逻辑可 node-only 单测。

**Architecture:** B1–B6 只改渲染层：新增纯函数模块（`crossfade.js`、`beat.js`、`beat-cache.js`、`automix.js`、`listening-modes.js`），由 `player.js`、`app.js`、`settings.js` 调用。B7–B11 只改主进程/服务端：新增 `server/decrypt/*`、`server/ffmpeg.js`、`server/plugins.js`，渲染层只经 IPC/API 消费结果。每个任务配一个 `scripts/*-check.js`，不把算法写进 `app.js`。

**Tech Stack:** Electron 44、原生 ESM 渲染层、Web Audio API（`MediaElementSource`、`GainNode`、`setValueCurveAtTime`、`OfflineAudioContext`）、Node 24（`crypto`、`vm`、`child_process`）、Express、现有 `scripts/check-all.js` 门禁体系。不新增 npm 运行时依赖；FFmpeg 为用户自备可选二进制。

---

## 前置事实（实现时不得违反）

1. `renderer/js/player.js` 目前只有**一个** `new Audio()`（约 25 行），全仓有 20 多处直接读 `player.audio.paused / currentTime / analyser`。双实例改造后 **`this.audio` 必须恒指向当前活跃实例**，否则 `app.js` 现有调用会读到后台 deck。
2. 现有音频链在 `_ensureCtx()`（约 169–254 行）：`source → bassNode(lowshelf 160Hz) → 10×EQ peaking → M/S 宽度 → dry/wet convolver → compressor → analyser → gain → destination`。双实例只允许在 `source → deckGain` 这一段分叉，之后必须汇入同一条 FX 总线。
3. `_fadeIn(280ms)` / `_fadeOut(3000ms)`（约 619 / 628 行）只作用于主 gain，是开播淡入与睡眠淡出，**不是交叉淡变**，不得复用为 B2 的实现。
4. `_schedulePrefetch`（约 572 行）延迟 3s，`_doPrefetch`（约 593 行）预拉 `Range: bytes=0-1572863`；`_onEnded`（约 639 行）直接 `next()`，没有重叠区。B2 必须自己建立重叠窗口，不能假设预取已经解码完成。
5. `renderer/js/store.js` 现有 `fxScene/fxWidth/fxReverb/prefetchNext/karaokeLyric/ttmlEnabled/ttmlTemplate`，**没有** `crossfade*/gapless*/automix/beatAnalysis/ffmpegRemux/listeningMode/pluginsEnabled`，全部由本计划新增，并给安全默认值。
6. `renderer/js/visualizer.js` 导出 `createVisualizer(canvas, analyser)`，内部维护 0..1 的 `smoothEnergy`；B6 的 pulse 只能消费这个值或 `beat.js` 的输出，不得再建第二个 AnalyserNode。
7. `renderer/index.html` 的 sprite 没有 `moon/focus/road/heartbeat`。B6 需要按现有 24×24、`stroke-width:1.6`、`stroke-linecap:round` 风格补 4 个 `<symbol>`，不直接搬 sodam 的资源文件。
8. `server/source-manager.js` 的 `runScript()`（约 712 行）已经支持 `varSpecs/userValues/timers/disposed`；B11 复用这套生命周期，不另起一套脚本宿主。
9. 全仓 `ffmpeg/ffprobe` 零命中。B10 是**从零新增的可选能力**，默认关闭，找不到二进制时只能显示「未配置」，不得抛错阻塞启动。
10. `vm` 不是安全边界。B11 只做能力白名单与生命周期管理，文档中不得宣称「安全沙箱」。

## 任务依赖

```
B1 → B2
B3 → B4 → B5 → B6
B7 独立   B8 独立   B9 独立（需可核对映射表）
B10 独立  B11 独立
B12 收尾（依赖 B1–B11）
```

硬约束只有三条：

- B2 依赖 B1 的曲线与窗口纯函数，先让曲线单测通过再改播放器。
- B5 依赖 B3/B4；没有可用的 BPM/拍点时必须回落普通交叉淡变。
- B7/B9 的常量必须来自可核对来源，不允许凭记忆生成映射表。

其余任务彼此独立，可任意顺序执行；每个任务结束都必须能单独 `git commit`，且 `node scripts/check-syntax.js` 通过。

---

## B1 · 等功率交叉曲线

**Files:** `renderer/js/crossfade.js`（新建）、`scripts/crossfade-check.js`（新建）

**接口**

```js
curveGains(t, curve)                    -> { out, in }
normalizeFade(sec, duration)            -> number
fadeWindow(duration, fadeSec)           -> { start, end, length }
fadeProgress(cur, win)                  -> number
shouldStartFade(cur, win, lead)         -> boolean
curveTable(curve, points)               -> Float32Array
```

**常量**

```js
const CURVES = ['equalPower', 'linear', 'sCurve'];
const MIN_FADE = 0.25;
const MAX_FADE = 12;
```

**行为**

- `t` 先夹紧到 `0..1`；`NaN` 视为 0，`Infinity` 夹到端点，负数归 0。
- `equalPower`：`out = cos(t·π/2)`、`in = sin(t·π/2)`，全程 `out² + in² = 1`。
- `linear`：`out = 1 - t`、`in = t`。
- `sCurve`：`s = t·t·(3 - 2t)`，再按 `equalPower` 求值，保证端点与中点性质。
- `normalizeFade(sec, duration)`：非有限值归 0；夹到 `MIN_FADE..MAX_FADE`；且不超过 `duration / 2`（`normalizeFade(6, 8) === 4`）。
- `fadeWindow(duration, fadeSec)`：返回 `{ start: duration - fade, end: duration, length: fade }`；`duration <= 0` 时返回全 0 窗口。
- `fadeProgress(cur, win)`：`length <= 0` 返回 1；`cur <= start` 返回 0；`cur >= end` 返回 1。
- `shouldStartFade(cur, win, lead)`：`cur >= start - max(0, lead)`，用于提前一个调度周期启动。
- `curveTable(curve, points)`：返回 `Float32Array(points * 2)`，交替写 `out/in`，供 `setValueCurveAtTime` 直接使用；`points < 2` 时按 2 处理。

**Step 1 · 写失败测试**

```js
'use strict';
const cf = require('../renderer/js/crossfade');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

for (const curve of cf.CURVES) {
  const a = cf.curveGains(0, curve);
  const b = cf.curveGains(1, curve);
  ok(`${curve} 起点全出`, near(a.out, 1) && near(a.in, 0));
  ok(`${curve} 终点全入`, near(b.out, 0) && near(b.in, 1));
  let mono = true;
  let power = true;
  let prev = 1;
  for (let i = 0; i <= 100; i++) {
    const g = cf.curveGains(i / 100, curve);
    if (g.out > prev + 1e-6) mono = false;
    prev = g.out;
    if (!near(g.out * g.out + g.in * g.in, 1, 1e-5)) power = false;
  }
  ok(`${curve} out 单调不增`, mono);
  ok(`${curve} 功率守恒`, power);
  const mid = cf.curveGains(0.5, curve);
  ok(`${curve} 中点`, near(mid.out, Math.SQRT1_2, 1e-6) && near(mid.in, Math.SQRT1_2, 1e-6));
}

ok('NaN 归 0', near(cf.curveGains(NaN, 'equalPower').out, 1));
ok('Infinity 夹到终点', near(cf.curveGains(Infinity, 'equalPower').in, 1));
ok('负数夹到起点', near(cf.curveGains(-3, 'linear').out, 1));
ok('未知曲线回落 equalPower', near(cf.curveGains(0.5, 'nope').out, Math.SQRT1_2));

ok('normalizeFade 夹上限', cf.normalizeFade(99, 60) === cf.MAX_FADE);
ok('normalizeFade 夹下限', cf.normalizeFade(0.01, 60) === cf.MIN_FADE);
ok('normalizeFade 不超过半曲', cf.normalizeFade(6, 8) === 4);
ok('normalizeFade 非有限归 0', cf.normalizeFade(NaN, 60) === 0);
ok('normalizeFade 时长为 0 归 0', cf.normalizeFade(6, 0) === 0);

const win = cf.fadeWindow(200, 6);
ok('窗口起点', win.start === 194 && win.end === 200 && win.length === 6);
ok('窗口进度 0/0.5/1', cf.fadeProgress(194, win) === 0 && near(cf.fadeProgress(197, win), 0.5) && cf.fadeProgress(200, win) === 1);
ok('窗口前进度 0', cf.fadeProgress(10, win) === 0);
ok('零长窗口进度 1', cf.fadeProgress(10, cf.fadeWindow(0, 0)) === 1);
ok('提前启动', cf.shouldStartFade(193.6, win, 1) === true && cf.shouldStartFade(192, win, 1) === false);

const table = cf.curveTable('equalPower', 5);
ok('曲线表长度', table.length === 10);
ok('曲线表端点', near(table[0], 1) && near(table[9], 1));
ok('曲线表两点下限', cf.curveTable('linear', 0).length === 4);

console.log(`\n${fail ? '✗' : '✓'} crossfade：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
```

**Step 2 · 运行确认失败**

```
node scripts/crossfade-check.js
# 期望：Cannot find module '../renderer/js/crossfade'
```

**Step 3 · 最小实现** `renderer/js/crossfade.js`

```js
export const CURVES = ['equalPower', 'linear', 'sCurve'];
export const MIN_FADE = 0.25;
export const MAX_FADE = 12;

function clamp01(t) {
  if (!Number.isFinite(t)) return t === Infinity ? 1 : 0;
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

function shape(t, curve) {
  if (curve === 'linear') return t;
  if (curve === 'sCurve') return t * t * (3 - 2 * t);
  return t;
}

export function curveGains(t, curve) {
  const x = shape(clamp01(t), CURVES.includes(curve) ? curve : 'equalPower');
  const angle = (x * Math.PI) / 2;
  return { out: Math.cos(angle), in: Math.sin(angle) };
}

export function normalizeFade(sec, duration) {
  if (!Number.isFinite(sec) || sec <= 0) return 0;
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  return Math.min(MAX_FADE, Math.max(MIN_FADE, sec), duration / 2);
}

export function fadeWindow(duration, fadeSec) {
  const length = normalizeFade(fadeSec, duration);
  if (!length) return { start: 0, end: 0, length: 0 };
  return { start: duration - length, end: duration, length };
}

export function fadeProgress(cur, win) {
  if (!win || win.length <= 0) return 1;
  if (!Number.isFinite(cur) || cur <= win.start) return 0;
  if (cur >= win.end) return 1;
  return (cur - win.start) / win.length;
}

export function shouldStartFade(cur, win, lead) {
  if (!win || win.length <= 0) return false;
  return Number.isFinite(cur) && cur >= win.start - Math.max(0, Number(lead) || 0);
}

export function curveTable(curve, points) {
  const n = Math.max(2, Math.floor(Number(points) || 2));
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const g = curveGains(i / (n - 1), curve);
    out[i * 2] = g.out;
    out[i * 2 + 1] = g.in;
  }
  return out;
}
```

**Step 4 · 运行通过**

```
node scripts/crossfade-check.js
node scripts/check-syntax.js
```

**Step 5 · 提交**

```
git add renderer/js/crossfade.js scripts/crossfade-check.js
git commit -m "feat(player): 等功率交叉曲线与淡变窗口纯函数"
```

---

## B2 · 双实例播放与交叉淡变

**Files:** `renderer/js/player.js`、`renderer/js/store.js`、`renderer/js/settings.js`、`renderer/index.html`（可选提示）、`scripts/crossfade-wiring-check.js`（新建）

**目标链路**

```
deckA: Audio → MediaElementSource → deckGainA ┐
deckB: Audio → MediaElementSource → deckGainB ┴→ bus → bass → EQ×10 → width
                                                    → convolver dry/wet → compressor
                                                    → analyser → masterGain → destination
```

`deckGain` 只承担交叉权重，`masterGain` 继续承担开播淡入与睡眠淡出；两者不得混用。

**新增设置**

```js
crossfadeSec: 0,
crossfadeCurve: 'equalPower',
gaplessAlign: true,
```

`crossfadeSec` 允许 `0..12`，`0` 表示完全沿用现有硬切行为。设置页只在「播放」分组加一个 0–12 秒滑杆与曲线下拉，不新增独立页面。

**播放器新增内部成员**

```js
this.decks = { A: null, B: null };
this.deck = 'A';
this.crossfade = null;   // { from, to, timer, startedAt }
this._prefetchToken = 0;
```

**必须实现的方法**

- `_initDeck(name)`：创建 `Audio`、`createMediaElementSource`、`deckGain`，接上 `bus`；设置 `preload='auto'`、`crossOrigin='anonymous'`（与现有 audio 一致）。
- `_loadInto(deck, track, autoplay)`：只给目标 deck 赋 `src`，返回可等待的 `loadedmetadata/canplay` Promise；`token` 变化时放弃。
- `_startCrossfade(prev, next, fadeSec, curve)`：先确认 `next` 已 `canplay`，再同时调度两个 `gain.setValueCurveAtTime`；任一 deck 尚未 ready 则回落 `_hardCut()`。
- `_runFade(fadeSec, curve, fromGain, toGain)`：使用 `curveTable(curve, 64)`；`toGain` 从 0 起、`fromGain` 从当前值起，触发后立即把 `this.audio` 指向新 deck。
- `_finishFade()`：淡变结束后对旧 deck `pause()`、`removeAttribute('src')`、`load()` 释放缓冲；清空 `crossfade`，把 `deck` 固定到新实例。
- `_abortCrossfade()`：取消定时器、把两路 gain 归位（活跃 1、备用 0），保留当前可播 deck。
- `_hardCut(track, autoplay)`：`crossfadeSec <= 0` 或加载失败时走原逻辑，保证行为与 v1.6.0 完全一致。

**事件隔离（最容易出错的地方）**

每个 deck 的 `ended / timeupdate / error / loadedmetadata / canplay` 回调首行必须是：

```js
if (this.decks[this.deck] !== deck) return;
```

唯一例外是 `error`：备用 deck 在淡变前报错 → `_abortCrossfade()` 并回落到 `_hardCut()`；活跃 deck 报错仍走现有 `_onError`。

**播放控制**

- `play/pause/seek/volume` 继续只操作 `this.audio`（活跃实例），不广播到两路。
- `next()` 在 `crossfadeSec > 0` 时先预载下一首到备用 deck；预载失败立即 `next()` 的原路径，不弹二次错误。
- 用户手动 `prev/next`、切换歌单、退出迷你模式时，先 `_abortCrossfade()` 再执行原逻辑，避免两首歌同时响。
- 睡眠定时器结束时仍只走 `_fadeOut(3000ms)`，不允许与交叉淡变叠加；若正在交叉淡变，先 abort。

**门禁脚本** `scripts/crossfade-wiring-check.js`（node 里没有 `Audio`，只做源码结构断言）

至少断言 15 条：

1. 文件存在且导出 `Player`。
2. `_initDeck` 出现两次调用（A/B）。
3. `createMediaElementSource` 只在 `_initDeck` 内出现。
4. `this.decks` 同时含 `A` 与 `B`。
5. `this.audio` 在 `_runFade` 中被重新赋值。
6. `setValueCurveAtTime` 至少出现两次。
7. `curveTable(` 被引用。
8. `_abortCrossfade` 在 `next/prev/setQueue` 路径被调用。
9. `_finishFade` 含 `removeAttribute('src')`。
10. `_finishFade` 含 `.load()`。
11. `crossfadeSec` 在 store 默认值中存在且为 0。
12. `crossfadeCurve` 默认 `equalPower`。
13. `gaplessAlign` 默认 `true`。
14. 每个 deck 事件回调含 `this.decks[this.deck] !== deck` 守卫（按出现次数 ≥ 4）。
15. `_fadeOut` 与 `_fadeIn` 未被交叉淡变代码改写（保留睡眠淡出语义）。

**验证**

```
node scripts/crossfade-check.js
node scripts/crossfade-wiring-check.js
node scripts/check-syntax.js
```

手工验收（必须做）：

- `crossfadeSec=0`：行为与发版前一致，`ended` 后立即切歌。
- `crossfadeSec=4`：下一首在结束前 4 秒进入，音量互补，无爆音。
- 淡变中连点 `next` 三次：只保留最后一首，无叠音。
- 淡变中拖进度条：当前活跃 deck 正常 seek。
- 睡眠定时器与交叉淡变同时触发：先 abort，再睡眠淡出。

**提交**

```
git add renderer/js/player.js renderer/js/store.js renderer/js/settings.js renderer/index.html scripts/crossfade-wiring-check.js
git commit -m "feat(player): 双实例交叉淡变与无缝衔接"
```

---

## B3 · 节拍分析纯函数

**Files:** `renderer/js/beat.js`（新建）、`scripts/beat-check.js`（新建）

**接口**

```js
energyEnvelope(samples, sampleRate, hopSec)        -> Float32Array
onsetStrength(envelope)                            -> Float32Array
detectOnsets(strength, hopSec, opts)               -> number[]
estimateBpm(onsets, duration)                      -> { bpm, confidence }
beatGrid(anchor, bpm, duration)                    -> number[]
nearestBeat(cur, grid)                             -> number | null
```

**行为**

- `energyEnvelope`：按 `hopSec` 分帧求 RMS，空输入返回空数组；`sampleRate <= 0` 返回空数组。
- `onsetStrength`：正半波差分 `max(0, e[i] - e[i-1])`，首帧为 0。
- `detectOnsets`：局部均值 + `k·标准差` 阈值，默认 `k=1.4`、最小间隔 `0.12s`；返回秒数，升序。
- `estimateBpm`：把拍点间隔折算到 `60..200 BPM` 范围（半/倍频折叠），取中位数；少于 4 个拍点返回 `{ bpm: 0, confidence: 0 }`；confidence 为落入中位数 ±8% 的比例。
- `beatGrid`：从 `anchor` 起每 `60/bpm` 秒一个拍点，直到 `duration`；`bpm <= 0` 返回 `[]`。
- `nearestBeat`：二分找最近拍点；空网格返回 `null`。

**测试信号**

- 全零 10 秒 → 包络全 0、无 onset、BPM 0。
- 常数 0.5 10 秒 → onset 全 0（差分无变化）。
- 合成 120 BPM 点击（每 0.5 秒一个 30ms 脉冲）→ `estimateBpm` 在 `118..122`。
- 合成 300 BPM 点击 → 折叠到 `150` 附近（`60..200` 内）。
- 单拍点、空数组、NaN 输入 → 不抛错。

约 24 条断言；测试里不要 `require` 任何浏览器 API。

**实现顺序**

1. 先写 `scripts/beat-check.js`，运行确认 `Cannot find module`。
2. 写 `renderer/js/beat.js`，只做纯计算，不读 DOM、不读 `AudioContext`。
3. 通过后提交。

**提交**

```
git add renderer/js/beat.js scripts/beat-check.js
git commit -m "feat(beat): 能量包络、拍点检测与 BPM 估计"
```

---

## B4 · 节拍缓存与离线分析

**Files:** `renderer/js/beat-cache.js`（新建）、`renderer/js/beat-analyzer.js`（新建）、`renderer/js/store.js`、`renderer/js/app.js`、`scripts/beat-cache-check.js`（新建）

**职责拆分**

- `beat-cache.js`：纯函数 + 注入 `storage`（默认 `localStorage`），可 node 单测。
- `beat-analyzer.js`：渲染层编排，`fetch` 音频 → `OfflineAudioContext(1, frames, 8000)` 解码 → 取单声道 → `beat.js`。

**缓存接口**

```js
makeKey(platform, id)                 -> 'beat:v1:<platform>:<id>'
readBeat(storage, key, now)           -> BeatData | null
writeBeat(storage, key, data, now)    -> boolean
pruneBeats(storage, now)              -> number
```

`BeatData = { bpm, confidence, anchor, duration, onsets, at }`，`onsets` 最多 64 个，TTL 30 天。读取时校验 `bpm` 有限、`onsets` 是数组、`at` 在 TTL 内；损坏数据直接删除并返回 `null`。

**分析流程**

1. 命中缓存 → 直接返回，不发请求。
2. 未命中 → 用现有音频 URL 发 `Range: bytes=0-4194303`（最多 4MB）拉取。
3. `decodeAudioData` 失败（格式不支持/跨域）→ 返回 `{ ok: false, reason }`，不抛到 UI。
4. 下采样到 8kHz 单声道，帧长 1024、hop 256；超过 180 秒只分析前 180 秒。
5. 结果写缓存；同一 `key` 的并发请求用 `Map<key, Promise>` 去重。

**设置**：`beatAnalysis: true`。关闭后不自动分析，但已缓存数据仍可读。

**测试**（约 18 条）：键格式、TTL 边界（第 30 天仍有效、第 31 天失效）、损坏 JSON、`onsets` 截断到 64、`prune` 返回删除数、注入 storage 抛错时不崩溃。

**提交**

```
git add renderer/js/beat-cache.js renderer/js/beat-analyzer.js renderer/js/store.js renderer/js/app.js scripts/beat-cache-check.js
git commit -m "feat(beat): 节拍结果缓存与离线分析编排"
```

---

## B5 · AutoMix 编排

**Files:** `renderer/js/automix.js`（新建）、`renderer/js/player.js`、`renderer/js/store.js`、`renderer/js/settings.js`、`renderer/js/app.js`、`scripts/automix-check.js`（新建）

**接口**

```js
planMix({ duration, grid, fadeSec, minFade, entryGrid, exitGrid }) -> MixPlan | null
alignExit(cur, grid, fadeSec, minTail)   -> number | null
alignEntry(cur, grid, minLead)           -> number | null
mixDecision(plan, cur, hasNext)          -> 'wait' | 'start' | 'hard'
```

`MixPlan = { startAt, fadeSec, exitBeat, entryBeat, aligned }`。

**行为**

- 无 `grid` 或 `grid.length < 2` → `planMix` 返回 `null`，调用方必须回落 `crossfadeSec` 普通交叉，**不能**报错或禁用切歌。
- `bpm` 不可信（`confidence < 0.35`）→ 同样回落普通交叉。
- `aligned=true` 时 `startAt` 必须落在拍点上，且尾部至少保留 `minTail=1.5s`。
- 淡变时长夹到 `[minFade, fadeSec]`，再受 `normalizeFade` 约束；AutoMix 不允许超过 12 秒。
- `alignEntry` 只允许把下一首起点前移/后移到最近拍点，最大偏移 `0.35s`；超过则返回 `null`，宁可不齐也不硬拽。
- `mixDecision`：`cur < startAt` → `wait`；`cur < startAt + 0.25` → `start`；否则 `hard`（说明调度已经错过窗口，直接硬切避免拖尾）。

**设置**

```js
automix: false,
automixMinConfidence: 0.35,
```

默认关闭。开启后仅在 `crossfadeSec > 0` 时生效；`crossfadeSec=0` 时设置页把 AutoMix 置灰并给出说明。

**UI**

- 播放器右上角加 `AUTO MIX` 徽章，仅在本次切歌实际使用节拍对齐时显示 6 秒。
- 徽章可点击，点击即 `automix=false` 并立即回落普通交叉（当场可关）。
- 不新增独立页面，不写宣传文案。

**测试**（约 16 条）

- 空网格/单拍点 → `null`。
- 低 confidence → `null`。
- 120 BPM、200 秒、`fadeSec=6` → `startAt` 落在拍点，且 `200 - startAt >= 1.5`。
- 曲长小于 `fadeSec*2` → 淡变被压到 `duration/2`。
- `mixDecision` 三分支各一条。
- `alignEntry` 偏移上限 0.35s，超出返回 `null`。
- `planMix` 对 `NaN/Infinity` 输入不抛错。

**提交**

```
git add renderer/js/automix.js renderer/js/player.js renderer/js/store.js renderer/js/settings.js renderer/js/app.js scripts/automix-check.js
git commit -m "feat(automix): 拍点对齐的交叉淡变编排"
```

---

## B6 · 听歌模式

**Files:** `renderer/js/listening-modes.js`（新建）、`renderer/index.html`、`renderer/styles.css`、`renderer/js/settings.js`、`renderer/js/app.js`、`renderer/js/visualizer.js`、`scripts/listening-modes-check.js`（新建）

**模式**

```js
export const MODES = {
  off:   { label: '关闭', icon: null,     bass: 0,   width: 0,    pulse: 0,   glow: 0 },
  relax: { label: '舒缓', icon: 'i-moon', bass: 0.8, width: -0.1, pulse: 0.15, glow: 0.25 },
  focus: { label: '专注', icon: 'i-focus', bass: -0.6, width: 0,   pulse: 0,    glow: 0.1 },
  drive: { label: '驾驶', icon: 'i-road', bass: 1.2, width: 0.15,  pulse: 0.35, glow: 0.3 },
  pulse: { label: '律动', icon: 'i-heartbeat', bass: 1.5, width: 0.2, pulse: 0.8, glow: 0.45 },
};
```

**接口**

```js
modeParams(modeKey, energy, base)  -> { bass, width, pulse, glow }
pulseAt(time, beat, energy)        -> number
resolveMode(modeKey)               -> Mode
```

- `modeParams` 以 `base`（用户当前 `fxWidth/fxReverb` 等）为底，只做增量，不覆盖用户手动值；输出全部夹紧到安全范围。
- `pulseAt` 在 `beat.bpm <= 0` 时返回 0；否则按 `phase = (time - beat.anchor) / (60/bpm)` 衰减，衰减系数由 `energy` 调制。
- `animations=false` 或 `prefers-reduced-motion: reduce` 时 `pulse` 恒为 0（允许静态光晕）。
- 切换模式只改 FX 参数，不重建 `AudioContext`，不打断播放。
- 模式选择持久化到 `store.listeningMode`，默认 `off`。

**图标**

在 `renderer/index.html` sprite 内新增 4 个 `<symbol>`：`i-moon`、`i-focus`、`i-road`、`i-heartbeat`。统一 `viewBox="0 0 24 24"`、`fill="none"`、`stroke="currentColor"`、`stroke-width="1.6"`、`stroke-linecap="round"`、`stroke-linejoin="round"`。不复制 sodam 的 SVG 文件，避免许可与风格问题。

**UI**

设置页「音效」分组顶部加 5 个模式胶囊（含关闭），每个含图标 + 文字；播放页只在迷你模式显示当前模式图标。`FX_SCENES` 保留原样，模式是它的上层预设，不删除现有 5 张卡片。

**测试**（约 17 条）

- 4 个模式 + off 都能 `resolveMode`。
- 未知 key 回落 `off`。
- `modeParams` 输出在 `[-2, 2]` 内，且不修改传入 `base`。
- `pulseAt` 在 `bpm=0` 时为 0；在拍点时刻最大；在拍间衰减。
- 减少动态时 pulse 恒 0（通过注入 `reducedMotion=true` 测试）。
- `energy` 为 NaN 时回落 0。

**提交**

```
git add renderer/js/listening-modes.js renderer/index.html renderer/styles.css renderer/js/settings.js renderer/js/app.js renderer/js/visualizer.js scripts/listening-modes-check.js
git commit -m "feat(fx): 听歌模式预设与律动光晕"
```

---

## B7 · ncm 解密

**Files:** `server/decrypt/ncm.js`（新建）、`server/decrypt/index.js`（新建）、`scripts/ncm-check.js`（新建）

**边界**：只处理网易云 `.ncm`。这是独立算法，与 qs 的 MP4/CENC 无关，禁止合并描述。

**格式步骤（必须按序实现）**

1. 校验前 8 字节为 `CTENFDAM`；否则 `{ ok: false, reason: 'not-ncm' }`。
2. 跳过 2 字节版本，读 4 字节小端长度 `keyLen`；key 区 `keyLen` 字节先逐字节 XOR `0x64`，再 AES-128-ECB 解密（固定 16 字节密钥与 IV 由实现者从可核对来源抄写），取解密结果去掉 `0x3a` 前缀后的 16 字节作为音频 key。
3. 读 4 字节 `metaLen`；元信息区 XOR `0x63` → 去掉 `0x3a` 前缀 → base64 解码 → AES-128-ECB 解密 → 去掉前 22 字节 `music:` 前缀 → UTF-8 JSON。
4. 跳过 4 字节 CRC、1 字节封面标志；如有封面，读 4 字节长度后跳过。
5. 剩余字节为音频，按 256 字节 keyBox 循环 XOR；keyBox 由音频 key 派生（`keyBox[i] = sbox[key[i % 16]]` 形式，具体 sbox 必须来自同一可核对来源）。
6. 输出 `{ ok: true, audio: Buffer, meta }`；任何越界读取返回 `{ ok: false, reason: 'truncated' }`，不得抛未捕获异常。

**接口**

```js
detect(buf)            -> boolean
decodeNcm(buf)         -> { ok: true, audio, meta } | { ok: false, reason }
```

`server/decrypt/index.js` 只做按扩展名/魔数分派：

```js
decodeAudioBuffer(buf, hint) -> result
```

**测试（约 22 条）**

- `detect` 对错误魔数返回 false。
- 自建 `encodeNcm`（测试内实现）→ `decodeNcm` 双向还原，覆盖元信息含中文、无封面、有封面三种。
- 固定明文 + 固定 key 的密文 SHA-256 钉死，防止常量抄错。
- 截断在 key 区/元信息区/音频区分别返回 `truncated`。
- 空 Buffer、随机 Buffer 不抛错。

**提交**

```
git add server/decrypt/ncm.js server/decrypt/index.js scripts/ncm-check.js
git commit -m "feat(decrypt): ncm 容器解码"
```

---

## B8 · qs MP4-CENC 解密

**Files:** `server/decrypt/mp4-cenc.js`（新建）、`scripts/mp4-cenc-check.js`（新建）

**边界**：只做 `cenc`（AES-128-CTR），`cbcs` 明确返回 `{ ok: false, reason: 'unsupported-cbcs' }`。参考 libresoda 的能力范围，不扩展到其他 DRM。

**接口**

```js
parseBoxes(buf, start, end)                  -> Box[]
findBox(buf, path)                           -> Box | null
readSenc(buf, box)                           -> { ivs, subsamples } | null
decryptCenc(buf, key)                        -> { ok: true, audio } | { ok: false, reason }
```

**要求**

- 支持多 `mdat`、`stsz` 定长与变长、`senc` 中的 IV 与 subsample 加密标志。
- `tenc` 的 `default_isProtected` 为 0 时直接透传。
- 不修改输入的 `Buffer`，输出新 `Buffer`。
- box 长度非法（`size < 8`、超出父级）返回 `unsupported-box`，不进入死循环。

**测试（约 20 条）**：手写最小 MP4 box（`ftyp/moov/trak/mdia/minf/stbl/stsd/encv/sinf/schm/schi/tenc/senc/mdat`），覆盖单 `mdat`、双 `mdat`、subsample、`cbcs` 拒绝、截断 box、`stsz` 两种模式。用固定 key + 固定 IV 的 AES-128-CTR 自加密再解密比对。

**提交**

```
git add server/decrypt/mp4-cenc.js scripts/mp4-cenc-check.js
git commit -m "feat(decrypt): qs MP4-CENC 解密"
```

---

## B9 · qmc / tm2 / kwm

**Files:** `server/decrypt/qmc.js`（新建）、`server/decrypt/tables/*.json`（新建）、`scripts/qmc-check.js`（新建）

**硬验收（四条全过才允许合并）**

1. `tables/*.json` 每张表带 `source` 字段，写清可核对来源（URL 或仓库路径 + 文件 + 版本）。
2. 每张表是 256 项双射（`new Set(table).size === 256`，值域 `0..255`）。
3. 256/256 往返：对每个字节 `decode(encode(x)) === x`。
4. 用至少一个真实样本解出合法容器头（`fLaC` / `OggS` / `ID3` / `ftyp` 之一）。

**任何一条不满足 → 该格式停在 `unsupported`**，`server/decrypt/index.js` 返回 `{ ok: false, reason: 'unsupported-<fmt>' }`，README 中标注「已知不支持」，不得用猜测表上线。

**接口**

```js
detectQmc(buf)                     -> 'qmc1' | 'qmc2' | 'qmc-rc' | null
decodeQmc(buf, table)              -> Buffer
detectTm2(buf)                     -> boolean
decodeTm2(buf, table)              -> Buffer
detectKwm(buf)                     -> boolean
decodeKwm(buf, table)              -> Buffer
```

**测试（约 14 条）**：表结构四条验收、无表时返回 `unsupported`、错误魔数不误判、空输入不抛错。

**提交**

```
git add server/decrypt/qmc.js server/decrypt/tables scripts/qmc-check.js
git commit -m "feat(decrypt): qmc/tm2/kwm 表驱动解码（可核对表）"
```

---

## B10 · 可选 FFmpeg / MP4 重排

**Files:** `server/ffmpeg.js`（新建）、`server/index.js`、`renderer/js/api.js`、`renderer/js/settings.js`、`renderer/js/store.js`、`scripts/ffmpeg-check.js`（新建）

**边界**：只做一件事——把「能播放但无法 seek 的 MP4」重排为 `faststart` 以便拖动进度。**不做转码、不做格式转换、不做音频增强。**

**二进制来源**：用户自备。

- 优先读环境变量 `GUMAN_FFMPEG`（绝对路径）。
- 其次读 `store.ffmpegPath`（设置页手填）。
- 都不存在 → `probe()` 返回 `{ available: false }`，设置项显示「未配置」，播放链路完全不受影响。

**接口**

```js
probe(binPath)                        -> { available, version, path }
remuxFaststart(input, output, opts)   -> Promise<{ ok, output } | { ok: false, reason }>
```

**要求**

- `probe` 用 `spawn(bin, ['-version'])`，10 秒超时，`ENOENT`/`EACCES` 都归为不可用，不抛错。
- `remuxFaststart` 参数固定为 `-c copy -movflags +faststart`，**禁止**出现 `-c:a`/`-c:v` 转码参数。
- 输入输出路径必须是绝对路径且位于用户数据目录或系统临时目录内，拒绝 `..` 穿越。
- 输出先写 `.part`，成功后原子改名；失败删除 `.part`。
- 默认 `store.ffmpegRemux: false`。关闭时 API 直接返回 `{ ok: false, reason: 'disabled' }`，不启动子进程。
- 子进程超时 5 分钟后 `kill()`，返回 `timeout`。

**测试（约 16 条）**：不依赖真实 FFmpeg——用注入的 `spawn` 假实现断言参数、超时、`ENOENT`、路径穿越拒绝、`.part` 清理、`disabled` 短路；另断言命令参数中不含任何转码 flag。

**提交**

```
git add server/ffmpeg.js server/index.js renderer/js/api.js renderer/js/settings.js renderer/js/store.js scripts/ffmpeg-check.js
git commit -m "feat(media): 可选 FFmpeg faststart 重排"
```

---

## B11 · 插件系统

**Files:** `server/plugins.js`（新建）、`server/index.js`、`renderer/js/plugins-ui.js`（新建）、`renderer/js/settings.js`、`renderer/js/store.js`、`scripts/plugins-check.js`（新建）

**边界**：这是**能力受限的插件宿主**，不是安全沙箱。`vm` 只能隔离全局变量，不能阻止 CPU/内存耗尽，文档必须照此表述。

**能力白名单**

```js
onTrackChange(fn)      // 只读 track 元数据：id/platform/title/artist/album/duration
getLyric()             // 只读当前歌词纯文本
notify(text)           // 最长 200 字符，走系统通知
setVar(key, value)     // 只写插件自己的命名空间，键前缀 `plugin:<id>:`
```

白名单之外一律不注入：无 `require`、无 `process`、无 `fs`、无网络、无 `child_process`。

**接口**

```js
loadPlugin(meta, code)        -> { ok, id } | { ok: false, reason }
unloadPlugin(id)              -> boolean
listPlugins()                 -> PluginInfo[]
dispatch(event, payload)      -> void
```

**要求**

- `code` 上限 256KB，超限拒绝。
- `meta` 必须有 `id`（`^[a-z0-9_-]{1,32}$`）与 `name`（≤40 字符）。
- 每个插件独立 `vm` 上下文，`setTimeout` 由宿主代理并在 `unloadPlugin` 时全部清理。
- 单个事件回调抛错只记录并禁用该插件，不影响其它插件与主进程。
- 默认 `store.pluginsEnabled: false`；关闭时 `loadPlugin` 返回 `{ ok: false, reason: 'disabled' }`。

**渲染层** `plugins-ui.js`

- 插件名、描述、作者、错误信息**全部用 `textContent` 渲染**，禁止 `innerHTML`。
- 列表只显示已加载插件与最近一次错误，不提供在线商店、不自动下载。
- 卸载按钮二次确认，确认文案使用插件 `name` 的纯文本。

**测试（约 18 条）**：白名单外 API 为 `undefined`、超长代码拒绝、非法 id 拒绝、回调抛错只禁用自身、卸载后定时器清理、`setVar` 命名空间隔离、禁用状态下不加载、UI 源码断言不含 `innerHTML`。

**提交**

```
git add server/plugins.js server/index.js renderer/js/plugins-ui.js renderer/js/settings.js renderer/js/store.js scripts/plugins-check.js
git commit -m "feat(plugins): 能力白名单插件宿主与本地管理 UI"
```

---

## B12 · 收尾：门禁、文档、版本

**Files:** `scripts/check-all.js`、`scripts/ci-gate-check.js`、`README.md`、`README_EN.md`、`package.json`、`docs/release-notes-v1.7.0.md`（新建）

**Step 1 · 注册门禁**

把 B1–B11 新增的检查脚本全部加入 `scripts/check-all.js` 的 `CHECKS`，顺序按 B 编号：

```
crossfade-check
crossfade-wiring-check
beat-check
beat-cache-check
automix-check
listening-modes-check
ncm-check
mp4-cenc-check
qmc-check
ffmpeg-check
plugins-check
```

同步 `scripts/ci-gate-check.js` 的 `NODE_ONLY` 白名单与数量断言。**数量断言必须一起改**，否则 CI 会因 `check-all` 收录数与白名单长度不一致直接失败。

**Step 2 · 本地全量验证**

```
node scripts/check-syntax.js
node scripts/check-all.js
```

期望：`check-all` 从 20 项增加到 31 项，全部通过；`check-syntax` 覆盖所有新增 `.js`。

**Step 3 · README 双语**

只写能力与边界，不写宣传语：

- 新增「播放引擎」小节：交叉淡变（默认 0 秒=关闭）、AutoMix（默认关，需节拍分析）、听歌模式。
- 新增「加密音频」小节：ncm / qs-CENC 支持范围；qmc/tm2/kwm 以实际验收结果为准，未过验收的写「已知不支持」。
- 新增「可选组件」小节：FFmpeg 需用户自备，默认关闭，仅用于 faststart 重排。
- 新增「插件」小节：能力白名单、默认关闭、非安全沙箱。
- 中英文两版内容必须一致，不出现「完全兼容」「全格式支持」这类绝对表述。

**Step 4 · 版本与发版说明**

- `package.json` 升到 `1.7.0`。
- 新建 `docs/release-notes-v1.7.0.md`，按「新增 / 改进 / 边界与已知限制」三段写。
- 不打 tag、不推送，除非用户明确要求。

**提交**

```
git add scripts/check-all.js scripts/ci-gate-check.js README.md README_EN.md package.json docs/release-notes-v1.7.0.md
git commit -m "chore(release): 注册 B 线门禁并更新 1.7.0 文档"
```

---

## Self-Review 检查表

合并前逐条确认，任一条为「否」就不得声称对应任务完成。

| # | 检查项 | 判定 |
|---|---|---|
| 1 | `crossfadeSec=0` 时行为与 v1.6.0 完全一致 | 是 |
| 2 | `this.audio` 在所有路径都指向活跃 deck（含淡变中、abort 后） | 是 |
| 3 | deck 事件回调都有活跃性守卫，备用 deck 的 `ended` 不会触发 `next()` | 是 |
| 4 | 淡变结束释放旧 deck（`removeAttribute('src')` + `load()`） | 是 |
| 5 | 睡眠淡出与交叉淡变互斥，不叠加 | 是 |
| 6 | 无节拍数据时 AutoMix 静默回落，不报错、不禁用切歌 | 是 |
| 7 | `prefers-reduced-motion` 下 pulse 为 0 | 是 |
| 8 | 新增 sprite 图标与现有 24×24 / 1.6 描边风格一致 | 是 |
| 9 | ncm 常量有可核对来源，且有双向自测与 SHA-256 钉死 | 是 |
| 10 | qs 只声明 `cenc`，`cbcs` 明确 unsupported | 是 |
| 11 | qmc/tm2/kwm 四条验收全过，否则标 unsupported | 是 |
| 12 | FFmpeg 未配置时不阻塞启动、不报错、不自动下载 | 是 |
| 13 | FFmpeg 命令不含任何转码参数 | 是 |
| 14 | 插件白名单外 API 全部不可见，UI 不含 `innerHTML` | 是 |
| 15 | `check-all` 与 `ci-gate-check` 数量断言一致 | 是 |
| 16 | README 中英一致，无「全格式支持」类表述 | 是 |
| 17 | 所有新 `.js` 被 `check-syntax.js` 自动覆盖 | 是 |
| 18 | 没有把算法写进 `app.js` | 是 |

## 明确不做

- 不引入 npm 音频处理依赖（如 `web-audio-api`、`music-tempo`），全部自实现以保持零新增运行时依赖。
- 不做实时节拍检测（只做离线分析 + 缓存）。
- 不做 `cbcs`、Widevine、FairPlay 等 DRM。
- 不做插件在线市场、自动更新、远程安装。
- 不做 Sparkle 或第二套更新器。
- 不改 `package-lock.json` 的既有版本不一致。

---
