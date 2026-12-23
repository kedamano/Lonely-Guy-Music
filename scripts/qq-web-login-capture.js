'use strict';
/**
 * 方案 C：直接走 QQ 音乐官方网页登录，用户扫码后抓取 Cookie。
 *
 * 流程：
 *   1. Playwright 打开 y.qq.com（有界面，用户能看到二维码）
 *   2. 点击「登录」，QQ 登录 tab 的 iframe 显示官方扫码二维码
 *   3. 用户用 QQ 音乐 App 扫码并确认
 *   4. 官方网页登录成功，自动写入 uin / qm_keyst 等 Cookie
 *   5. 脚本轮询捕获这些 Cookie，提取凭证落盘到 platform-auth.json
 *
 * 用法：node scripts/qq-web-login-capture.js
 * 可选环境变量：
 *   GUMAN_USER_DATA  凭证落盘目录（默认仓库内 userData）
 *   QQ_WEB_TIMEOUT   等待扫码总超时秒数（默认 300）
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const platformAuth = require('../server/platform-auth');

const DATA_DIR = process.env.GUMAN_USER_DATA
  ? process.env.GUMAN_USER_DATA
  : path.join(__dirname, '..', 'userData');
const FILE = path.join(DATA_DIR, 'platform-auth.json');

platformAuth.init(FILE);

function log(...a) { console.log('[web]', ...a); }

/** 从 cookie 列表里挑出取链需要的字段 */
function pickTx(cookies) {
  const get = (name) => (cookies.find((c) => c.name === name) || {}).value || '';
  let uinRaw = get('uin');
  let qmKeyst = get('qm_keyst') || get('qmKeyst');
  let uin = uinRaw;
  try { uin = decodeURIComponent(uinRaw); } catch (_) { /* */ }
  uin = String(uin).replace(/^o/i, '').trim();
  if (!/^\d{4,15}$/.test(uin)) return null;
  if (!qmKeyst || qmKeyst.length < 8) return null;
  return { uin, uinRaw, qmKeyst };
}

(async () => {
  const timeout = Number(process.env.QQ_WEB_TIMEOUT || 300);
  log('凭证落盘文件 =', FILE);
  log('启动浏览器打开 y.qq.com，请稍候…');

  const browser = await chromium.launch({ headless: false });
  const ctx = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    viewport: { width: 1280, height: 800 },
  });
  const page = await ctx.newPage();

  await page.goto('https://y.qq.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(2500);
  log('页面已打开，点击「登录」…');

  // 点击登录按钮
  let clicked = false;
  for (const sel of ['.top_login__link', 'a.top_login__link', 'text=登录']) {
    try {
      const loc = page.locator(sel).first();
      if (await loc.count() > 0) {
        await loc.click({ timeout: 5000 });
        clicked = true;
        log('已点击登录：', sel);
        break;
      }
    } catch (_) { /* try next */ }
  }
  if (!clicked) { log('未找到登录按钮，请手动在打开的网页里点「登录」'); }

  await page.waitForTimeout(2500);

  // 记录官方登录 iframe 的完整地址（含真实 redirect_uri，供核对）
  for (const f of page.frames()) {
    if (f.url().includes('graph.qq.com/connect')) {
      log('官方登录 iframe =', f.url().slice(0, 160));
    }
  }

  log('二维码已显示在浏览器里。请用手机 QQ 音乐 App 扫码（我的 → 右上角扫码），确认后脚本自动抓取 Cookie…');
  log('等待扫码，超时', timeout, '秒…');

  const start = Date.now();
  let lastState = '';
  while (Date.now() - start < timeout * 1000) {
    await page.waitForTimeout(2000);
    // 抓取 y.qq.com 域下的所有 Cookie
    const cookies = await ctx.cookies('https://y.qq.com/');
    const names = cookies.map((c) => c.name);
    const hasUin = names.includes('uin');
    const hasKeyst = names.includes('qm_keyst') || names.includes('qmKeyst');
    const state = `uin=${hasUin} qm_keyst=${hasKeyst}`;
    if (state !== lastState) {
      log('Cookie 状态:', state, '| 当前 Cookie:', names.join(', ') || '(空)');
      lastState = state;
    }
    if (hasUin && hasKeyst) {
      const tx = pickTx(cookies);
      if (tx) {
        platformAuth.saveCredential(tx);
        log('✓ 登录成功，凭证已落盘，state =', JSON.stringify(platformAuth.state()));
        const disk = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        log('✓ 文件 tx =', { uin: disk.tx.uin, uinRaw: disk.tx.uinRaw, qmKeyst: disk.tx.qmKeyst.slice(0, 12) + '…' });
        log('方案 C 联调完成：官方网页扫码 → Cookie 抓取成功');
        // 保留浏览器几秒让用户看到登录态，再关闭
        await page.waitForTimeout(3000);
        await browser.close();
        return;
      }
    }
  }

  log('超时未完成扫码，未抓到完整凭证');
  process.exitCode = 1;
  await browser.close();
})().catch((e) => { console.error('[web] 出错：', e.message); process.exitCode = 1; });
