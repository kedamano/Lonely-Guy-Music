<p align="center">
  <img src="docs/icon.png" width="128" alt="孤男音乐图标">
</p>

<h1 align="center">孤男音乐</h1>

<h3 align="center">把曲库和声场，装进同一块屏幕。</h3>

<p align="center">
  面向 Windows、macOS 与 Linux 的 Electron 桌面音乐客户端。<br>
  多平台搜索 · 洛雪自定义音源 · 逐字歌词 · 空间音频 · 实时频谱 · 本地曲库
</p>

<p align="center">Windows · macOS · Linux · 简体中文 / 繁體中文 / English · 开源免费</p>

<p align="center">
  <a href="https://github.com/kedamano/Lonely-Guy-Music/releases"><img src="https://img.shields.io/badge/version-1.9.1-7c8cff?style=flat-square" alt="Version"></a>
  <a href="https://www.electronjs.org/"><img src="https://img.shields.io/badge/Electron-44-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron"></a>
  <a href="https://github.com/kedamano/Lonely-Guy-Music/releases"><img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-8957e5?style=flat-square" alt="Platform"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-c9d1d9?style=flat-square" alt="License"></a>
  <a href="#-测试与发版门禁"><img src="https://img.shields.io/badge/release%20gates-31%20passing-3fb950?style=flat-square" alt="Release gates"></a>
  <a href="#-快速开始"><img src="https://img.shields.io/badge/i18n-简体%20%7C%20繁體%20%7C%20EN-7c8cff?style=flat-square" alt="i18n"></a>
</p>

<p align="center">
  <a href="README_EN.md">English</a> · <b>简体中文</b>
</p>

<p align="center">
  <a href="#-快速开始">下载安装</a> ·
  <a href="#-功能地图">功能地图</a> ·
  <a href="#-架构设计">架构设计</a> ·
  <a href="#-洛雪音源系统">音源系统</a> ·
  <a href="#-faq">FAQ</a>
</p>

<p align="center">
  <img src="docs/screenshots/discover.png" width="100%" alt="孤男音乐发现页：在深夜听见自己">
</p>

---

## 为什么做孤男音乐

桌面音乐播放器常常被做成两件事：一个只能搜歌的网页壳，或者一个「能放歌就行」的本地播放器。

孤男音乐想把两边接起来——

- **曲库侧**：发现、音乐馆、搜索、歌手与专辑详情，配上洛雪自定义音源系统，导入社区脚本就能跨平台搜歌、取链、播放；
- **声场侧**：实时频谱、10 段图形均衡器、空间音频、双 deck 交叉淡变、AutoMix、逐字歌词，全部接在真实的 Web Audio 链路上，不是摆设。

