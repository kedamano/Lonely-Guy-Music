# 孤男音乐 v1.6.0 发布说明

> 主题：**把音源导入做深，把逐字歌词做真 —— 用户变量 / 更新提醒 / 源优先级 + KRC·LRCX·YRC·QRC·TTML**

v1.5.0 解决的是「每个页面都值得看」，但音源导入仍停留在「能导入、能取链」：脚本要一个 API Key 只能改代码，音源作者发更新提醒前端收不到，多个音源谁先谁后只能靠导入顺序。歌词侧也只有整行高亮，第三方逐字格式全部被当成普通 LRC。

本版只做两件事：**把音源运行时补成可运维的**，**把逐字歌词补成按词时间轴驱动的**。两项都以纯函数 + 独立门禁落地，不引入新运行时依赖。

---

## 一、音源用户变量（孤男扩展）

### 为什么不是「洛雪兼容」

抓取洛雪官方自定义源文档全文（81,654 字节），`userVariables` 零命中；官方只定义 `lx.version / lx.env / lx.currentScriptInfo / lx.EVENT_NAMES / lx.on / lx.send / lx.request / lx.utils`。因此本版把它定义为**本项目自有扩展**，不再声称兼容官方文档里不存在的字段。

脚本在文档块写一行：

```js
/* @userVariables [
  { "key": "apiKey", "label": "API Key", "type": "password", "required": true },
  { "key": "quality", "label": "默认音质", "type": "select",
    "options": ["128k", "320k", "flac"], "default": "320k" }
] */
```

### 能力

| 项 | 行为 |
|---|---|
| 类型 | `text` / `password` / `number` / `select` / `checkbox` |
| 归一 | key 必须匹配 `^[A-Za-z_][A-Za-z0-9_]{0,63}$`；最多 20 项、下拉最多 50 项、文本值最多 500 字符 |
| 下拉 | 非法默认值回落首项；没有有效选项的 `select` 整项丢弃 |
| 必填 | 保存时校验，缺失直接拒绝，不会「先存空再报错」 |
| 密码 | 只写不读，接口回传一律掩码；留空表示保留旧值 |
| 注入 | 持久化后在沙箱里以 `lx.userVariables` 提供，脚本重载、应用重启都不丢 |
| 热重载 | 保存后复用同一音源 id 重启脚本，不产生重复音源 |

设置页「自定义源管理」里，带声明的音源会直接展开表单，不再需要用户手改脚本。

## 二、音源更新提醒

脚本调用 `lx.send(lx.EVENT_NAMES.updateAlert, { log, updateUrl })` 后：

- 右下角浮层展示提醒，音源卡片同步出现角标；
- 可「稍后」或「忽略此版本」，忽略记录按提醒内容哈希持久化；
- **校验从严**：`log` 必传、必须是字符串且非空；超过 1024 字符**整条丢弃**而不是截断；`updateUrl` 选传，但必须是 `http(s)` 且不超过 1024 字符，否则整条丢弃；
- **每次脚本运行只生效一次**，避免脚本在请求循环里刷屏；
- 提醒正文用 `textContent` 渲染，第三方脚本文本不会被当成 HTML 执行。

## 三、音源优先级

设置页每个音源新增上移 / 下移。顺序即解析顺序：`resolveAction` 遍历的是 `registry.values()` 的插入顺序，所以保存后**重建 registry Map**，而不是只改配置数组。取链、搜索、歌词等动作都会立即按新顺序命中，不需要重启。

接口会拒绝数量不一致、重复 id、未知 id 的请求，校验失败时原顺序保持不变。

## 四、逐字歌词

### 支持格式

| 格式 | 来源 | 解码路径 |
|---|---|---|
| KRC | 酷狗 | base64 → zlib inflate → 逐字节 XOR `0x40` → 去 `krc1` 头 → 解析 `[行]` / `<字,时长,偏移>` |
| LRCX | 酷我 | 去 `kuwo` 标记 → 还原起始毫秒 → 解析逐字偏移与字节拍 |
| YRC | QQ 音乐 | 解析行时间与字绝对时间 |
| QRC | QQ 音乐 | 与 YRC 同族的逐字行结构 |
| TTML | 自备模板 | 后端按模板取回，前端用 `DOMParser` 解析 `<p>` / `<span>` 时间轴 |
| LRC | 通用 | 无词级时间时退回整行均分填充 |

`parseLyricAuto` 统一入口先嗅探格式，再分派解码器；任一解码器失败返回空数组而不是抛错，播放器静默回落普通 LRC，不会让歌词面板整片空白。

### 按词真实时间轴

新增 `renderer/js/karaoke.js`，把「当前播放时刻 → 行进度 / 词进度」抽成纯函数：

- 行进度按首词起点到末词结束计算，越界夹紧到 `0..1`；
- 词进度按该词自己的起止时间计算，缺失或时长为 0 时用 120ms 兜底；
- 时刻非数字一律按 0 处理，不会把 `NaN` 写进 CSS 变量。

