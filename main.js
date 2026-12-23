'use strict';
/**
 * 孤男音乐 · Electron 主进程
 *  - 启动同进程后端（server/index.js）：托管 UI + /api（在线网易云 / 离线示例），端口动态分配
 *  - 无边框窗口 + 自定义标题栏（min/max/close/mini 经 IPC）
 *  - 系统托盘驻留、媒体键（Windows app-command + 全局快捷键）、托盘播放控制
 *  - 电源阻止（播放防休眠）、任务栏进度条、窗口尺寸预设、下载落盘、桌面歌词窗口
 *  - 首启用户协议确认、主进程日志落盘（userData/logs）、自动更新（打包后）
 */
const { app, BrowserWindow, Tray, Menu, nativeImage, nativeTheme, globalShortcut, ipcMain, dialog, shell, screen, powerSaveBlocker, session, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const iconMod = require('./assets/icon');
const trayIcons = require('./assets/tray-icons');
const trayMenu = require('./assets/tray-menu');
const mainLog = require('./main-log');

let mainWindow = null;
let tray = null;
let quitting = false;
let miniMode = false;
let playingState = false;   // 渲染层上报的播放状态，用于托盘菜单「播放/暂停」文案联动
let normalBounds = null;
let lyricWindow = null;      // 桌面歌词窗口
let powerBlockerId = null;   // 电源阻止句柄
let hostServer = null;       // 同进程后端（server/index.js），getPort() 取实际端口
let bootError = null;        // 后端加载/启动失败的原始异常，用于启动阶段提示

// 传给每个窗口 preload 的元数据（preload 环境没有 app 模块，
// 读 app.isPackaged/app.getVersion 会让 preload 整体崩掉、window.gm 消失）
// 版本号只传裸版本（1.2.1），前缀 v 由渲染层统一加 —— 两边都加会出现「v v1.2.1」。
const gumanMetaArgs = () => [`--guman-meta=${app.getVersion()}|${app.isPackaged ? '0' : '1'}`];

// 窗口尺寸预设（与设置页 → 基本设置 → 窗口尺寸 对应）
const WINDOW_SIZES = {
  sm: { width: 1000, height: 680 },
  md: { width: 1200, height: 780 },
  lg: { width: 1360, height: 860 },
  xl: { width: 1560, height: 940 },
};

// ---- 单实例锁（必须在启动后端之前）----
// 显卡驱动异常（GPU 进程反复崩溃导致应用直接退出）时的逃生开关，必须在 ready 之前调用。
// 仅关掉硬件加速不够：Electron 仍会 fork 独立 GPU 进程，崩的正是它，所以把 GPU 拉进主进程。
if (process.env.GUMAN_DISABLE_GPU === '1') {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('in-process-gpu');
  app.commandLine.appendSwitch('disable-software-rasterizer');
}
// 独立数据目录（多开调试 / 自动化测试用）：必须在申请单实例锁之前设置，
// 否则两个实例会抢同一个锁文件，后来者直接退出。
if (process.env.GUMAN_USER_DATA_DIR) {
  try { app.setPath('userData', process.env.GUMAN_USER_DATA_DIR); } catch (_) { /* 路径非法就退回默认 */ }
}
// 若已有实例在跑（含托盘驻留），直接退出：不重复拉起后端、不争抢 Chromium 缓存
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    // 用户再次启动时，把已有实例的窗口从托盘唤出
    if (mainWindow) { mainWindow.show(); mainWindow.focus(); }
    if (tray) tray.displayBalloon({ title: '孤男音乐', content: '程序已在运行，窗口可能最小化在系统托盘。' });
  });

  // Windows 的托盘气泡/通知需要 AppUserModelID 才能投递，且任务栏分组依赖它。
  // 必须与 electron-builder 的 appId 一致，否则安装版通知会静默丢弃。
  if (process.platform === 'win32') app.setAppUserModelId('com.guman.music');

  // 默认启用在线网易云曲库；设置 ENABLE_NCM=0 可强制离线示例模式
  if (!('ENABLE_NCM' in process.env)) process.env.ENABLE_NCM = '1';
  // 把 Electron userData 目录传给后端，用于持久化音源脚本与配置
  process.env.GUMAN_USER_DATA = app.getPath('userData');

  // 日志落盘：打包后开发者工具不可见，用户侧故障诊断全靠 userData/logs/guman.log
  mainLog.init(path.join(app.getPath('userData'), 'logs'));
  const nativeConsole = {
    log: console.log.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console),
    info: (console.info || console.log).bind(console),
  };
  console.log = (...a) => { nativeConsole.log(...a); mainLog.log(...a); };
  console.warn = (...a) => { nativeConsole.warn(...a); mainLog.warn(...a); };
  console.error = (...a) => { nativeConsole.error(...a); mainLog.error(...a); };
  console.info = (...a) => { nativeConsole.info(...a); mainLog.log(...a); };
  // 全局兜底：未捕获异常/未处理拒绝只记录不崩溃（播放不能因一处缺陷整体退出）
  process.on('uncaughtException', (e) => mainLog.error('uncaughtException:', e));
  process.on('unhandledRejection', (reason) => mainLog.error('unhandledRejection:', reason));

  // 启动后端（同进程 express，端口动态分配）；实际端口经 hostServer.getPort() 获取
  // require('./server') 里任何一个模块 require 失败都会让整进程崩掉、窗口永远不出现。
  // 这里兜住并记下原因，等 ready 阶段弹窗告知用户，而不是「点了没反应」。
  try {
    hostServer = require('./server');
  } catch (e) {
    bootError = e;
    mainLog.error('[boot] 后端模块加载失败:', e);
  }
}

