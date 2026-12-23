'use strict';
/**
 * QQ 扫码登录真机联调（手动）：真实走一遍 建码 → 渲染 → 轮询 → code 换 Cookie → 落盘。
 *
 * 用法：node scripts/qq-qr-live-check.js
 * 建码后会把二维码存到 scripts/qq-qr.png，用手机 QQ 音乐 App 扫码，
 * 脚本每 2s 轮询一次，扫码确认后自动完成 Cookie 交换并写入 userData/platform-auth.json，
 * 打印每一步的实际返回，便于核对 code→Cookie 交换的真实结果。
 *
 * 关键点：graph.qq.com 的 qrcode/create 在建码阶段不校验 redirect_uri（任意值都返回 code=0），
 * QQ 是在用户扫码授权、准备跳转时才校验，不在白名单就返回 43005「该网页登录入口地址错误」。
 * 实测：redirect_type=none 并不能绕开该校验，故新版 qrcode 流程对 appid 100497308 不可用。
 * 生产登录走 server/qq-account.js 的方案 C（官方网页扫码 + 抓 Cookie），不再依赖新版 qrcode 接口。
 *
 * 可选环境变量：
 *   GUMAN_USER_DATA  覆盖凭证落盘目录（默认仓库内 userData）
 *   QQ_POLL_TIMEOUT  轮询总超时秒数（默认 300）
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');
const platformAuth = require('../server/platform-auth');

const DATA_DIR = process.env.GUMAN_USER_DATA
  ? process.env.GUMAN_USER_DATA
  : path.join(__dirname, '..', 'userData');
const FILE = path.join(DATA_DIR, 'platform-auth.json');
const PNG = path.join(__dirname, 'qq-qr.png');

const APP_ID = 100497308;
const SCOPE = 'get_user_info';
const MUSICU_APPID = 'wx48db31d50e334801';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const BASE = 'https://graph.qq.com/connect/api/v1';

// redirect_uri 候选：按「更可能是 QQ 音乐登录入口」排序。43005 时自动轮换。
const REDIRECT_CANDIDATES = [
  'https://y.qq.com/n/ryqq/',
  'https://y.qq.com/n/ryqq/index.html',
  'https://y.qq.com/',
  'https://graph.qq.com/connect/',
  'https://y.qq.com/portal/',
  'https://u.y.qq.com/',
];
// QQ_REDIRECT_START：从第几个候选开始（1 起，便于跳过已试过的候选）
const startIdx = Math.max(1, Math.min(REDIRECT_CANDIDATES.length, Number(process.env.QQ_REDIRECT_START || 1)));
let redirectIdx = startIdx - 1;
let redirect = REDIRECT_CANDIDATES[redirectIdx];

platformAuth.init(FILE);

function newUuid() { return crypto.randomUUID().replace(/-/g, ''); }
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

function log(...a) { console.log('[live]', ...a); }

async function qrCreate() {
  const r = await fetch(`${BASE}/qrcode/create`, {
    method: 'POST', headers: headers(),
    body: JSON.stringify({ appid: APP_ID, redirect_uri: redirect, scope: SCOPE, response_type: 'code', state: 'state', redirect_type: 'none' }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => null);
  if (!j || Number(j.code) !== 0) throw new Error('建码失败：' + JSON.stringify(j));
  return { qrToken: j.data.qrToken, qrUrl: j.data.qrUrl, __context__: j.__context__ || '' };
}

async function qrPoll(qrToken, ctx) {
  const r = await fetch(`${BASE}/qrcode/poll`, {
    method: 'POST', headers: headers(),
    body: JSON.stringify({ qr_token: qrToken, __context__: ctx }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => null);
  if (!j) throw new Error('轮询失败：响应非 JSON');
  // 会话类错误码（如 41001 扫码会话失效、43005 登录入口地址错误）不当作硬失败，返回结构交由上层重新建码
  const code = Number(j.code);
  if (code !== 0) {
    return {
      status: 'SESSION_ERROR',
      sessionCode: code,
      message: j.message || j.msg || '',
      redirectUri: String(j.data?.redirectUri || ''),
      __context__: j.__context__ || '',
    };
  }
  return { status: String(j.data?.status || ''), redirectUri: String(j.data?.redirectUri || ''), __context__: j.__context__ || '' };
}

function pickTx(jar) {
  let uinRaw = jar.has('uin') ? jar.get('uin') : '';
  let qmKeyst = jar.has('qm_keyst') ? jar.get('qm_keyst') : (jar.has('qmKeyst') ? jar.get('qmKeyst') : '');
  let uin = uinRaw;
  try { uin = decodeURIComponent(uinRaw); } catch (_) { /* */ }
  uin = String(uin).replace(/^o/i, '').trim();
  if (!/^\d{4,15}$/.test(uin)) return null;
  if (!qmKeyst || qmKeyst.length < 8) return null;
  return { uin, uinRaw, qmKeyst };
}

