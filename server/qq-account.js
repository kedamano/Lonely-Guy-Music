'use strict';
/**
 * QQ 音乐扫码登录（graph.qq.com 新版二维码流程）
 *
 * 流程：
 *  1. qrStart  调 /connect/api/v1/qrcode/create 拿 qrToken + qrUrl，后端用 qrcode 把
 *     qrUrl 渲染成 dataURL 直接回给界面（上游只给 URL，不直接给图片）。
 *  2. qrCheck  调 /connect/api/v1/qrcode/poll 轮询，__context__ 必须逐次链式轮换。
 *     扫码成功后 poll 返回带 code 的 redirectUri，后端据此完成一次「换取登录 Cookie」：
 *     先访问 redirectUri 页面，再走 music.login.LoginServer/Login 拿 uin / qm_keyst 等
 *     Set-Cookie，只把 tx 需要的 uin / uinRaw / qm_keyst 落盘到 platform-auth.json，
 *     其余 Cookie 丢弃——和网易云一样，凭证只留在本机，界面层只拿到掩码状态。
 *
 * 凭证不回传渲染层：state() 只给是否登录 + uin 掩码 + 更新时间。
 * 与网易云账号完全独立，两套登录态互不干扰，可同时在线。
 */

const crypto = require('crypto');
const QRCode = require('qrcode');
const platformAuth = require('./platform-auth');

const APP_ID = 100497308;
const REDIRECT_URI = 'https://y.qq.com/';
const SCOPE = 'get_user_info';
const MUSICU_APPID = 'wx48db31d50e334801';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

const BASE = 'https://graph.qq.com/connect/api/v1';

function newUuid() {
  return crypto.randomUUID().replace(/-/g, '');
}

let _connUuid = '';
function connUuid() { if (!_connUuid) _connUuid = newUuid(); return _connUuid; }
function headers() {
  return {
    'Content-Type': 'application/json',
    'User-Agent': DESKTOP_UA,
    'Referer': 'https://graph.qq.com/connect/',
    'x-connect-uuid': connUuid(),
    'x-connect-locale': '2052',
  };
}

async function qrCreate() {
  const r = await fetch(`${BASE}/qrcode/create`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({
      appid: APP_ID,
      redirect_uri: REDIRECT_URI,
      scope: SCOPE,
      response_type: 'code',
      state: 'state',
    }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => null);
  if (!j || Number(j.code) !== 0 || !j.data || !j.data.qrToken || !j.data.qrUrl) {
    throw new Error((j && (j.message || j.msg)) || 'QQ 二维码生成失败（接口可能不可达）');
  }
  return { qrToken: j.data.qrToken, qrUrl: j.data.qrUrl, __context__: j.__context__ || '' };
}

async function qrPoll(qrToken, ctx) {
  const r = await fetch(`${BASE}/qrcode/poll`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ qr_token: qrToken, __context__: ctx }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => null);
  if (!j || Number(j.code) !== 0) {
    throw new Error((j && (j.message || j.msg)) || 'QQ 扫码状态查询失败');
  }
  return { status: String(j.data?.status || ''), redirectUri: String(j.data?.redirectUri || ''), __context__: j.__context__ || '' };
}

/**
 * 从登录后的 Set-Cookie 里挑出取链需要的字段。
 * uin 可能带 o 前缀，取链接口的 comm.uin 要纯数字，故另存 uinRaw 供 Cookie 头原样使用。
 */
function pickTx(jar) {
  let uinRaw = '';
  let qmKeyst = '';
  if (jar.has('uin')) uinRaw = jar.get('uin');
  if (jar.has('qm_keyst')) qmKeyst = jar.get('qm_keyst');
  if (!qmKeyst && jar.has('qmKeyst')) qmKeyst = jar.get('qmKeyst');
  let uin = uinRaw;
  try { uin = decodeURIComponent(uinRaw); } catch (_) { /* 非法转义用原串 */ }
  uin = String(uin).replace(/^o/i, '').trim();
  if (!/^\d{4,15}$/.test(uin)) return null;
  if (!qmKeyst || qmKeyst.length < 8) return null;
  return { uin, uinRaw, qmKeyst };
}

/**
 * 用扫码返回的授权 code 换取 QQ 登录 Cookie：
 *  访问 wx_redirect 页 → POST music.login.LoginServer/Login → 拿 Set-Cookie。
 * 用最小 cookie-jar 手动转发 Set-Cookie（跨域下 fetch 不自动管理 cookie，需自己带）。
 */