// 等待后端监听完成（动态端口已确定）；超时/失败返回 false
function waitForServer(timeoutMs = 20000) {
  if (!hostServer || !hostServer.ready) {
    const e = bootError || new Error('本地服务不可用');
    console.error('[boot] 后端未就绪:', e);
    return Promise.resolve(false);
  }
  return Promise.race([
    hostServer.ready,
    new Promise((_, reject) => setTimeout(() => reject(new Error('后端启动超时')), timeoutMs)),
  ]).then(() => true).catch((e) => { console.error('[boot] 后端启动失败:', e); return false; });
}

/* ---------- 图标解码 ----------
 * 坑：Windows 下 nativeImage.createFromBuffer 走 Chromium 的 PNG/JPEG 解码器，
 * 喂 ICO 容器会解出 0x0 空图（实测 empty=true）。拿它建 Tray 不会报错，
 * 但托盘里只有一个「看不见的空白占位」—— 表现为安装版没有托盘图标。
 * 所以运行时一律用 PNG buffer；ICO 只交给 electron-builder 写进 exe 资源。
 */
function pngIcon(size) {
  try {
    const img = nativeImage.createFromBuffer(iconMod.buildPng(size));
    return img && !img.isEmpty() ? img : null;
  } catch (e) {
    mainLog.warn('图标解码失败:', e && e.message);
    return null;
  }
}

// 窗口/任务栏图标：256px PNG，由系统按 DPI 缩放
function windowIcon() {
  return pngIcon(256) || undefined;
}

// 托盘图标：Windows 用 32px（系统再缩到 16），macOS 菜单栏用 22pt
function trayIcon() {
  return pngIcon(process.platform === 'darwin' ? 22 : 32);
}

// ---- 托盘菜单图标 ----
// 菜单项用自绘 16×16 单色 PNG 而不是 emoji/几何字符：
//   · Windows 托盘菜单按系统 UI 字体渲染，emoji 会变彩色表情，精简字体下还会掉成豆腐块；
//   · ▶ / ⏸ / ⏭ 各字体 advance width 不一致，右侧 accelerator 提示会左右抖动。
// 图标按深浅色主题取反，且结果缓存 —— 托盘菜单每次状态变化都会整体重建，
// 不缓存就会在切歌/播放暂停时反复做 PNG 编码。
const trayIconCache = new Map();
function trayMenuIcon(name) {
  const dark = nativeTheme.shouldUseDarkColors;
  const key = `${name}:${dark ? 'd' : 'l'}`;
  const hit = trayIconCache.get(key);
  if (hit) return hit;
  let img = null;
  try {
    img = nativeImage.createFromBuffer(trayIcons.buildIconPng(name, {
      size: 32,                                   // 16 DIP × 2 缩放手柄
      color: dark ? '#f2efe9' : '#26241f',
    }));
    if (img.isEmpty()) img = null;
  } catch (e) {
    mainLog.warn(`[tray] 菜单图标 ${name} 生成失败:`, e && e.message);
  }
  trayIconCache.set(key, img);
  return img;
}