async function exchangeCode(redirectUri) {
  const jar = new Map();
  const store = (res) => {
    const sc = res.headers.get('set-cookie');
    if (!sc) return;
    for (const seg of sc.split(/,(?=[^;]+=[^;]*;)/)) {
      const m = seg.match(/^\s*([^=;]+)=([^;]*);/);
      if (m) jar.set(m[1].trim(), m[2].trim());
    }
  };
  const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');

  let code = '';
  try { code = new URL(redirectUri).searchParams.get('code') || ''; } catch (_) { /* */ }
  log('  redirectUri.code =', code ? code.slice(0, 24) + '…' : '(空)');
  if (!code) throw new Error('扫码结果未返回授权码');

  const pageRes = await fetch(redirectUri, {
    headers: { 'User-Agent': DESKTOP_UA, Referer: 'https://y.qq.com/' },
    redirect: 'manual', signal: AbortSignal.timeout(15000),
  });
  store(pageRes);
  log('  访问 redirect 页后 jar =', [...jar.keys()].join(', ') || '(空)');

  const loginRes = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg?format=json', {
    method: 'POST',
    headers: {
      'User-Agent': DESKTOP_UA, Referer: redirectUri, Origin: 'https://y.qq.com',
      'Content-Type': 'application/json', Cookie: cookieHeader(),
    },
    body: JSON.stringify({
      comm: { tmeAppID: 'qqmusic', tmeLoginType: '1', platform: 'yqq', ct: 24, cv: 0 },
      req: { module: 'music.login.LoginServer', method: 'Login', param: { strAppid: MUSICU_APPID, code } },
    }),
    signal: AbortSignal.timeout(15000),
  });
  store(loginRes);
  const loginJ = await loginRes.json().catch(() => null);
  log('  LoginServer 返回 req.code =', loginJ && loginJ.req ? loginJ.req.code : '(无)');
  log('  LoginServer Set-Cookie jar =', [...jar.keys()].join(', ') || '(空)');
  if (loginJ && loginJ.req && Number(loginJ.req.code) !== 0) {
    throw new Error('QQ 登录码无效或已过期：' + JSON.stringify(loginJ.req));
  }

  try {
    const homeRes = await fetch('https://y.qq.com/', {
      headers: { 'User-Agent': DESKTOP_UA, Cookie: cookieHeader() },
      redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
    store(homeRes);
  } catch (_) { /* 不阻断 */ }
  log('  访问 y.qq.com 后 jar =', [...jar.keys()].join(', ') || '(空)');

  const tx = pickTx(jar);
  log('  pickTx 结果 =', tx ? { uin: tx.uin, uinRaw: tx.uinRaw, qmKeyst: tx.qmKeyst.slice(0, 12) + '…' } : null);
  return tx;
}

async function renderQr(url) {
  await QRCode.toFile(PNG, url, { width: 240, margin: 1 });
  log('二维码已存为 =', PNG);
}

async function main() {
  const timeout = Number(process.env.QQ_POLL_TIMEOUT || 300);
  log('凭证落盘文件 =', FILE);
  log('redirect_uri 候选顺序 =', REDIRECT_CANDIDATES.join(' | '));
  log('当前 redirect_uri =', redirect);

  const created = await qrCreate();
  log('建码成功 qrToken =', created.qrToken.slice(0, 16) + '…');
  log('qrUrl =', created.qrUrl.slice(0, 80) + '…');
  log('__context__ =', created.__context__ ? created.__context__.slice(0, 24) + '…' : '(空)');

  await renderQr(created.qrUrl);
  log('请用手机 QQ 音乐 App 扫码（我的 → 右上角扫码），扫码后脚本自动轮询…');

  let ctx = created.__context__;
  const start = Date.now();
  let first = true;
  while (Date.now() - start < timeout * 1000) {
    if (!first) await new Promise((r) => setTimeout(r, 2000));
    first = false;
    const p = await qrPoll(created.qrToken, ctx);
    if (p.status === 'SESSION_ERROR') {
      log('轮询会话失效 code =', p.sessionCode, 'message =', p.message, '→ 重新建码…');
      // 43005 = 登录入口地址错误：切换到下一个 redirect_uri 候选
      if (p.sessionCode === 43005) {
        redirectIdx = (redirectIdx + 1) % REDIRECT_CANDIDATES.length;
        redirect = REDIRECT_CANDIDATES[redirectIdx];
        log('→ 切换 redirect_uri 为', redirect, '并重新建码，请对新二维码再扫一次');
      }
      const c2 = await qrCreate();
      await renderQr(c2.qrUrl);
      created.qrToken = c2.qrToken;
      ctx = c2.__context__;
      continue;
    }
    log('轮询 status =', p.status || '(空)', 'redirectUri =', p.redirectUri ? p.redirectUri.slice(0, 60) + '…' : '(空)');
    if (p.redirectUri) {
      log('扫码成功，开始 code→Cookie 交换…');
      const cred = await exchangeCode(p.redirectUri);
      if (!cred) throw new Error('扫码成功但未取到登录凭证');
      platformAuth.saveCredential(cred);
      log('✓ 凭证已落盘，state =', JSON.stringify(platformAuth.state()));
      const disk = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      log('✓ 文件 tx =', { uin: disk.tx.uin, uinRaw: disk.tx.uinRaw, qmKeyst: disk.tx.qmKeyst.slice(0, 12) + '…' });
      log('联调完成：code→Cookie 交换成功');
      return;
    }
    if (p.status === 'QR_EXPIRED' || p.status === 'QR_FAIL') {
      log('二维码已过期/失败，重新建码…');
      const c2 = await qrCreate();
      await renderQr(c2.qrUrl);
      created.qrToken = c2.qrToken;
      ctx = c2.__context__;
      log('新二维码已更新 =', PNG);
    }
    ctx = p.__context__;
  }
  log('超时未扫码，联调未完成');
  process.exitCode = 1;
}

main().catch((e) => { console.error('[live] 出错：', e.message); process.exitCode = 1; });