> 视觉与交互参考了 [魔力音乐](https://yy.juhuang.xyz/)，音源协议兼容 [洛雪音乐自定义源 API](https://lxmusic.toside.cn/desktop/custom-source)。在此致敬。

---

## 搜一首歌，不必先想它在哪个平台

聚合、网易云、QQ 音乐、酷狗、酷我、咪咕、汽水，七个入口放在同一排。聚合搜索会把各平台的同一首歌合并成一行，标出来源与「N 个来源」；当前来源播不了，自动换下一个。

QQ / 酷狗 / 酷我不导入音源也能搜能播；咪咕可原生搜索，播放走跨平台同曲兜底。输入即搜（300ms 防抖）+ 回车执行，切页保留关键词与结果。

<p align="center">
  <img src="docs/screenshots/search.png" width="100%" alt="多平台搜索：聚合、网易云、QQ 音乐、酷狗、酷我、咪咕、汽水">
</p>

## 歌词不是进度条，是一句一句唱出来的

支持酷狗 KRC、酷我 LRCX、QQ 音乐 YRC / QRC，以及 TTML 逐字时间轴。当前行会随人声缩放，逐字流光从唱到的那个字上扫过去；点击任意一行即可跳转播放。

普通 LRC 退回整行均分填充，不会让歌词整片空白。桌面歌词是独立的透明置顶窗口，三色自定义、字号 / 加粗 / 对齐可调、可鼠标穿透；歌词页背景支持封面模糊、封面主色与纯净底色三种模式。

<p align="center">
  <img src="docs/screenshots/lyrics-karaoke.png" width="100%" alt="逐字歌词：当前行高亮与卡拉OK进度">
</p>

## 声场不是装饰，是真实接进音频链路的一条信号

10 段图形均衡器、5 套空间音频场景、实时环形频谱与波形，全部作用在 Web Audio 的真实链路上。双 deck 交叉淡变支持等功率、线性、S 曲线三种窗口，默认 `0` 秒保持硬切；开启后下一首会预载进备用 deck，曲间不再等首包。

AutoMix 会离线分析 BPM 与拍点并按曲目缓存 30 天，把淡变起点对齐到拍点；可信度不足时静默回落普通淡变，不阻塞切歌。舒缓 / 专注 / 驾驶 / 律动四套听歌模式只做增量叠加，不覆盖你手动调好的参数。

<p align="center">
  <img src="docs/screenshots/soundstage.png" width="100%" alt="声场面板：实时频谱、图形均衡器、睡眠定时与主题色">
</p>

## 发现音乐，也可以是一面可以翻阅的墙

发现页每天给出一组新的精选与推荐，音乐馆按风格浏览热门歌单。歌单卡片支持一键播放全部、随机播放与整单加入队列；长歌单走客户端分页，不会一次把几百行 DOM 全塞进页面。

切页时保留滚动位置与关键词，骨架屏结束后卡片按节奏入场；封面加载失败会自动回退到渐变封面 + 音符图标，不会留下破图。

<p align="center">
  <img src="docs/screenshots/hall.png" width="100%" alt="音乐馆：按风格浏览热门歌单">
</p>

## 歌手与专辑，值得一个完整的页面

点歌手名或专辑名直达详情页：歌手页给出头像、简介、热门歌曲与全部专辑；专辑页给出封面、发行信息与整轨列表。两个页面都可以一键播放全部、随机播放或加入队列，曲目行里的歌手与专辑名也都能继续点进去。

<p align="center">
  <img src="docs/screenshots/artist.png" width="49%" alt="歌手详情页：头像、简介、热门歌曲与专辑">
  <img src="docs/screenshots/album.png" width="49%" alt="专辑详情页：封面、发行信息与曲目列表">
</p>

## 音源由你导入，顺序也由你决定

兼容洛雪自定义源脚本的 `globalThis.lx` 事件模型（`inited` / `request` / `updateAlert`），并在其上追加了本项目的 `@userVariables` 扩展：脚本文档块里声明变量后，设置页会自动渲染成表单（文本 / 密码 / 数字 / 下拉 / 开关，可标必填），值持久化并注入沙箱，重载不丢。

支持从本地 `.js` 或 URL 安装、启用 / 禁用 / 删除、上下移动调整优先级。顺序就是解析顺序，改完立即重建 registry，不需要重启。脚本还可以通过 `lx.send` 发出版本更新提醒，右下角浮层与卡片角标会展示，可「稍后」或「忽略此版本」。

<p align="center">
  <img src="docs/screenshots/sources.png" width="100%" alt="自定义源管理：URL 安装、本地导入、启用状态与更新提醒">
</p>

## 桌面应用该有的样子

托盘菜单使用自绘单色图标，播放 / 暂停随状态换图标；迷你模式、系统媒体键、Windows / macOS 媒体面板、播放时阻止休眠都已接好。扫码 / 手机号验证码 / 邮箱密码三种登录方式，登录后可读取并编辑云端歌单。

本地音乐拖入即播，与在线曲库共用同一套播放器与声场；下载支持歌词与封面落盘，存储页可查看缓存占用并一键清理。六套强调色、封面取色动态主题、六档字号、四档窗口尺寸、动画可关，全部在设置页里。

<p align="center">
  <img src="docs/screenshots/login.png" width="49%" alt="登录：扫码、手机号与邮箱三种方式">
  <img src="docs/screenshots/about.png" width="49%" alt="关于页：品牌卡、版本信息与项目入口">
</p>

## 还有更多

- **AutoMix / 无缝衔接**：BPM 与拍点离线分析，淡变起点对齐拍点；失败静默回落。
- **逐字歌词格式**：KRC / LRCX / YRC / QRC / A2 自动识别，支持 `[language:]` 多语言分节与网易云绝对时间轴；TTML 需自备含 `{id}` 的模板。
- **日语罗马音**：含假名的歌词行自动标注 Hepburn 罗马字，优先使用平台 `romalrc`，缺失时本地转写。
- **听歌模式**：舒缓 / 专注 / 驾驶 / 律动四套增量预设，与减少动态设置联动。
- **四层取链兜底**：洛雪音源 → 平台原生 → 聚合备选 → 跨平台同曲，失败结果做 60 秒负缓存。
- **音源优先级与默认源同步**：五个社区音源出厂自动导入，定时探测列表页同步最新地址。
- **本地插件系统**：能力白名单、独立 `vm` 上下文、默认关闭；**不是安全沙箱**，只加载可信插件。
- **可选 FFmpeg**：用户自备二进制，只做 `-c copy -movflags +faststart` 重排，不转码。
- **加密音频导入**：ncm / qmc / mflac / mgg / kwm / tm2 / tm6 等拖进本地音乐即自动解密，明文缓存在 `userData/decoded`；支持汽水 MP4 `cenc`，`cbcs` 与 DRM 不支持。
- **可靠播放**：播放错误自动切下一首，启动自动续播上次歌曲与进度，封面与音频同走同源代理。
- **应用内更新**：`electron-updater` + GitHub Releases，发布新版本后启动即提示。

---

## 功能地图

| 模块 | 能做什么 |
| --- | --- |
| 发现 / 音乐馆 / 搜索 | 精选歌单墙、分类浏览、多平台搜索、聚合去重、来源徽标、服务端分页 |
| 歌手 / 专辑 | 头像、简介、热门歌曲、全部专辑、发行信息、整轨列表、一键播放 |
| 播放 | 播放 / 暂停 / 上一首 / 下一首、列表·单曲·顺序循环、拖拽进度与音量、播放队列 |
| 收藏 / 历史 | 跨会话持久化、可移除 / 清空、每首歌记住上次播放进度 |
| 云歌单 | 读取「我喜欢的音乐」与全部云端歌单；新建 / 重命名 / 删除；加歌 / 移出歌曲并写回账号 |
| 声场 | 10 段 EQ、5 套空间音频场景、实时频谱、双 deck 交叉淡变、AutoMix、听歌模式 |
| 歌词 | KRC / LRCX / YRC / QRC / A2 / TTML 逐字歌词、日语罗马音、桌面歌词、三种歌词页背景 |
| 音源 | 洛雪脚本沙箱、URL / 本地导入、优先级排序、用户变量、更新提醒、网络代理 |
| 本地 | 拖入普通或加密音频（导入时自动解密）、下载歌词与封面、缓存统计与清理 |
| 桌面 | 托盘菜单、迷你模式、全局媒体键、系统媒体会话、阻止休眠、自动更新 |
| 外观 | 六套强调色、封面取色动态主题、六档字号、四档窗口尺寸、减少动态 |
| 语言 | 简体中文 / 繁體中文 / English，切换即时生效 |

---

## 界面一览

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/discover.png" alt="发现页"></td>
    <td width="50%"><img src="docs/screenshots/hall.png" alt="音乐馆"></td>
  </tr>
  <tr>
    <td align="center"><sub>发现 · 在深夜听见自己</sub></td>
    <td align="center"><sub>音乐馆 · 按风格浏览</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/search.png" alt="多平台搜索"></td>
    <td width="50%"><img src="docs/screenshots/artist.png" alt="歌手详情"></td>
  </tr>
  <tr>
    <td align="center"><sub>搜索 · 多平台聚合</sub></td>
    <td align="center"><sub>歌手 · 热门歌曲与专辑</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/album.png" alt="专辑详情"></td>
    <td width="50%"><img src="docs/screenshots/soundstage.png" alt="声场面板"></td>
  </tr>
  <tr>
    <td align="center"><sub>专辑 · 发行信息与曲目</sub></td>
    <td align="center"><sub>声场 · 频谱、EQ 与睡眠定时</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/lyrics-karaoke.png" alt="逐字歌词"></td>
    <td width="50%"><img src="docs/screenshots/sources.png" alt="自定义源管理"></td>
  </tr>
  <tr>
    <td align="center"><sub>歌词 · 逐字流光</sub></td>
    <td align="center"><sub>音源 · 自定义源管理</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/login.png" alt="登录"></td>
    <td width="50%"><img src="docs/screenshots/about.png" alt="关于"></td>
  </tr>
  <tr>
    <td align="center"><sub>登录 · 三种方式</sub></td>
    <td align="center"><sub>关于 · 品牌与版本信息</sub></td>
  </tr>
</table>

---

## 快速开始

### 方式一：下载安装包（推荐）

前往 [**Releases**](https://github.com/kedamano/Lonely-Guy-Music/releases) 下载对应平台的安装包：

| 平台 | 文件 | 说明 |
| --- | --- | --- |
| Windows x64 | `GumanMusic-x.y.z-x64.exe` | NSIS 安装器 |
| macOS Intel | `GumanMusic-x.y.z-x64.dmg` | Apple Silicon 用 `-arm64.dmg` |
| Linux x64 | `GumanMusic-x.y.z-x86_64.AppImage` | 免安装，`chmod +x` 后直接运行 |
| Debian / Ubuntu | `GumanMusic-x.y.z-amd64.deb` | `sudo dpkg -i` 安装 |

> **签名与公证**：v1.4.3 起打包链路已支持 Windows 代码签名与 macOS Developer ID 签名 + 公证，证书只从环境变量 / GitHub Secrets 读取。仓库不含证书，因此**默认产物仍是未签名包**——Windows 首次运行 SmartScreen 点「更多信息 → 仍要运行」，macOS 在「系统设置 → 隐私与安全性」放行。macOS 配好 Secrets 即自动签名 + 公证；Windows 因 2023 年起 CA 不再发放可导出的 `.pfx`，正式分发需选云签名服务并补一个 CI 后置签名 step。申请步骤与路径选型见 [docs/code-signing.md](docs/code-signing.md)。

### 方式二：从源码运行

```bash
git clone https://github.com/kedamano/Lonely-Guy-Music.git
cd Lonely-Guy-Music
npm install
npm start
```

- 默认 `npm start` 拉起本地网易云 API（动态端口）并托管 UI，启动后即为**在线模式**；
- 若网易云 API 不可达，自动降级为**内置示例曲库**（离线也能完整体验所有交互）；
- 纯离线示例模式：`ENABLE_NCM=0 npm start`；
- 纯后端调试（浏览器访问 UI）：`ENABLE_NCM=0 npm run server`，打开 `http://localhost:3000`。

### 从源码打包

```bash
npm run dist        # 产出 NSIS 安装包到 dist/
npm run dist:dir    # 仅产出免安装目录
```

---

## 架构设计

```mermaid
flowchart LR
    subgraph Electron["Electron 应用"]
        MAIN["main.js<br/>主进程<br/>窗口 / 托盘 / 媒体键 / IPC / 自动更新"]
        PRE["preload.js<br/>contextBridge 安全桥"]
        RENDER["renderer/<br/>ES Modules 渲染层<br/>store · player · ui · settings · i18n"]
        LYRIC["lyric-window.html<br/>桌面歌词窗口"]
        MAIN <-->|IPC| PRE --> RENDER
        RENDER -.-> LYRIC
    end

    subgraph HostServer["Express 主机服务（同进程，127.0.0.1）"]
        UI["静态托管 renderer/"]
        API["/api/* 反代网易云"]
        PROXY["/api/proxy<br/>同源音频 / 封面代理"]
        SOURCES["source-manager.js<br/>洛雪音源运行时（vm 沙箱）"]
        PLAT["platform-aggregate / platform-url<br/>多平台聚合搜索与取链编排"]
    end

    NCM["NeteaseCloudMusicApi<br/>子进程（动态端口）"]
    NET["互联网音源接口<br/>kw / kg / tx / wy / mg / qs"]

    RENDER -->|同源 /api| HostServer
    HostServer --> NCM
    SOURCES --> NET
    PROXY -->|同源流| RENDER
```

**三个关键设计决策：**

1. **单源架构，免 CORS** —— 后端同时托管 UI 与 `/api`，渲染层只访问同源接口，Electron `webSecurity` 可以保持开启；
2. **同源音频代理** —— 跨域媒体接入 Web Audio 会被静音（tainted），`/api/proxy` 把远程音频转发为同源流，均衡器与频谱才能真实生效；
3. **音源脚本沙箱** —— 音源脚本来自互联网，在 `vm.runInNewContext` 中执行：只暴露标准 JS 全局 + `lx` API，不提供 `require` / `fs`，HTTP 一律经后端转发。

<details>
<summary><b>📁 项目结构</b>（点击展开）</summary>

```text
main.js               Electron 主进程：窗口 / 托盘 / 媒体键 / IPC / 日志兜底 / 自动更新
preload.js            contextBridge 安全暴露能力（contextIsolation，无 nodeIntegration）
main-log.js           日志落盘与轮转（userData/logs/guman.log，2MB 轮转）
server/
  index.js            主机后端：托管 UI + /api 反代或离线 mock + 音源 API + 同源音频代理
  mock.js             离线示例数据（与网易云响应结构一致）
  source-manager.js   洛雪音源运行时：vm 沙箱执行音源脚本、lx API 实现、并行解析与超时
  source-vars.js      @userVariables 解析、归一化与掩码
  source-alert.js     updateAlert 校验与单次生效
  sound-sources.js    默认音源导入与社区列表同步
  song-utils.js       文本归一化（NFKC / 繁简）、相关性排序、去重与跨平台合并（纯函数）
  loose-json.js       酷我伪 JSON 容错解析（禁用 eval）
  audio-probe.js      Range 探测音频头，识别试听占位 / 错误页 / 异常码率（纯函数可测）
  ncm-client.js       本地 NeteaseCloudMusicApi 封装（跨源兜底用，Cookie 不落日志）
  platform-search.js  单平台搜索门面：统一后处理 + 5 分钟缓存（QQ / 酷狗 / 酷我 / 咪咕）
  platform-aggregate.js 聚合搜索：多平台并发召回、合并为一首、备选来源、聚合缓存
  platform-url.js     取链编排：原生直链 + 聚合备选 + 网易云 / 酷我 / 酷狗兜底 + 校验与缓存
  platform-auth.js    QQ 音乐 uin / qm_keyst 本机凭证（扫码登录落盘）
  qq-account.js       QQ 音乐扫码登录：graph.qq.com 建码 / 轮询 / code 换 Cookie
  health-probe.js     平台健康主动探测与故障记录
  ttml.js             TTML 模板校验、取词与 6 小时缓存
  ffmpeg.js           可选 FFmpeg faststart 重排（不转码）
  decrypt/            加密音频导入时解密与内容寻址缓存（ncm / qmc / kwm / tm2 / tm6 / MP4-CENC）
  plugins.js          本地插件宿主（能力白名单 + 独立 vm 上下文）
  account.js          账号能力
  library.js          本地曲库
  download.js         下载与命名规则
  translate.js        歌词翻译
  platforms/          平台适配器：qq / kugou / kuwo / migu + 元数据注册表
renderer/
  index.html          结构（SVG 图标系统 / 标题栏 / 侧边栏 / 主视图 / 声场面板 / 播放条 / 队列抽屉 / 歌词浮层）
  lyric-window.html   桌面歌词独立窗口（透明无边框置顶）
  styles.css          设计系统（冷色声场主题，含响应式与迷你模式）
  assets/fonts/       自托管字体（@fontsource 子集，113 个 woff2，无外网依赖）
  js/
    store.js          状态与持久化（设置 / 收藏 / 历史 / 本地库 / 队列 / 播放进度）
    api.js            API 客户端（超时、曲目归一化、音源可用性缓存）
    i18n.js           三语言运行时（字典 + 模板 + 动态句正则匹配）
    lyrics.js         LRC / 逐字歌词统一入口与逐行定位
    lyrics-formats.js KRC / LRCX / YRC / QRC / A2 解码
    lyrics-roman.js   日语罗马音（Hepburn）转写
    lyrics-ttml.js    TTML 逐字歌词解析
    karaoke.js        逐字进度与高亮计算
    visualizer.js     实时频谱（环形频谱 + 波形，含待机动画）
    player.js         播放引擎（Web Audio：队列 / EQ / 分析 / 睡眠淡出 / 音源取链 / 媒体会话）
    crossfade.js      等功率 / 线性 / S 曲线交叉淡变
    beat-analyzer.js  离线包络、拍点与 BPM 分析
    beat-cache.js     节拍分析缓存（30 天 TTL）
    automix.js        AutoMix 拍点对齐与回落决策
    listening-modes.js 听歌模式增量参数与拍点脉冲
    palette.js        封面取色动态主题
    ambient.js        全屏封面环境光
    ui.js             DOM / 图标 / 封面 / 空态 / 列表 / 分页器组件
    settings.js       设置页（10 个分区）
    plugins-ui.js     插件管理界面
    app.js            编排层：路由 / 视图 / 搜索 / 队列 / 播放控制 / 快捷键 / 设置分发
assets/
  icon.js             自包含图标生成（zlib 编码 PNG / ICO，无需二进制资源）
  tray-icons.js       托盘单色图标
  tray-menu.js        托盘菜单模板
scripts/
  build-fonts.js      字体子集构建
  capture-readme-shots.js README 截图（Playwright）
  ui-check.js         Playwright UI 回归（104 项 + 截图）
  ui-smoke.js         全量按钮冒烟（72 项）
  check-all.js        发版门禁聚合（31 个 node-only 脚本）
```

</details>

---

## 洛雪音源系统

兼容 [LX Music 自定义源脚本](https://lxmusic.toside.cn/desktop/custom-source) 的公开接口（`globalThis.lx` 事件模型：`inited` / `request` / `updateAlert`），并在其上追加了本项目自己的 `@userVariables` 扩展：

- **沙箱执行**：音源脚本运行在 Node `vm` 沙箱，提供 `lx.request`（HTTP 全功能：headers / body / form / formData / timeout / 重定向 / 字节上限）与 `lx.utils`（buffer / crypto / zlib）；默认拒绝访问本机与私网地址（SSRF 尽力防护，可用 `allowPrivateHost` 显式放行）。注意 `vm` **不是安全边界**，只执行可信来源的脚本；
- **全平台支持**：酷我（kw）/ 酷狗（kg）/ QQ（tx）/ 网易（wy）/ 咪咕（mg）/ 汽水（qs）；
- **音质回退**：默认音质可选 FLAC 24bit / FLAC / 320K / 192K / 128K，取不到自动向下回退；
- **多源容错**：多个音源**并发**解析（单源 8 秒超时），取首个成功结果；全部失败时在 toast 中按注册顺序汇总每个音源的失败原因；
- **来源管理**：设置 → 自定义源管理，支持导入本地 `.js` / 从 URL 安装 / 启用禁用 / 删除 / **上下移调整优先级**（顺序即解析顺序，改完立即重建 registry，不需要重启）；
- **用户变量（孤男扩展）**：脚本可在文档块声明 `@userVariables`，设置页自动渲染成表单（文本 / 密码 / 数字 / 下拉 / 开关，可标必填），值持久化后在沙箱里以 `lx.userVariables` 注入，脚本重载不丢；密码类字段只写不读，接口返回一律掩码。**这不是洛雪官方 API**，是本项目自有的扩展约定；
- **更新提醒**：脚本可 `lx.send(lx.EVENT_NAMES.updateAlert, { log, updateUrl })` 提示音源更新，右下角浮层 + 卡片角标展示，可「稍后」或「忽略此版本」；`log` 必传且超过 1024 字符整条丢弃，每次运行只生效一次；
- **网络代理可控**：音源请求**默认直连，不读取系统代理环境变量**（避免本机失效代理拖垮全部音源）；需要时在「设置 → 网络代理」填写，保存即生效。

> ⚠️ `vm` 只提高利用门槛，不是安全边界。请只导入自己信任的音源脚本。

<details>
<summary><b>🔌 音源 HTTP API</b>（供二次开发，点击展开）</summary>

| 方法 | 说明 |
| --- | --- |
| `GET /api/sources` | 音源列表 + 配置 |
| `POST /api/sources/load` | 载入音源 `{ path?, url?, code? }` |
| `POST /api/sources/toggle` | 启用 / 禁用 `{ id, enabled }` |
| `POST /api/sources/remove` | 删除音源 `{ id }` |
| `POST /api/sources/quality` | 设置默认音质 `{ quality }` |
| `POST /api/sources/reorder` | 调整音源优先级 `{ ids: [] }`（顺序即解析顺序） |
| `POST /api/sources/variables` | 写入音源用户变量 `{ id, values }`（`@userVariables`，孤男扩展） |
| `POST /api/sources/ttml` | 保存 TTML 模板 `{ template }`，须为 http(s) 且含 `{id}` |
| `GET /api/lyric/ttml?id=` | 按模板取 TTML 逐字歌词（6 小时缓存，失败不缓存） |
| `POST /api/sources/proxy` | 设置网络代理 `{ proxy }`，留空 = 恢复直连 |
| `POST /api/sources/resolve` | 取播放链 `{ sourcePlatform, musicInfo, quality?, sourceId? }` |
| `POST /api/sources/action` | 通用动作 `{ action: 'musicUrl' / 'lyric' / 'pic', ... }` |
| `GET /api/platform/list` | 平台清单（含 `available` / `reason` / `playback`） |
| `GET /api/platform/search` | 单平台搜索 `{ platform, keywords, page, limit }` |
| `GET /api/platform/search-all` | 聚合搜索 `{ keywords, page, limit, sources? }`，返回合并行 + `sources[]` |
| `POST /api/platform/alternatives` | 备选来源 `{ platform, name, artist, duration }`，供「换源播放」 |
| `POST /api/platform/url` | 平台取链 `{ platform, musicInfo, name, artist, duration, quality, alternatives? }` |
| `GET /api/cache/stats` · `POST /api/cache/clear` | 缓存统计 / 一键清理（封面、取链、单平台搜索、聚合搜索） |
| `GET /api/decrypt` | 加密音频能力：支持的格式、单文件上限与解密缓存统计 |
| `POST /api/decrypt/clear` | 清空 `userData/decoded` 下的解密缓存（曲目登记不受影响） |

</details>

---

## 多平台取链策略

QQ / 酷狗 / 酷我 / 咪咕曲目的播放地址不强依赖网易云，也不强依赖音源脚本，而是四级降级：

| 顺序 | 环节 | 说明 |
| --- | --- | --- |
| 1 | 洛雪音源 | 用户启用了支持该平台的音源时优先，能给出 FLAC / 320K |
| 2 | 平台原生 | 酷狗移动端 `playInfo`、酷我 `anti.s` 匿名即可取到完整直链；QQ 在「设置 → QQ 音乐登录」扫码登录后走官方 `vkey`；网易云走本地 NCM |
| 3 | 聚合备选 | 聚合结果行内自带 `sources[]`，当前平台不成功时按相关度依次尝试其他平台的同一首（每一条都经过校验） |
| 4 | 跨平台兜底 | 按「歌名 + 歌手 + 时长」依次到网易云、酷我、酷狗检索同一首播放 |

平台取链的每个候选地址都会先用 `Range: bytes=0-65535` 探测音频头：拒绝 HTML / JSON 错误页、酷我 181521 字节试听占位、过小文件、异常码率与时长偏差过大的片段；**只有校验通过才写缓存**（缓存键包含音质，失败结果做 60 秒负缓存）。命中兜底或换了收录版本时，播放条与 toast 会明确提示实际播放来源，不会静默替换。

**为什么 QQ 不能像网易云那样本地反代**：网易云的取链接口匿名即给 128K，返回的是服务端签好名的无状态 CDN 直链；QQ 的 `vkey` 与 `uin + guid` 强绑定，匿名请求 `purl` 恒为空（实测 `104003` / `1000`），必须登录态。酷狗的 `play/songinfo` 需要 `signature`（盐值随网页版改版变化），但移动端 `playInfo` 匿名可用；酷我 `antiserver` 同样匿名可用——因此原生取链默认对酷狗、酷我开放。

**已知限制**：

- 免费收录以 128K 为主；VIP 曲目（如周杰伦原版）通常只有翻唱或其他收录版本可播；
- QQ 原生音质需扫码登录账号（设置 → QQ 音乐登录，与网易云同款扫码，两个账号可同时在线）；凭证只落本机 `userData/platform-auth.json`，过期后重新扫码即可；
- 云端歌单的增删改依赖网易云在线接口与登录态，离线模式下云歌单仍可浏览已缓存内容，但写操作会被拦截并提示。

---

## 测试与发版门禁

发版门禁由 31 个 node-only 脚本组成，共 **982 项可复现断言**；需要 Electron / Playwright 的 UI 回归仍按下方命令在本地单独运行。

```bash
npm start                        # 或 ENABLE_NCM=0 node server/index.js
node scripts/ui-check.js         # 104 项交互检查 + 截图
node scripts/ui-smoke.js         # 72 项全量冒烟（封面加载 / 分页 / 设置 / 语言切换 / 缓存 / 预取…）
node scripts/proxy-check.js      # 12 项代理机制单测
node scripts/search-guide-check.js # 19 项搜索引导与多语言检查
node scripts/platform-search-check.js --offline # 51 项聚合搜索 / 取链校验（归一化 / 合并 / 探测 / SSRF）
node scripts/platform-url-check.js # 12 项多平台取链（匹配打分 + 酷狗直链 + 四级兜底）
node scripts/version-check.js     # 5 项版本号契约（主进程 / 渲染层不重复加 v）
node scripts/source-search-check.js # 23 项音源搜索（并行回退 + 能力查询 + 汽水）
node scripts/lx-url-validate-check.js # 10 项音源取链 URL 校验（坏链拦截 + 换源兜底 + 负缓存）
node scripts/sound-sources-check.js # 17 项默认音源（页面解析 + 自动导入幂等 + 地址变更更新）
node scripts/platform-auth-check.js # 53 项平台登录态（扫码建码/轮询接线 + 原子落盘 + 凭证不外泄 + 前后端契约）
node scripts/cloud-playlist-check.js # 47 项云端歌单编辑（NCM 写接口契约 + 缓存失效 + UI 接线）
node scripts/np-overlay-check.js # 26 项详情页隔离（不透明底色 + 层叠层级 + 淡入不露底 + 队列 / 迷你模式不回归）
GUMAN_NP_URL=http://127.0.0.1:3000/ node scripts/np-overlay-check.js # 另加 7 项真实 Chromium 命中测试
node scripts/signing-check.js    # 52 项签名配置（状态机 + entitlements + 证书不入库 + CI 注入 + 配置命名）
node scripts/ci-gate-check.js    # 64 项发版门禁契约（needs 依赖 + 聚合清单 + secrets 注入 + README 版本同步）
node scripts/tray-menu-check.js  # 14 项托盘菜单（图标表 + 播放态图标切换 + 菜单项与 IPC 通路 + 模板不串味）
node scripts/hero-pages-check.js # 47 项歌手 / 专辑详情页契约（路由 + 数据归一 + 曲目表 + 空态 + 文案规范）
node scripts/source-vars-check.js    # 29 项音源用户变量（@userVariables 解析 + 归一 + 掩码 + 必填）
node scripts/source-alert-check.js   # 17 项音源更新提醒（长度上限 + 只生效一次 + URL 白名单）
node scripts/source-order-check.js   # 11 项音源优先级（配置顺序 + registry 重建）
node scripts/lyrics-formats-check.js # 52 项逐字歌词格式（KRC / LRCX / YRC / QRC / A2 + 绝对时间轴 + 多语言分节 + 罗马音）
node scripts/karaoke-check.js        # 17 项逐字进度（行进度 + 词进度 + 越界夹紧）
node scripts/ttml-check.js           # 9 项 TTML 取词（模板校验 + 缓存 TTL + 失败不缓存）
node scripts/crossfade-check.js      # 47 项交叉淡变曲线（等功率 / 线性 / S 曲线 + 窗口夹紧）
node scripts/crossfade-wiring-check.js # 36 项双实例接线契约（活跃 deck + 事件守卫 + 释放 + 睡眠互斥）
node scripts/beat-check.js           # 23 项节拍分析（包络 / 拍点 / BPM / 拍点网格）
node scripts/beat-cache-check.js     # 21 项节拍缓存（键格式 + 30 天 TTL + 损坏 JSON + 截断）
node scripts/automix-check.js        # 31 项 AutoMix（拍点对齐 + 偏移上限 + 三分支决策 + 回落）
node scripts/listening-modes-check.js # 42 项听歌模式（增量参数 + 脉冲 + 减少动态 + 安全夹紧）
node scripts/ncm-check.js            # 51 项 ncm 容器（双向自测 + SHA-256 钉死 + 截断）
node scripts/mp4-cenc-check.js       # 40 项汽水 MP4-CENC（多 mdat + subsample + cbcs 拒绝）
node scripts/qmc-check.js            # 55 项 qmc / tm2 / kwm（表双射 + 256 往返 + 容器头）
node scripts/ffmpeg-check.js         # 37 项 FFmpeg 重排（参数固定 + 超时 + 路径穿越 + .part 清理）
node scripts/plugins-check.js        # 57 项插件宿主（白名单 + 超长拒绝 + 定时器清理 + innerHTML 断言）
npm run check:syntax             # 全量 JS 语法检查（跨平台，Node 实现）
npm run check:all               # 发版门禁：聚合 31 个 node-only 回归脚本，任一失败即退出非零
npx electron scripts/tray-check.js # 15 项托盘图标（ICO 空图回归 + 真实托盘坐标 + 托盘菜单构建）
npx electron scripts/cache-check.js # 7 项磁盘缓存（写入 → 统计 → 清理 → 幂等）
node scripts/cache-e2e.js         # 7 项真机存储区验证（需图形界面，走完整 IPC）
```

覆盖范围：实时搜索 / 切 tab / 播放 / 拖拽进度 / 收藏 / 队列 / 歌词浮层 / 声场 EQ 与睡眠 / 本地音频导入播放 / 迷你模式 / 响应式布局 / 全部设置分区 / 封面真实加载断言 / 运行时 console 错误检查。截图输出到 `scripts/shots/`。

---

## 路线图

- [x] **多平台搜索**：聚合 / 网易云 / QQ 音乐 / 酷狗 / 酷我 / 咪咕直接检索，汽水经洛雪音源；跨平台合并去重、来源徽标、一键换源
- [x] **歌单云同步 / 账号登录**：扫码 + 手机验证码 + 邮箱密码，云歌单直接播放
- [x] **macOS / Linux 安装包**：dmg / zip / AppImage / deb，由 GitHub Actions 三平台矩阵构建
- [x] **音效链扩展**：空间音频（M/S 加宽 + 卷积混响 + 压缩）与 5 套场景预设
- [x] 咪咕原生搜索；汽水搜索需先导入支持其搜索的洛雪音源
- [x] **离线下载管理**：在线歌曲连同歌词、封面落盘本地曲库，断网或上游失效照样能播；支持下载路径、命名方式、配额自动清理
- [x] **平台健康主动探测**：定时探测各平台搜索 / 取链可用性并持久化，首屏横幅提示「哪个平台从何时开始不可用」，设置页可看状态 / 故障记录、手动立即检测
- [x] **音源取链 URL 校验与自动兜底**：取链结果做内容探测，死链 / 过期链自动切下一音源，全失败转交原生 + 跨平台兜底；播放失败自动换源重试一次
- [x] **默认音源出厂内置 + 洛雪列表定时探测**：首次启动自动导入六音 / LX 官方 / Flower / Huibq / JuheApi 五个社区音源并启用，定时探测 lxmusic.ijinshan.com 音源列表页同步最新地址，设置页可手动立即更新
- [x] **歌单双向编辑 + QQ 登录 UI**：客户端内新建 / 重命名 / 删除云端歌单，云端歌单加歌与移出歌曲，改动实时写回网易云账号；设置页扫码登录 QQ 音乐（与网易云同款交互，两个账号可同时在线），扫码确认后自动提取 `uin` / `qm_keyst` 落盘生效，不再需要手改 `platform-auth.json`
- [x] **全站 UI 改版**：统一的 hero 区块、卡片与骨架屏节奏，生产 / 播放队列 / 设置全部对齐同一套间距与层级，深色底不再有半透明糊底
- [x] **托盘菜单重做**：自绘单色图标替代 emoji，播放 / 暂停随播放状态换图标，菜单项与播放器共用一条 IPC 通路，迷你模式与显示 / 隐藏分离
- [x] **歌手 / 专辑详情页**：歌手页（头像 + 简介 + 热门歌曲 + 全部专辑）与专辑页（封面 + 发行信息 + 整轨列表），都可一键播放全部 / 加入队列
- [x] **动态主题**：封面取色写入 `--pal-*`，侧栏光晕、播放条、歌词页背景与频谱联动，设置页可关闭
- [x] **发版测试门禁**：tag 触发的 release 流水线自带 `test` job（语法检查 + 31 个 node-only 回归脚本），三平台构建与发布均 `needs: test`，测试不过绝不出包
- [x] **音源导入对齐**：用户变量表单（`@userVariables`，孤男扩展）、`updateAlert` 更新提醒、音源优先级排序
- [x] **逐字歌词对齐**：KRC / LRCX / YRC / QRC 解码 + TTML 外挂模板 + 按词时间轴的逐字流光
- [x] **播放引擎对齐**：双 deck 交叉淡变（等功率 / 线性 / S 曲线）、无缝衔接、离线节拍分析与 AutoMix 拍点对齐
- [x] **听歌模式**：舒缓 / 专注 / 驾驶 / 律动四套增量音效预设，随节拍脉冲并与减少动态设置联动
- [x] **可选媒体与扩展能力**：加密音频解码库（ncm / qmc / kwm / tm2 / tm6 / MP4-CENC）、用户自备 FFmpeg 的 faststart 重排、受限本地插件宿主
- [x] **代码签名 / 公证链路**：`electron-builder.config.js` 按凭据动态启用 Windows SHA256 + RFC3161 时间戳签名、macOS Developer ID + hardened runtime + 公证；未配置证书时自动降级为未签名构建，证书绝不入库
- [x] **应用内自动更新**：`electron-updater` + GitHub Releases 源，发布新版本后启动即提示
- [x] **加密音频接入播放器**：本地音乐页可直接拖入 ncm / qmc / mflac / mgg / kwm / tm2 / tm6 等加密文件，导入时解密为普通音频并写入内容寻址缓存；列表显示解密徽标，缓存可一键清理，明文丢失会在启动时按原文件重建
- [x] **更完整的逐字歌词源**：A2 增强 LRC、网易云 YRC 绝对时间轴、KRC `[language:]` 多语言分节自动归并译文，以及日语 Hepburn 罗马音注音（平台 `romalrc` 优先，本地转写兜底）
- [ ] **Windows 云签名**：接入云签名服务并补齐 CI 后置签名 step

---

## ❓ FAQ

<details>
<summary><b>为什么有的歌放不出来？</b></summary>

网易云部分 VIP 曲目 `/song/url` 返回空地址；导入音源后绝大多数歌曲可经音源取链播放。全部音源失败时会提示每个音源的原因。
</details>

<details>
<summary><b>音源失效了怎么办？</b></summary>

音源上游由第三方维护，可能失效。应用会自动跳过失败音源尝试下一个；你也可以在「设置 → 自定义源管理」停用失效源、换用新源。
</details>

<details>
<summary><b>为什么装完打不开 / SmartScreen 拦截？</b></summary>

仓库不含代码签名证书，默认产物未签名。SmartScreen 提示时点击「更多信息 → 仍要运行」，macOS 则在「系统设置 → 隐私与安全性」放行。要显示已验证的发布者并消除 macOS Gatekeeper 拦截，按 [docs/code-signing.md](docs/code-signing.md) 申请证书：macOS 配好 Secrets 即自动签名 + 公证；Windows 需选云签名服务并补一个 CI 后置签名步骤。注意签名不能让 SmartScreen 警告立刻消失——新证书的发布者信誉需要随下载量积累几周，OV / IV / EV 都一样。
</details>

<details>
<summary><b>缓存占了多少空间？能清吗？</b></summary>

「设置 → 存储」会显示磁盘缓存占用（封面、字体、接口响应），可一键清理，也可设上限（256MB / 512MB / 1GB / 2GB / 不限）——超过上限会在后台自动裁剪。清理**只删 HTTP 缓存**，不动登录状态、歌单、下载文件与音源配置。
</details>

<details>
<summary><b>启动后闪退 / 界面全黑？</b></summary>

极少数显卡驱动会让 Electron 的 GPU 进程反复崩溃（日志里是 `GPU process isn't usable`）。用环境变量 `GUMAN_DISABLE_GPU=1` 启动可绕过（把 GPU 拉进主进程），界面与播放功能不受影响。
</details>

<details>
<summary><b>需要代理吗？</b></summary>

默认直连，且**不读取系统代理环境变量**（防止本机失效代理拖垮音源加载）。如果你的网络必须经代理访问音源接口，在「设置 → 网络代理」填写即可，保存即生效。
</details>

<details>
<summary><b>本地音乐重启后还在吗？</b></summary>

收藏、播放历史、搜索历史、设置均跨会话持久化；本地音乐导入目前为会话级（浏览器 objectURL 限制），重启后需重新导入。
</details>

<details>
<summary><b>逐字歌词支持到什么程度？</b></summary>

支持酷狗 KRC、酷我 LRCX、QQ 音乐 YRC / QRC、A2 增强 LRC（`[mm:ss.xx]<mm:ss.xx>字`），以及 TTML（需自备模板）。KRC 里的 `[language:...]` 多语言分节会自动把后续分节并入译文；网易云 YRC 的词标签按绝对毫秒解析，QQ QRC 仍按相对偏移解析。含假名的歌词行可开启「日语歌词罗马音注音」：优先使用平台 `romalrc`，没有时本地按 Hepburn 转写（含促音、拨音与拗音）。**没有内置 TTML 曲库**——`amll-ttml-db` 之类需要你自行部署或在设置页填一个含 `{id}` 的 http(s) 模板地址，否则不会发起任何请求。非逐字格式（普通 LRC）退回整行均分填充；个别平台的私有变体解析不出词级时间时会静默回落 LRC，不会让歌词整片空白。
</details>

<details>
<summary><b>支持加密音频解密 / AutoMix 吗？</b></summary>

加密音频已经接入播放器：ncm / qmc / mflac / mgg / kwm / tm2 / tm6 以及汽水 MP4 `cenc` 可以直接拖进「本地音乐」，导入时解密成普通音频落在 `userData/decoded`，之后 Range、seek、频谱与 AutoMix 全部走普通文件。缓存按「原路径 + 大小 + mtime」寻址，源文件改动自动换新；单文件上限 256 MB，`cbcs` 与 DRM 不支持。导入失败会给出「缺少密钥 / 文件不完整 / 版本不支持」等具体原因，而不是笼统报错。AutoMix、离线节拍分析、交叉淡变和无缝衔接已实现，其中交叉淡变默认 `0` 秒、AutoMix 默认关闭，需要在设置页显式开启。
</details>

<details>
<summary><b>数据存在哪里？会上传吗？</b></summary>

设置、收藏、历史、队列、本地曲库索引与平台凭证都只落在本机 `userData`；音源请求由本机后端转发，不经过项目维护者的服务器。项目没有自建账号系统，登录的是网易云官方接口。
</details>

---

## 第三方鸣谢

以下项目在协议、格式、算法与视觉方向上提供了参考。除「运行时与构建依赖」外，本仓库未直接打包其代码，相关能力均为独立实现；如果你在自己的分发中使用了这些项目，请同时遵循它们各自的许可证。

| 项目 | 在本项目中的角色 |
| --- | --- |
| [missuo/kumone](https://github.com/missuo/kumone) | 上游项目与产品方向参考 |
| [youshen2/MeloX](https://github.com/youshen2/MeloX) | 播放引擎、AutoMix、逐字歌词与滚动动效参考 |
| [mjhydri/BeatNet](https://github.com/mjhydri/BeatNet) | AutoMix 节拍分析模型与参数参考（未随包分发） |
| [dimitris-c/AudioStreaming](https://github.com/dimitris-c/AudioStreaming) | 流式播放思路参考 |
| [amll-dev/amll-ttml-db](https://github.com/amll-dev/amll-ttml-db) | TTML 逐字歌词格式参考（不内置曲库，需自备模板） |
| [WXRIW/Lyricify-Lyrics-Helper](https://github.com/WXRIW/Lyricify-Lyrics-Helper) | 歌词获取与 KRC 解码参考 |
| [sodahub-org/libresoda](https://github.com/sodahub-org/libresoda) · [guohuiyuan/music-lib](https://github.com/guohuiyuan/music-lib) | 加密音频解密算法参考 |
| [Mintcolour/bodian-music-api](https://github.com/Mintcolour/bodian-music-api) | `lrcx` 逐字歌词解码参考 |
| [XIaodou0416/Beans-Music](https://github.com/XIaodou0416/Beans-Music) | 平台数据模型与错误类型参考 |
| [sodahub-org/sodam](https://github.com/sodahub-org/sodam) | 听歌模式图标与交互参考 |
| [lucide-icons/lucide](https://github.com/lucide-icons/lucide) | 界面图标风格参考（实际图标为自绘 SVG） |
| [sparkle-project/Sparkle](https://github.com/sparkle-project/Sparkle) | macOS 自动更新方案参考（本项目实际使用 `electron-updater`，未引入 Sparkle） |
| [chthollyphile/folia-major](https://github.com/chthollyphile/folia-major) | 插件能力接口与数据形状参考 |
| [lyswhut/lx-music-mobile](https://github.com/lyswhut/lx-music-mobile) | 自定义音源脚本协议参考 |
| [jiajia2222/Moumusic](https://github.com/jiajia2222/Moumusic) | 自定义音源导入与 JavaScriptCore 承载参考 |
| [jayfunc/BetterLyrics](https://github.com/jayfunc/BetterLyrics) | 流光背景与歌词高亮视觉参考 |
| [FFmpeg/FFmpeg](https://github.com/FFmpeg/FFmpeg) | MP4 重排参数与思路参考（用户自备二进制） |

**运行时与构建依赖：** [Electron](https://www.electronjs.org/) · [Express](https://expressjs.com/) · [NeteaseCloudMusicApi](https://github.com/Binaryify/NeteaseCloudMusicApi) · [electron-updater](https://github.com/electron-userland/electron-builder) · [opencc-js](https://github.com/nk2028/opencc-js) · [electron-builder](https://www.electron.build/) · [Playwright](https://playwright.dev/) · [@fontsource](https://fontsource.org/)（Anton / IBM Plex Sans / IBM Plex Mono / Noto Sans SC，自托管字体许可证见 [NOTICE.txt](renderer/assets/fonts/NOTICE.txt)）

---

## 🤝 参与贡献

欢迎 Issue 与 PR：

1. Fork → 新建分支（`feat/xxx`）→ 提交；
2. UI 改动请附 `node scripts/ui-smoke.js` 通过的说明或截图；
3. 涉及音源的改动请勿提交任何音源脚本本身（见下方免责声明）；
4. 提交前至少跑一遍 `npm run check:syntax` 与 `npm run check:all`。

---

## ⚠️ 免责声明

- 本项目的**在线曲库能力依赖第三方非官方网易云接口**，仅供学习研究；请遵守相关平台服务条款，勿用于商业或侵权用途；
- 本项目**不分发、不内置任何音源脚本**；音源由用户自行导入，其可用性与内容由第三方维护，与本项目无关；
- 音乐版权归原作者所有，请支持正版。

## 📄 开源许可

[MIT](LICENSE) © 孤男音乐

字体资源（Anton / IBM Plex Sans / IBM Plex Mono / Noto Sans SC）经 [@fontsource](https://fontsource.org/) 自托管，遵循各自的开源许可，详见 [NOTICE.txt](renderer/assets/fonts/NOTICE.txt)。

<div align="center">

**如果这个项目对你有帮助，欢迎点一个 ⭐ Star**

</div>