// 当前曲目（渲染层 trackchange 上报），托盘菜单顶部展示
let trayTrack = { name: '', artist: '' };

// ---- 托盘菜单 ----
// 结构：曲目行（不可点）→ 显隐 → 播放控制 → 迷你模式 → 退出。
// 文案随实时状态变化，并用 accelerator 提示窗口内真实快捷键（与渲染层 bindKeys 一致）。
function buildTrayMenu() {
  const template = trayMenu.buildTrayTemplate(
    { visible: !!(mainWindow && mainWindow.isVisible()), playing: playingState, mini: miniMode, track: trayTrack },
    trayMenuIcon,
    {
      toggleWindow: toggleTrayWindow,
      toggle: () => mainWindow?.webContents.send('player:control', 'toggle'),
      next: () => mainWindow?.webContents.send('player:control', 'next'),
      prev: () => mainWindow?.webContents.send('player:control', 'prev'),
      toggleMini: () => { toggleMiniMode(); refreshTrayMenu(); },
      quit: () => { quitting = true; app.quit(); },
    },
  );
  return Menu.buildFromTemplate(template);
}

// 显示/隐藏主窗口（托盘单击与菜单项共用），切换后刷新菜单文案
function toggleTrayWindow() {
  if (!mainWindow) return;
  if (mainWindow.isVisible()) mainWindow.hide();
  else mainWindow.show();
  refreshTrayMenu();
}

// 托盘存在时重建菜单（播放状态、窗口显隐、迷你模式变化后调用）
function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  try { tray.setContextMenu(buildTrayMenu()); } catch (_) { /* 托盘已失效，忽略 */ }
}

function createTray() {
  const icon = trayIcon();
  if (!icon) {
    mainLog.error('[tray] 图标解码为空，托盘将不可见');
    return;
  }
  try {
    tray = new Tray(icon);
  } catch (e) {
    mainLog.error('[tray] 创建失败:', e && e.message);
    return;
  }
  tray.setToolTip('孤男音乐');
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', toggleTrayWindow);
}

// 渲染层上报播放状态：用于托盘菜单「播放/暂停」文案随状态联动
ipcMain.on('player:state', (_e, playing) => {
  const next = !!playing;
  if (next === playingState) return;
  playingState = next;
  refreshTrayMenu();
});

// 渲染层切歌时上报曲名/艺人：托盘菜单顶部展示当前曲目
ipcMain.on('player:track', (_e, payload) => {
  const next = {
    name: String((payload && payload.name) || ''),
    artist: String((payload && payload.artist) || ''),
  };
  if (next.name === trayTrack.name && next.artist === trayTrack.artist) return;
  trayTrack = next;
  if (tray && !tray.isDestroyed()) {
    tray.setToolTip(next.name ? `孤男音乐 · ${next.name}${next.artist ? ` — ${next.artist}` : ''}` : '孤男音乐');
  }
  refreshTrayMenu();
});

// 插件通知：走系统通知中心，标题与正文都做长度截断，避免插件塞入超长内容
ipcMain.on('plugins:notify', (_e, payload) => {
  if (!Notification.isSupported()) return;
  const title = String((payload && payload.title) || '孤男音乐插件').slice(0, 80);
  const body = String((payload && payload.body) || '').trim().slice(0, 300);
  if (!body) return;
  new Notification({ title, body }).show();
});

// 系统深浅色切换后菜单图标要取反，缓存作废
function onThemeUpdated() {
  trayIconCache.clear();
  refreshTrayMenu();
}

