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
 *  1. qrStart  启动 Playwright 浏览器（headless: false），打开 y.qq.com，点「登录」，
 *     让官方扫码二维码显示在弹出的浏览器窗口里；返回 qrToken，供前端轮询用。
 *  2. qrCheck  使用同一个浏览器实例，轮询 y.qq.com 域下的 Cookie；一旦出现
 *     uin + qm_keyst，即解析并落盘，返回 LOGIN_SUCCESS，随后关闭浏览器。
 *
 * 凭证不回传渲染层：state() 只给是否登录 + uin 掩码 + 更新时间。
 * 与网易云账号完全独立，两套登录态互不干扰，可同时在线。
 */

const crypto = require('crypto');
const { chromium } = require('playwright');
const platformAuth = require('./platform-auth');

const APP_ID = 100497308;
const SCOPE = 'get_user_info';
const MUSICU_APPID = 'wx48db31d50e334801';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

let _browser = null;
let _context = null;
let _page = null;
let _qrToken = '';

function newUuid() {
  return crypto.randomUUID().replace(/-/g, '');
}

async function ensureBrowser() {
  if (_browser) return;
  _browser = await chromium.launch({ headless: false });
  _context = await _browser.newContext({
    userAgent: DESKTOP_UA,
    viewport: { width: 1280, height: 800 },
  });
  _page = await _context.newPage();
  await _page.goto('https://y.qq.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await _page.waitForTimeout(2500);
  // 点击登录按钮，弹出官方登录弹窗（含二维码，回调地址为官方已注册的 wx_redirect.html）
  try {
    await _page.locator('.top_login__link').first().click({ timeout: 5000 });
  } catch (_) { /* 点击失败也不阻断，用户可在弹出窗口里手动点「登录」 */ }
  await _page.waitForTimeout(2500);
  _qrToken = newUuid();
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
  if (!_page) {
    return { status: 'QR_WAITING', text: '等待浏览器启动…', cls: 'is-wait', loggedIn: false, __context__: '' };
  }
  const cookies = await _context.cookies('https://y.qq.com/');
  const cred = pickTxFromCookies(cookies);
  if (cred) {
    platformAuth.saveCredential(cred);
    // 登录成功，凭证已落盘，关闭浏览器
    try { await _browser.close(); } catch (_) { /* */ }
    _browser = null; _context = null; _page = null;
    return { status: 'LOGIN_SUCCESS', text: '登录成功', cls: 'is-ok', loggedIn: true, __context__: '' };
  }
  return { status: 'QR_WAITING', text: '等待扫码 · 请在浏览器窗口中完成确认', cls: 'is-wait', loggedIn: false, __context__: '' };
}

/** 给渲染层的视图：不含任何凭证 */
function state() {
  return platformAuth.state();
}

function clear() {
  // 清理浏览器实例
  if (_browser) {
    try { _browser.close(); } catch (_) { /* */ }
    _browser = null; _context = null; _page = null;
  }
  return platformAuth.clear();
}

module.exports = {
  qrStart, qrCheck, state, clear,
  __test: { pickTxFromCookies, ensureBrowser },
};
