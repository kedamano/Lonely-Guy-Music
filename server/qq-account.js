'use strict';
/**
 * QQ 音乐登录（方案 C：官方网页扫码登录，替代 graph.qq.com 新版二维码流程）
 *
 * 背景：graph.qq.com 的 /connect/api/v1/qrcode/create + /poll 在扫码授权后
 * 轮询阶段会严格校验 redirect_uri，不在 QQ 开放平台白名单里就返回
 * 43005「该网页登录入口地址错误」，而 appid 100497308 的真实回调地址
 * 无法通过猜测获得，导致扫码登录不可用。
 *
 * 方案 C：不再走新版 qrcode 接口，直接驱动浏览器打开 QQ 音乐官方登录页
 * (y.qq.com)。官方登录 iframe 用的是已注册的回调地址
 * https://y.qq.com/portal/wx_redirect.html，扫码授权后网页自行写入
 * uin / qm_keyst Cookie，我们只从该浏览器实例的 Cookie 抓取并落盘到
 * platform-auth.json，无需用户手动粘贴 Cookie。
 *
 * 流程：
 *  1. qrStart  弹出一个浏览器窗口打开 y.qq.com，点「登录」，让官方扫码二维码显示在
 *     窗口里；返回 qrToken，供前端轮询用。
 *  2. qrCheck  复用同一个窗口，轮询 qq.com 域下的 Cookie；一旦出现
 *     uin + qm_keyst，即解析并落盘，返回 LOGIN_SUCCESS，随后关闭窗口。
 *
 * 浏览器承载：
 *  - 主进程里优先用 Electron 自带的 BrowserWindow（独立 persist 分区，扫码后
 *    下次登录无需重复扫码）。这样安装包不需要携带 Playwright 及其浏览器内核。
 *  - 独立跑 `npm run server`（纯 Node，无 Electron）时回退到 Playwright；该依赖
 *    是 devDependency，缺失时给出可读提示而不是让整个后端启动失败。
 *
 * 凭证不回传渲染层：state() 只给是否登录 + uin 掩码 + 更新时间。
 * 与网易云账号完全独立，两套登录态互不干扰，可同时在线。
 */

const crypto = require('crypto');
const platformAuth = require('./platform-auth');

const APP_ID = 100497308;
const SCOPE = 'get_user_info';
const MUSICU_APPID = 'wx48db31d50e334801';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

let _browser = null;
let _context = null;
let _page = null;
let _qrToken = '';

// Electron 承载：独立的持久化分区，扫码一次后 Cookie 留在本机
let _win = null;
let _winClosed = false;
let _winSession = null;

const LOGIN_PARTITION = 'persist:guman-qq-login';

/** 运行在 Electron 主进程时返回 electron 模块，纯 Node 环境返回 null */
function electronApi() {
  if (!process.versions.electron) return null;
  try {
    const e = require('electron');
    return e && e.BrowserWindow ? e : null;
  } catch (_) {
    return null;
  }
}

/** 懒加载 Playwright：仅纯 Node 调试环境需要，打包产物里不存在 */
function loadPlaywright() {
  try {
    return require('playwright');
  } catch (_) {
    throw new Error('当前环境缺少浏览器组件，无法打开 QQ 登录窗口');
  }
}

function newUuid() {
  return crypto.randomUUID().replace(/-/g, '');
}