function createWindow() {
  const icon = windowIcon();

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 940,
    minHeight: 620,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#080b10',
    icon,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      additionalArguments: gumanMetaArgs(),
    },
  });

  mainWindow.loadURL(`http://127.0.0.1:${hostServer.getPort()}/`);
  mainWindow.once('ready-to-show', () => mainWindow.show());

  // 最大化状态同步给渲染层（用于切换最大化/还原图标）
  mainWindow.on('maximize', () => mainWindow?.webContents.send('window:max-state', true));
  mainWindow.on('unmaximize', () => mainWindow?.webContents.send('window:max-state', false));

  // 渲染进程崩溃/无响应：落盘诊断（打包后唯一可见的线索）
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    mainLog.error('render-process-gone:', JSON.stringify(details));
  });
  mainWindow.on('unresponsive', () => mainLog.warn('主窗口无响应'));
  // 渲染层 console 错误落盘：打包后用户侧前端异常的唯一诊断来源
  mainWindow.webContents.on('console-message', (_e, level, message, line, source) => {
    if (level >= 3) mainLog.error(`[renderer] ${source}:${line} ${message}`);
  });

  // 页面内 target=_blank / window.open 一律交给系统浏览器
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // 关闭改为最小化到托盘（除非真正退出）
  mainWindow.on('close', (e) => {
    if (quitting) return;
    // 托盘不可用时隐藏窗口等于「程序凭空消失」，找不到任何入口 —— 此时按退出处理
    if (!tray || tray.isDestroyed()) { quitting = true; return; }
    e.preventDefault();
    mainWindow.hide();
  });

  // Windows 媒体键
  mainWindow.on('app-command', (_e, cmd) => {
    const map = {
      'media-play-pause': 'toggle',
      'media-nexttrack': 'next',
      'media-prevtrack': 'prev',
    };
    if (map[cmd]) mainWindow.webContents.send('player:control', map[cmd]);
  });

  createTray();
  maybeShowTrayTip();
}

/* Windows 11 默认把新出现的托盘图标折叠进任务栏的「^」溢出区，
 * 用户第一次启动会以为程序「根本没有托盘图标」。首次运行给一次说明，之后不再打扰。 */
function maybeShowTrayTip() {
  if (process.platform !== 'win32' || !tray) return;
  try {
    const flag = path.join(app.getPath('userData'), '.tray-tip-shown');
    if (fs.existsSync(flag)) return;
    fs.writeFileSync(flag, new Date().toISOString());
    setTimeout(() => {
      if (!tray || tray.isDestroyed()) return;
      tray.displayBalloon({
        title: '孤男音乐已驻留系统托盘',
        content: '关闭窗口后程序仍在后台播放。若右下角看不到图标，点任务栏的 ^ 展开后把图标拖出来固定即可。',
      });
    }, 2500);
  } catch (e) {
    mainLog.warn('[tray] 首次提示失败:', e && e.message);
  }
}

// ---- IPC：渲染层 → 主进程 ----
ipcMain.on('window:minimize', () => mainWindow?.minimize());
ipcMain.on('window:maximize', () => (mainWindow?.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize()));
ipcMain.on('window:close', () => mainWindow?.close());
ipcMain.on('window:mini', () => { if (!miniMode) toggleMiniMode(); });
ipcMain.handle('window:toggleMini', () => toggleMiniMode());
ipcMain.handle('window:isMax', () => mainWindow?.isMaximized() || false);

// 窗口尺寸预设：按当前屏幕居中缩放，避免超出工作区
ipcMain.handle('window:setSize', async (_e, key) => {
  const size = WINDOW_SIZES[key];
  if (!mainWindow || !size) return false;
  if (miniMode) { normalBounds = { ...normalBounds, ...size }; return true; }
  try {
    const work = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const w = Math.min(size.width, Math.max(940, work.width - 40));
    const h = Math.min(size.height, Math.max(620, work.height - 40));
    const x = Math.round(work.x + (work.width - w) / 2);
    const y = Math.round(work.y + (work.height - h) / 2);
    mainWindow.setBounds({ x, y, width: w, height: h });
    return true;
  } catch (_) { return false; }
});

// 播放防休眠：开始播放时启用，停止/退出时释放
ipcMain.handle('power:preventSleep', async (_e, on) => {
  try {
    if (on && powerBlockerId == null) {
      powerBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    } else if (!on && powerBlockerId != null) {
      powerSaveBlocker.stop(powerBlockerId);
      powerBlockerId = null;
    }
    return powerBlockerId != null;
  } catch (_) { return false; }
});

