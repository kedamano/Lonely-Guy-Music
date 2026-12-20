# 上游对齐（Coda / MeloX / libresoda）总计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把用户列出的 16 项上游缺口补齐，音源导入主线优先，其余能力按可测、可回滚的方式分波交付。

**Architecture:** 拆成两份互不阻塞的详细计划。计划 A 只做「音源运行时能力 + 歌词格式」，全部是纯 Node/ESM 可单测的逻辑；计划 B 只做「双实例播放引擎 + 节拍/AutoMix + 解密/插件」。每份计划自身可独立交付并跑通门禁。

**Tech Stack:** Electron 44 / 原生 ESM 渲染层 / Node 24（`vm`、`crypto`、`zlib`、`fetch`）/ Express / 现有 `scripts/*-check.js` 门禁体系，不新增运行时依赖（FFmpeg 为可选开关）。

---

## 三个必须先纠正的前提

1. **`lx.userVariables` 不是 LX 官方 API。** 抓取 `https://lxmusic.toside.cn/desktop/custom-source` 全文 81,654 字节，`userVariables` 零命中。官方只定义 `lx.version / lx.env / lx.currentScriptInfo / lx.EVENT_NAMES / lx.on / lx.send / lx.request / lx.utils`。因此本计划把它定义成**我们自己的扩展契约**（脚本文档块里的 `@userVariables` 单行 JSON），不再声称「兼容 LX 文档」。
2. **Sparkle 不是缺口。** macOS 更新已由 `electron-updater` + `latest-mac.yml` 覆盖，不引入 Sparkle，也不新增第二套更新器。
3. **音源优先级 ≠ 改配置数组顺序。** `resolveAction` 遍历的是 `registry.values()` 的插入顺序，只改 `config.sources` 不重建 Map 是无效的。

## 另一个必须承认的边界

`libresoda` 的 `src/soda/crypto.rs` 只处理**汽水（qs）的 MP4/CENC**：AES-128-CTR、`senc`/`stsz` box 解析、多 `mdat`。ncm / qmc / tm2 / kwm 是四套完全不同的算法。所以第 5 项拆成 5 个独立子任务，禁止出现「移植 libresoda 就全覆盖」的说法。

## 覆盖矩阵

| # | 缺口 | 现状 | 落在哪个任务 |
|---|---|---|---|
| 1 | AutoMix / 节拍分析 | 零命中 | B3 → B4 → B5 |
| 2 | 交叉淡变 / 无缝衔接 | 只有睡眠淡出 | B1 → B2 |
| 3 | TTML 逐字歌词 | 无 | A8 → A9 |
| 4 | KRC / LRCX / YRC / QRC 解码 | 无 | A6 → A7 |
| 5 | 加密音频解密 | 客户端无 | B7（ncm）/ B8（qs）/ B9（qmc·tm2·kwm，需上游表） |
| 6 | `lx.userVariables` 用户变量 UI | 无 | A1 → A2 → A3 |
| 7 | `updateAlert` 前端提醒 | 后端只存不校验不下发 | A4 |
| 8 | 音源排序 / 优先级 | 只能靠导入顺序 | A5 |
| 9 | 插件系统（folia-major 式） | 无 | B11 |
| 10 | FFmpeg / MP4 重排 | 无 | B10（可选开关，默认关） |
| 11 | sodam 听歌模式图标组 | 无 | B6 |
| 12 | 逐字歌词流光 | 只有整行 alpha 近似 | A9 |
| 13 | `lx.userVariables`（重复项） | — | 与 #6 合并，不单列任务 |
| 14 | 淡入淡出（半成品） | 仅睡眠淡出 | B2 |
| 15 | `FX_SCENES` 与节拍无关（半成品） | 静态预设 | B5 → B6 |
| 16 | 客户端无解密（半成品） | 只有 `lx.utils.crypto` 给脚本用 | B7 / B8 / B9 |

## 交付顺序

```
波次 1（零风险，先做，直接改善音源导入）
  A1 → A2 → A3   userVariables
  A4             updateAlert
  A5             音源排序

波次 2（歌词，纯函数可单测）
  A6 → A7 → A8 → A9

波次 3（播放引擎）
  B1 → B2 → B3 → B4 → B5 → B6

波次 4（重活 / 可选 / 需外部素材）
  B7 → B8 → B9 → B10 → B11

收尾
  B12  门禁注册 + README 双语 + 版本 1.6.0
```

依赖关系只有三条硬约束：
- A9 依赖 A6（`parseLyricAuto` 是渲染层入口）。
- B2 依赖 B1（等功率曲线先单测）。
- B5 依赖 B3/B4（没有 BPM 就没有 AutoMix）。

其余任务彼此独立，可按任意顺序执行；每个任务结束都必须能单独 `git commit` 且 `node scripts/check-syntax.js` 通过。

## 详细计划

- 音源与歌词：[`2026-12-20-source-lyrics-parity.md`](./2026-12-20-source-lyrics-parity.md)（A1–A10）
- 播放引擎与高风险能力：[`2026-12-20-audio-engine-parity.md`](./2026-12-20-audio-engine-parity.md)（B1–B12）

## 全局约束（每个任务都适用）

- 只改本任务列出的文件；发现相邻缺陷记录到最终汇报，不顺手修。
- 新增的纯逻辑文件放 `renderer/js/*.js`（ESM）或 `server/*.js`（CommonJS），一律纳入 `scripts/check-syntax.js` 自动扫描范围，不要塞进 `app.js`。
- 所有新检查脚本必须是 node-only，不启动 Electron、不依赖外网，才能进 `scripts/check-all.js`。
- Windows PowerShell：链式命令用 `;`，不要用 `&&`；编辑只用 `apply_patch`。

## 反例（这些写法一律视为计划失败）

- 写「移植 libresoda 即可支持全部加密格式」——错，只覆盖 qs。
- 写「按 LX 官方 `userVariables` 规范解析」——错，官方没有这个字段。
- 写「改 `config.sources` 顺序即可调整优先级」——错，必须重建 registry。
- 在 qmc/tm2/kwm 任务里凭记忆生成 256 项映射表——错，必须是可双向验证的真实表，否则不合并。