async function exchangeCode(redirectUri) {
  const jar = new Map();
  const store = (res) => {
    const sc = res.headers.get('set-cookie');
    if (!sc) return;
    // Set-Cookie 多条用 ", " 拼；按 ";" 截属性，取 NAME=VALUE
    for (const seg of sc.split(/,(?=[^;]+=[^;]*;)/)) {
      const m = seg.match(/^\s*([^=;]+)=([^;]*);/);
      if (m) jar.set(m[1].trim(), m[2].trim());
    }
  };
  const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');

  let code = '';
  try {
    const u = new URL(redirectUri);
    code = u.searchParams.get('code') || '';
  } catch (_) { /* 非标准 URL */ }
  if (!code) throw new Error('扫码结果未返回授权码，请重新扫码');

  // 1) 访问 redirect 页（页面自身会写部分 Cookie，并把 code 留在 URL 上）
  const pageRes = await fetch(redirectUri, {
    headers: { 'User-Agent': DESKTOP_UA, Referer: 'https://y.qq.com/' },
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
  });
  store(pageRes);

  // 2) 走 musicu.fcg 的登录接口，用 code 换登录态（成功时回 Set-Cookie 写入 uin/qm_keyst）
  const loginRes = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg?format=json', {
    method: 'POST',
    headers: {
      'User-Agent': DESKTOP_UA,
      Referer: redirectUri,
      Origin: 'https://y.qq.com',
      'Content-Type': 'application/json',
      Cookie: cookieHeader(),
    },
    body: JSON.stringify({
      comm: { tmeAppID: 'qqmusic', tmeLoginType: '1', platform: 'yqq', ct: 24, cv: 0 },
      req: { module: 'music.login.LoginServer', method: 'Login', param: { strAppid: MUSICU_APPID, code } },
    }),
    signal: AbortSignal.timeout(15000),
  });
  store(loginRes);
  const loginJ = await loginRes.json().catch(() => null);
  if (loginJ && loginJ.req && Number(loginJ.req.code) !== 0) {
    throw new Error('QQ 登录码无效或已过期，请重新扫码');
  }

  // 3) 兜底：部分流程需访问一次 y.qq.com 才落全 Cookie
  try {
    const homeRes = await fetch('https://y.qq.com/', {
      headers: { 'User-Agent': DESKTOP_UA, Cookie: cookieHeader() },
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
    store(homeRes);
  } catch (_) { /* 不阻断登录态落盘 */ }

  return pickTx(jar);
}

/** 生成扫码登录：创建二维码并渲染成 dataURL（凭证/密钥不落界面，qrToken 只在后端轮询用） */
async function qrStart() {
  const { qrToken, qrUrl, __context__ } = await qrCreate();
  const qrimg = await QRCode.toDataURL(qrUrl, { width: 200, margin: 0 });
  return { qrToken, qrimg, qrUrl, __context__ };
}

const STATUS_HINTS = {
  QR_WAITING: { text: '等待扫码', cls: 'is-wait' },
  QR_SCANNED: { text: '已扫码 · 请在手机上确认', cls: 'is-wait' },
  QR_EXPIRED: { text: '二维码已过期，请重新生成', cls: 'is-wait' },
};

/** 轮询扫码结果；成功则换 Cookie 落盘，响应里只回码与提示，绝不带凭证 */
async function qrCheck(qrToken, ctx) {
  const p = await qrPoll(qrToken, ctx);
  if (p.status === 'QR_EXPIRED' || p.status === 'QR_FAIL') {
    return { status: p.status, ...(STATUS_HINTS[p.status] || {}), loggedIn: false, __context__: p.__context__ };
  }
  if (p.redirectUri) {
    const cred = await exchangeCode(p.redirectUri);
    if (!cred) throw new Error('扫码成功但未取到登录凭证，请重新扫码');
    platformAuth.saveCredential(cred);
    return { status: 'LOGIN_SUCCESS', text: '登录成功', cls: 'is-ok', loggedIn: true, __context__: p.__context__ };
  }
  const hint = STATUS_HINTS[p.status] || { text: '等待扫码…', cls: 'is-wait' };
  return { status: p.status, ...hint, loggedIn: false, __context__: p.__context__ };
}

/** 给渲染层的视图：不含任何凭证 */
function state() {
  return platformAuth.state();
}

function clear() {
  return platformAuth.clear();
}

module.exports = {
  qrStart, qrCheck, state, clear,
  __test: { pickTx, exchangeCode },
};