// 任务栏进度条：ratio 0~1，null/负值清除
ipcMain.on('taskbar:progress', (_e, ratio) => {
  if (!mainWindow) return;
  try {
    if (typeof ratio === 'number' && ratio >= 0) {
      mainWindow.setProgressBar(Math.max(0, Math.min(1, ratio)), { mode: 'normal' });
    } else {
      mainWindow.setProgressBar(-1);
    }
  } catch (_) { /* 非 Windows 平台忽略 */ }
});

// 迷你模式：保存原窗口尺寸 → 缩成 400×120 的悬浮小条；再次调用还原
function toggleMiniMode() {
  if (!mainWindow) return false;
  try {
    if (!miniMode) {
      normalBounds = mainWindow.getNormalBounds ? mainWindow.getNormalBounds() : mainWindow.getBounds();
      miniMode = true;
      mainWindow.setMinimumSize(340, 100);
      const [x, y] = mainWindow.getPosition();
      mainWindow.setBounds({ x, y, width: 400, height: 120 });
      mainWindow.setAlwaysOnTop(true, 'floating');
    } else {
      miniMode = false;
      mainWindow.setAlwaysOnTop(false);
      mainWindow.setMinimumSize(940, 620);
      if (normalBounds) mainWindow.setBounds(normalBounds);
      else mainWindow.setSize(1200, 780);
    }
  } catch (e) {
    console.log('[window] 迷你模式切换失败:', e.message);
  }
  refreshTrayMenu();   // 迷你模式由渲染层（快捷键 M / 按钮）切换时，同步托盘勾选状态
  return miniMode;
}
ipcMain.on('open:external', (_e, url) => { if (typeof url === 'string') shell.openExternal(url); });
ipcMain.handle('dialog:openFile', async (_e, opts = {}) => {
  const { dialog } = require('electron');
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: opts.filters || [{ name: 'JavaScript', extensions: ['js'] }],
  });
  return result.canceled ? null : result.filePaths[0] || null;
});

// 本地曲库导入：返回绝对路径数组（渲染层 File 对象拿不到路径，需走系统对话框）
// 加密格式也放进同一个选择器：导入时由后端解密落盘，用户不需要先手动转换
const AUDIO_FILTERS = [
  {
    name: '音频与加密音频',
    extensions: [
      'mp3', 'flac', 'wav', 'ogg', 'm4a', 'aac', 'opus', 'ape', 'dsf', 'dff',
      'ncm',
      'qmc', 'qmc0', 'qmc2', 'qmc3', 'qmc4', 'qmc6', 'qmc8', 'qmcflac', 'qmcogg',
      'mflac', 'mflac0', 'mgg', 'mgg0', 'mgg1', 'mggl',
      'kwm', 'tm2', 'tm6',
      'bkcmp3', 'bkcm4a', 'bkcflac', 'bkcwav', 'bkcape', 'bkcogg', 'bkcwma',
    ],
  },
  { name: '全部文件', extensions: ['*'] },
];
ipcMain.handle('dialog:openMusicFiles', async () => {
  const { dialog } = require('electron');
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    filters: AUDIO_FILTERS,
  });
  return result.canceled ? [] : result.filePaths;
});
ipcMain.handle('dialog:openMusicDir', async () => {
  const { dialog } = require('electron');
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? null : result.filePaths[0] || null;
});

/* ---------- 下载 ---------- */
// 选择下载目录
ipcMain.handle('dialog:pickDir', async () => {
  const { dialog } = require('electron');
  const result = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? null : result.filePaths[0] || null;
});

/* ---------- 首启用户协议 ---------- */
// 首次启动展示使用声明与免责条款，同意后写标记文件；直接关窗视为不同意并退出。
const AGREEMENT_FILE = path.join(app.getPath('userData'), '.agreed');
let agreementWindow = null;
let agreementResolver = null;