渲染层给每行挂 `__words` / `__timed`：有词级时间轴就按词切 `span`，没有就退回按字拆分。正在播放页的同一条 `requestAnimationFrame` 同时驱动声场能量与歌词进度，把 `--p`（行）和 `--wp`（词）写到样式上；`timeupdate` 只有约 4Hz，单靠它跟唱会明显掉帧。

样式用 `linear-gradient` + `background-clip: text` 由 `--wp` 扫过，正在唱的词加一层 `drop-shadow`。进度变化小于 0.4% 时不写 `:root` 变量，避免整棵树反复样式重算。

### TTML 的边界

**不内置任何公共 TTML 库地址。** 不同库的目录结构差异很大，写死一个只会变成「默认可用、过几天全 404」。设置页填写模板，必须含 `{id}` 且为 `http(s)`；不填就完全不发请求，也不会把前端变成任意 URL 代理。后端缓存 6 小时、上限 2MB、失败不缓存，返回内容必须包含 `<tt` 才接受。

## 五、界面与交互

- **设置页**：音源卡片新增变量表单、更新角标、上移 / 下移按钮；TTML 模板与开关放在歌词分组；
- **提醒浮层**：右下角，和下载浮层同层但互不遮挡；「忽略此版本」后同一内容不再出现；
- **歌词页**：逐字流光按词推进，当前行仍有缩放与呼吸；无逐字数据时外观与旧版一致；
- **表单可访问性**：密码框不回填明文，必填项在失焦与保存时都提示，下拉与开关保留键盘操作。

## 六、已知不支持

这些是本版**明确没有做**的，不在「已对齐」范围内：

1. **加密音频解密**：客户端没有 ncm / qmc / tm2 / kwm 解密。音源脚本可以在自己的 `lx.utils.crypto` 里解密，但那是脚本行为，不是客户端能力。libresoda 只覆盖汽水（qs）MP4/CENC 一套，不能推导出另外四套。
2. **AutoMix / 节拍分析 / 交叉淡变**：仍然零实现。现有淡入淡出只是睡眠定时的淡出，不是双实例交叉淡变。
3. **TTML 曲库**：不内置 `amll-ttml-db` 或任何默认地址，需要自备模板。
4. **插件系统**：没有 folia-major 式插件宿主。
5. **FFmpeg / MP4 重排**：没有任何 ffmpeg 依赖或可选开关。
6. **听歌模式图标组**：没有移植 sodam 的图标集，现有 `FX_SCENES` 仍是静态音效预设，与节拍无关。

播放引擎与解密相关的 B 线已单独列入 `docs/superpowers/plans/2026-12-20-audio-engine-parity.md`，不与本版混发。

## 七、验证

| 项目 | 结果 |
|---|---|
| `npm run check:syntax` | 81 个 JS 文件全部通过 |
| `npm run check:all` | 20/20 脚本通过，0 失败 |
| `source-vars-check` | 29 项 |
| `source-alert-check` | 17 项 |
| `source-order-check` | 11 项 |
| `lyrics-formats-check` | 32 项 |
| `karaoke-check` | 17 项 |
| `ttml-check` | 9 项 |
| 本版新增断言 | **115 项** |

`scripts/ci-gate-check.js` 的 node-only 白名单同步扩到 53 项，确保新增脚本真的被聚合执行，而不是只写在文档里。

## 变更文件

| 文件 | 变更 |
|---|---|
| `server/source-vars.js` | **新增**：`@userVariables` 解析、归一、必填校验、密码掩码 |
| `server/source-alert.js` | **新增**：`updateAlert` 长度与协议校验、提醒去重键 |
| `server/ttml.js` | **新增**：模板校验、取回、TTL 缓存、大小与内容类型校验 |
| `server/source-manager.js` | 变量持久化与沙箱注入、热重载、提醒接线、优先级重建 registry |
| `server/index.js` | 新增 variables / reorder / ttml / lyric-ttml 路由 |
| `renderer/js/lyrics-formats.js` | **新增**：KRC / LRCX / YRC / QRC 解码与格式嗅探 |
| `renderer/js/lyrics-ttml.js` | **新增**：TTML DOM 解析 |
| `renderer/js/karaoke.js` | **新增**：行 / 词进度纯函数 |
| `renderer/js/lyrics.js`、`renderer/js/player.js` | `parseLyricAuto` 统一入口，播放器接入 |
| `renderer/js/app.js`、`renderer/js/ambient.js` | 词级 span、rAF 同步跟唱、`--p` / `--wp` |
| `renderer/js/settings.js`、`renderer/js/api.js`、`renderer/js/store.js` | 变量表单、排序按钮、提醒角标、TTML 设置、接口封装 |
| `renderer/styles.css` | 逐字流光、变量表单、提醒浮层、排序按钮 |
| `scripts/*-check.js` | 新增 6 个 node-only 门禁脚本，聚合 14 → 20 |
| `README.md`、`README_EN.md`、`package.json` | 版本 1.6.0、能力边界、API 与测试清单 |