async function ensureElectronWindow(BrowserWindow) {
  if (_win && !_win.isDestroyed()) return;
  _winClosed = false;
  _win = new BrowserWindow({
    width: 1100,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    title: 'QQ 音乐登录',
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    show: false,
    webPreferences: {
      partition: LOGIN_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  _winSession = _win.webContents.session;
  _win.setMenuBarVisibility(false);
  _win.once('ready-to-show', () => { if (_win && !_win.isDestroyed()) _win.show(); });
  _win.on('closed', () => {
    _win = null;
    _winClosed = true;
  });
  // 登录页里的外链一律留在窗口内，避免把系统浏览器拉起来打断扫码
  _win.webContents.setWindowOpenHandler(() => ({ action: 'allow' }));

  await _win.loadURL('https://y.qq.com/');
  // 点击登录按钮，弹出官方登录弹窗（含二维码，回调地址为官方已注册的 wx_redirect.html）
  try {
    await _win.webContents.executeJavaScript(
      `(() => { const el = document.querySelector('.top_login__link'); if (el) { el.click(); return true; } return false; })()`,
      true,
    );
  } catch (_) { /* 点击失败也不阻断，用户可在窗口里手动点「登录」 */ }
}

async function ensurePlaywrightBrowser() {
  if (_browser) return;
  const { chromium } = loadPlaywright();
  _browser = await chromium.launch({ headless: false });
  _context = await _browser.newContext({
    userAgent: DESKTOP_UA,
    viewport: { width: 1280, height: 800 },
  });
  _page = await _context.newPage();
  await _page.goto('https://y.qq.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await _page.waitForTimeout(2500);
  try {
    await _page.locator('.top_login__link').first().click({ timeout: 5000 });
  } catch (_) { /* 同上 */ }
  await _page.waitForTimeout(2500);
}

async function ensureBrowser() {
  if (_win && !_win.isDestroyed()) {
    // 重复点击「登录」时把已打开的窗口拉回前台，而不是再造一个
    try {
      if (_win.isMinimized()) _win.restore();
      _win.show();
      _win.focus();
    } catch (_) { /* 聚焦失败不影响扫码 */ }
    return;
  }
  if (_browser) {
    if (_page) {
      try { await _page.bringToFront(); } catch (_) { /* 同上 */ }
    }
    return;
  }
  const electron = electronApi();
  if (electron) await ensureElectronWindow(electron.BrowserWindow);
  else await ensurePlaywrightBrowser();
  _qrToken = newUuid();
}

/** 读取当前登录窗口所有 qq.com 域的 Cookie */
async function currentCookies() {
  if (_win && !_win.isDestroyed()) {
    const all = await _winSession.cookies.get({});
    return all.filter((c) => /(^|\.)qq\.com$/i.test(String(c.domain || '')));
  }
  if (_context) return _context.cookies('https://y.qq.com/');
  return [];
}

/** 从 y.qq.com 域 Cookie 里挑出取链需要的字段 */
function pickTxFromCookies(cookies) {
  const get = (name) => (cookies.find((c) => c.name === name) || {}).value || '';
  let uinRaw = get('uin');
  let qmKeyst = get('qm_keyst') || get('qmKeyst');
  let uin = uinRaw;
  try { uin = decodeURIComponent(uinRaw); } catch (_) { /* 非法转义用原串 */ }
  uin = String(uin).replace(/^o/i, '').trim();
  if (!/^\d{4,15}$/.test(uin)) return null;
  if (!qmKeyst || qmKeyst.length < 8) return null;
  return { uin, uinRaw, qmKeyst };
}

/** 生成登录二维码：启动浏览器打开官方登录页，二维码显示在浏览器窗口里 */
async function qrStart() {
  await ensureBrowser();
  return {
    qrToken: _qrToken,
    qrimg: null, // 方案 C：二维码在弹出的浏览器窗口里，不再返回 dataURL
    qrUrl: 'https://y.qq.com/',
    __context__: '',
    hint: '请在弹出的浏览器窗口中用 QQ 音乐 App 扫码（我的 → 右上角扫码），确认后自动登录。',
  };
}

/** 轮询扫码结果：检查浏览器 Cookie 是否已有登录态 */
async function qrCheck(qrToken, ctx) {
  const hasWindow = (_win && !_win.isDestroyed()) || !!_context;
  if (!hasWindow) {
    if (_winClosed) {
      return { status: 'QR_CLOSED', text: '登录窗口已关闭', cls: '', loggedIn: false, __context__: '' };
    }
    return { status: 'QR_WAITING', text: '等待浏览器启动…', cls: 'is-wait', loggedIn: false, __context__: '' };
  }
  let cookies = [];
  try {
    cookies = await currentCookies();
  } catch (_) {
    return { status: 'QR_WAITING', text: '等待扫码 · 请在登录窗口中完成确认', cls: 'is-wait', loggedIn: false, __context__: '' };
  }
  const cred = pickTxFromCookies(cookies);
  if (cred) {
    platformAuth.saveCredential(cred);
    // 登录成功，凭证已落盘，关闭登录窗口
    await closeBrowser();
    return { status: 'LOGIN_SUCCESS', text: '登录成功', cls: 'is-ok', loggedIn: true, __context__: '' };
  }
  return { status: 'QR_WAITING', text: '等待扫码 · 请在登录窗口中完成确认', cls: 'is-wait', loggedIn: false, __context__: '' };
}

/** 给渲染层的视图：不含任何凭证 */
function state() {
  return platformAuth.state();
}

/** 关闭登录窗口（成功登录 / 用户取消 / 退出应用都要调用，否则窗口会残留） */
async function closeBrowser() {
  if (_win && !_win.isDestroyed()) {
    try { _win.destroy(); } catch (_) { /* */ }
  }
  _win = null;
  _winSession = null;
  if (_browser) {
    try { _browser.close(); } catch (_) { /* */ }
    _browser = null; _context = null; _page = null;
  }
}

function clear() {
  closeBrowser();
  return platformAuth.clear();
}

module.exports = {
  qrStart, qrCheck, state, clear, closeBrowser,
  __test: { pickTxFromCookies, ensureBrowser },
};