function ensureAgreement() {
  return new Promise((resolve) => {
    try { if (fs.existsSync(AGREEMENT_FILE)) return resolve(true); } catch (_) { /* ignore */ }
    agreementResolver = resolve;
    try {
      agreementWindow = new BrowserWindow({
        width: 620,
        height: 660,
        resizable: false,
        minimizable: false,
        maximizable: false,
        title: '使用声明',
        icon: nativeImage.createFromBuffer(iconMod.getIconBuffers().ico),
        backgroundColor: '#080b10',
        // 隐藏菜单栏（设置项而非方法调用：Electron 新版本已移除 setMenuBarVisible）
        autoHideMenuBar: true,
        webPreferences: {
          preload: path.join(__dirname, 'preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
          additionalArguments: gumanMetaArgs(),
        },
      });
      agreementWindow.loadFile(path.join(__dirname, 'renderer/agreement.html'));
      // 兜底决策通道：页面 preload 失效时用 hash 导航传递决定（见 agreement.html decide()）
      agreementWindow.webContents.on('did-navigate-in-page', (_e, url) => {
        if (/agreement\.html#agree$/.test(url)) agreementDecide(true);
        else if (/agreement\.html#decline$/.test(url)) agreementDecide(false);
      });
      // 渲染进程报错落盘：打包后用户侧协议窗异常的唯一诊断来源
      agreementWindow.webContents.on('console-message', (_e, level, message, line, source) => {
        if (level >= 2) mainLog.warn(`[agreement] ${source}:${line} ${message}`);
      });
      agreementWindow.on('closed', () => {
        const r = agreementResolver;
        agreementResolver = null;
        agreementWindow = null;
        if (r) r(false);
      });
    } catch (e) {
      // 协议窗建不起来也不能挡住主程序：记录后放行
      mainLog.error('[agreement] 创建协议窗失败，跳过:', e);
      agreementResolver = null;
      agreementWindow = null;
      resolve(true);
    }
  });
}

ipcMain.handle('agreement:decide', (_e, ok) => {
  agreementDecide(!!ok);
  return true;
});

// 统一的协议决策出口（IPC 与 hash 兜底通道都汇到这里；只生效一次）
function agreementDecide(ok) {
  if (ok) {
    try { fs.writeFileSync(AGREEMENT_FILE, new Date().toISOString()); } catch (e) { mainLog.warn('写入协议标记失败:', e.message); }
  }
  const r = agreementResolver;
  agreementResolver = null;
  if (agreementWindow && !agreementWindow.isDestroyed()) agreementWindow.close();
  if (r) r(!!ok);
}

// 打开下载目录（设置页 → 下载设置）。目录由后端决定（可在 userData/downloads 与用户自选目录间迁移），
// 所以这里问后端要，而不是自己拼路径。
ipcMain.handle('shell:openDownloadDir', async () => {
  try {
    const port = hostServer && hostServer.getPort ? hostServer.getPort() : null;
    if (!port) return { error: '后端尚未就绪' };
    const r = await fetch(`http://127.0.0.1:${port}/api/download`, { signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    const dir = j && j.data && j.data.config && j.data.config.activeDir;
    if (!dir) return { error: '下载目录未配置' };
    await shell.openPath(dir);
    return { ok: true, dir };
  } catch (e) {
    return { error: e.message };
  }
});

// 打开日志目录（设置页 → 关于）
ipcMain.handle('shell:openLogDir', async () => {
  try {
    await shell.openPath(mainLog.logsDir());
    return true;
  } catch (_) {
    return false;
  }
});

/* ---------- 磁盘缓存管理 ----------
 * Chromium 的 HTTP 缓存（封面、字体、接口响应）默认只增不减，长期使用能涨到几百 MB，
 * 用户在界面上既看不到也清不掉。这里补三件事：体积统计、手动清理、按上限定期自动裁剪。
 * 只调 session.clearCache()，不动 Cookie / localStorage / IndexedDB，
 * 所以登录态、歌单、音源配置和下载记录都不受影响。
 */
const CACHE_LIMIT_DEFAULT = 512;                                  // MB
const CACHE_LIMIT_OPTIONS = [0, 256, 512, 1024, 2048];            // 0 = 不限制
const CACHE_SWEEP_INTERVAL = 10 * 60 * 1000;                      // 每 10 分钟看一次
const cacheConfigPath = () => path.join(app.getPath('userData'), 'cache-config.json');
let cacheConfig = { limitMB: CACHE_LIMIT_DEFAULT };
let cacheSweepTimer = null;

function loadCacheConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(cacheConfigPath(), 'utf8'));
    const mb = Number(raw && raw.limitMB);
    if (Number.isFinite(mb) && mb >= 0) cacheConfig.limitMB = mb;
  } catch (_) { /* 首次运行或文件损坏，用默认值 */ }
}

function saveCacheConfig() {
  try {
    fs.mkdirSync(path.dirname(cacheConfigPath()), { recursive: true });
    fs.writeFileSync(cacheConfigPath(), JSON.stringify(cacheConfig, null, 2));
  } catch (e) {
    mainLog.warn('[cache] 保存配置失败:', e.message);
  }
}

async function httpCacheBytes() {
  try { return await session.defaultSession.getCacheSize(); } catch (_) { return 0; }
}

async function clearHttpCache() {
  const before = await httpCacheBytes();
  try {
    await session.defaultSession.clearCache();
  } catch (e) {
    mainLog.warn('[cache] 清理失败:', e.message);
  }
  const after = await httpCacheBytes();
  return { before, after, freed: Math.max(0, before - after) };
}

// 超过上限就清空（不做增量淘汰：Chromium 没有暴露按大小裁剪的 API）
async function sweepCache(reason) {
  const limitMB = Number(cacheConfig.limitMB) || 0;
  if (limitMB <= 0) return null;
  const size = await httpCacheBytes();
  if (size <= limitMB * 1024 * 1024) return null;
  const r = await clearHttpCache();
  mainLog.log(`[cache] ${reason}：${(size / 1048576).toFixed(0)}MB 超过上限 ${limitMB}MB，已清理并释放 ${(r.freed / 1048576).toFixed(0)}MB`);
  return r;
}

function startCacheSweep() {
  loadCacheConfig();
  if (cacheSweepTimer) clearInterval(cacheSweepTimer);
  // 启动 90 秒后再检查一次（避开启动时的磁盘争用），之后定时检查
  setTimeout(() => { sweepCache('启动检查').catch(() => {}); }, 90 * 1000);
  cacheSweepTimer = setInterval(() => { sweepCache('定期检查').catch(() => {}); }, CACHE_SWEEP_INTERVAL);
  if (cacheSweepTimer.unref) cacheSweepTimer.unref();
}

ipcMain.handle('cache:stats', async () => ({
  bytes: await httpCacheBytes(),
  limitMB: cacheConfig.limitMB,
  options: CACHE_LIMIT_OPTIONS,
  dir: path.join(app.getPath('userData'), 'Cache'),
}));

ipcMain.handle('cache:clear', async () => {
  const r = await clearHttpCache();
  return { freed: r.freed, bytes: r.after };
});

ipcMain.handle('cache:setLimit', async (_e, mb) => {
  const n = Number(mb);
  if (!Number.isFinite(n) || n < 0) return cacheConfig.limitMB;
  cacheConfig.limitMB = n;
  saveCacheConfig();
  // 立刻按新上限裁一次，否则用户调小上限后要等 10 分钟才生效
  await sweepCache('修改上限').catch(() => {});
  return cacheConfig.limitMB;
});

/* ---------- 自动更新（仅打包后；未配置发布地址时检查失败静默跳过） ---------- */
function setupAutoUpdate() {
  if (!app.isPackaged) return;
  try {
    const { autoUpdater } = require('electron-updater');
    autoUpdater.logger = {
      info: (...a) => mainLog.log('[updater]', ...a),
      warn: (...a) => mainLog.warn('[updater]', ...a),
      error: (...a) => mainLog.error('[updater]', ...a),
    };
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('error', (e) => mainLog.warn('[updater] 检查更新失败（忽略）:', e.message));
    autoUpdater.on('update-downloaded', (info) => {
      dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: '发现新版本',
        message: `孤男音乐 v${info.version} 已下载完成`,
        detail: '重启应用后生效。',
        buttons: ['稍后重启', '立即重启'],
        defaultId: 1,
        cancelId: 0,
      }).then(({ response }) => {
        if (response === 1) autoUpdater.quitAndInstall(false, true);
      }).catch(() => {});
    });
    autoUpdater.checkForUpdatesAndNotify().catch((e) => mainLog.warn('[updater]', e.message));
  } catch (e) {
    mainLog.warn('[updater] 初始化失败（忽略）:', e.message);
  }
}

/* ---------- 桌面歌词窗口 ---------- */
function createLyricWindow() {
  if (lyricWindow && !lyricWindow.isDestroyed()) return lyricWindow;
  lyricWindow = new BrowserWindow({
    width: 1000,
    height: 150,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    focusable: false, // 默认不吃焦点；锁定时完全鼠标穿透
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      additionalArguments: gumanMetaArgs(),
    },
  });
  lyricWindow.loadURL(`http://127.0.0.1:${hostServer.getPort()}/lyric-window.html`);
  lyricWindow.on('closed', () => { lyricWindow = null; });
  return lyricWindow;
}

// 定位到主屏幕底部居中（避开任务栏）
function positionLyricWindow() {
  if (!lyricWindow) return;
  try {
    const primary = screen.getPrimaryDisplay();
    const { width, height } = primary.workAreaSize;
    const w = Math.min(1000, Math.round(width * 0.72));
    const x = Math.round((width - w) / 2);
    const y = Math.max(0, height - 190);
    lyricWindow.setBounds({ x, y, width: w, height: 150 });
  } catch (_) { /* ignore */ }
}

ipcMain.handle('lyric:open', async () => {
  const w = createLyricWindow();
  positionLyricWindow();
  w.showInactive(); // 不抢焦点
  return true;
});

ipcMain.handle('lyric:close', async () => {
  if (lyricWindow && !lyricWindow.isDestroyed()) lyricWindow.close();
  lyricWindow = null;
  return true;
});

// 渲染层 → 桌面歌词窗口：当前歌词行 / 播放状态
ipcMain.on('lyric:update', (_e, payload) => {
  if (lyricWindow && !lyricWindow.isDestroyed()) lyricWindow.webContents.send('lyric:line', payload);
});

// 桌面歌词窗口 → 主进程：锁定切换 / 关闭 / 点击跳转
ipcMain.on('lyric:lock', (_e, locked) => {
  if (lyricWindow && !lyricWindow.isDestroyed()) lyricWindow.setIgnoreMouseEvents(!!locked, { forward: false });
});
ipcMain.on('lyric:seek', (_e, time) => {
  mainWindow?.webContents.send('player:seek', time);
});
ipcMain.on('lyric:closeRequest', () => {
  if (lyricWindow && !lyricWindow.isDestroyed()) lyricWindow.close();
  lyricWindow = null;
  mainWindow?.webContents.send('lyric:closedByUser');
});
// 点击桌面歌词 → 唤出主窗口
ipcMain.on('lyric:activate', () => {
  if (mainWindow) { mainWindow.show(); mainWindow.focus(); }
});

// 全局媒体快捷键（系统级）
function registerShortcuts() {
  const bind = (accel, action) => {
    try { if (!globalShortcut.register(accel, () => mainWindow?.webContents.send('player:control', action))) console.log('[shortcut] 注册失败:', accel); } catch (_) {}
  };
  bind('MediaPlayPause', 'toggle');
  bind('MediaNextTrack', 'next');
  bind('MediaPreviousTrack', 'prev');
}

if (gotLock) {
  app.whenReady().then(async () => {
    nativeTheme.on('updated', onThemeUpdated);   // 深浅色切换 → 托盘菜单图标取反重建
    if (!(await waitForServer())) {
      const detail = (bootError && (bootError.message || String(bootError))) || '本地服务未能启动';
      dialog.showErrorBox(
        '孤男音乐启动失败',
        `启动过程中发生错误：\n${detail}\n\n日志目录：${mainLog.logsDir() || '不可用'}\n请把 logs 目录下的 guman.log 反馈给开发者。`,
      );
      app.quit();
      return;
    }
    // 首启用户协议：未同意前不创建主窗口
    if (await ensureAgreement()) {
      createWindow();
      setupAutoUpdate();
    } else {
      app.quit();
      return;
    }
    registerShortcuts();
    startCacheSweep();

    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });

  app.on('window-all-closed', () => { /* 保留托盘，不退出 */ });
  app.on('before-quit', () => {
    quitting = true;
    globalShortcut.unregisterAll();
    if (powerBlockerId != null) { try { powerSaveBlocker.stop(powerBlockerId); } catch (_) {} powerBlockerId = null; }
    if (lyricWindow && !lyricWindow.isDestroyed()) lyricWindow.destroy();
  });
}
