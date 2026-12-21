// Capture the screenshots used by README.md / README_EN.md.
// Usage: node scripts/capture-readme-shots.js
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3200';
const OUT = path.join(__dirname, '..', 'docs', 'screenshots');

fs.mkdirSync(OUT, { recursive: true });

async function settle(page, ms = 800) {
  await page.waitForTimeout(ms);
  await page.evaluate(() => document.fonts && document.fonts.ready);
}

async function hideTransientUi(page) {
  await page.evaluate(() => {
    const roots = [...document.querySelectorAll(
      '#alertDock, .alertdock, .alertcard, .anonbar, .toast, [class*="source-update"], [class*="update-alert"]',
    )];
    for (const node of roots) node.remove();
    document.body.classList.remove('has-alertdock');
    for (const label of [...document.querySelectorAll('body *')]) {
      if (label.children.length || !/独家音源有更新|汽水音乐的搜索或取链不可用/.test(label.textContent || '')) continue;
      let node = label;
      while (node && node !== document.body) {
        if (node.matches('#alertDock, .alertdock, .alertcard, .toast, .anonbar, [class*="source-update"], [class*="update-alert"]')) {
          node.remove();
          break;
        }
        node = node.parentElement;
      }
    }
  });
}

async function shot(page, name) {
  await hideTransientUi(page);
  await settle(page, 260);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: false });
  console.log(`captured ${name}.png`);
}

async function openRoute(page, route) {
  await page.click(`.nav__item[data-route="${route}"]`);
  await settle(page, 900);
}

async function scrollSettingsSection(page, title) {
  let result = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    result = await page.evaluate((sectionTitle) => {
      const view = document.querySelector('#view');
      const sections = [...document.querySelectorAll('.settings__section')];
      const section = sections.find((node) => (
        (node.querySelector('.settings__title')?.textContent || '').trim() === sectionTitle
      ));
      if (!view || !section) return null;
      // 设置页 #view 使用平滑滚动；截图脚本必须瞬时定位。异步状态还会继续插入内容，
      // 所以每轮都按最新 offsetTop 重算，直到目标标题稳定落在视口顶部。
      view.style.scrollBehavior = 'auto';
      view.scrollTop = Math.max(0, section.offsetTop - 20);
      return {
        title: sectionTitle,
        top: view.scrollTop,
        offsetTop: section.offsetTop,
        viewTop: view.getBoundingClientRect().top,
        sectionTop: section.getBoundingClientRect().top,
        height: section.offsetHeight,
      };
    }, title);
    if (!result) throw new Error(`settings section not found: ${title}`);
    await page.waitForTimeout(240);
    const settled = await page.evaluate((sectionTitle) => {
      const view = document.querySelector('#view');
      const section = [...document.querySelectorAll('.settings__section')].find((node) => (
        (node.querySelector('.settings__title')?.textContent || '').trim() === sectionTitle
      ));
      return section && {
        offsetTop: section.offsetTop,
        viewTop: view.getBoundingClientRect().top,
        sectionTop: section.getBoundingClientRect().top,
      };
    }, title);
    if (settled
      && result.offsetTop === settled.offsetTop
      && Math.abs((settled.sectionTop - settled.viewTop) - 20) <= 4) break;
  }
  await settle(page, 500);
  console.log(`settings ${title}: top=${result.top}, height=${result.height}`);
}

async function ensureActiveLyric(page) {
  await page.locator('#npLyrics .lyric-line').first().waitFor({ state: 'visible', timeout: 15000 });
  await settle(page, 1200);
  let active = page.locator('#npLyrics .lyric-line.is-active');
  if (!(await active.count())) {
    const lines = page.locator('#npLyrics .lyric-line');
    const index = Math.min(5, Math.max(0, (await lines.count()) - 1));
    await lines.nth(index).click();
    await settle(page, 1200);
    active = page.locator('#npLyrics .lyric-line.is-active');
  }
  if (!(await active.count())) throw new Error('lyric active line not rendered');
  await active.first().scrollIntoViewIfNeeded();
  await settle(page, 500);
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  const errors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`[console] ${msg.text()}`); });
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.addStyleTag({
    content: '#alertDock,.alertdock,.alertcard,.toast,.anonbar{display:none!important}',
  });
  await page.evaluate(() => {
    window.gm = Object.assign(window.gm || {}, {
      appVersion: '1.9.0',
      platform: 'win32',
      electronVersion: '44.8.0',
      devMode: false,
    });
  });
  await settle(page, 1600);

  await shot(page, 'discover');

  await openRoute(page, 'hall');
  await page.locator('.hall-body .pl-card').first().waitFor({ state: 'visible', timeout: 15000 });
  await settle(page, 900);
  await shot(page, 'hall');

  await openRoute(page, 'search');
  await page.fill('#searchInput', '夜曲');
  await page.press('#searchInput', 'Enter');
  await settle(page, 2600);
  await shot(page, 'search');

  const firstTrack = page.locator('#searchOut .track').first();
  if (await firstTrack.count()) {
    await firstTrack.click();
    await settle(page, 1800);
  }

  const firstArtist = page.locator('#searchOut .track__artist-link').first();
  if (await firstArtist.count()) {
    await firstArtist.click();
    await settle(page, 1800);
    await shot(page, 'artist');

    const firstAlbum = page.locator('.album-card').first();
    if (await firstAlbum.count()) {
      await firstAlbum.click();
      await settle(page, 1500);
      await shot(page, 'album');
    }
  }

  await page.click('#btnStage');
  await settle(page, 800);
  await shot(page, 'soundstage');
  await page.click('#stageClose');
  await settle(page, 500);

  await page.click('#btnLyric');
  await ensureActiveLyric(page);
  await shot(page, 'lyrics-karaoke');
  await page.keyboard.press('Escape');
  await settle(page, 400);

  await openRoute(page, 'settings');
  await scrollSettingsSection(page, '自定义源管理');
  await shot(page, 'sources');

  await scrollSettingsSection(page, '关于');
  await page.locator('.about').waitFor({ state: 'visible' });
  await shot(page, 'about');

  await openRoute(page, 'discover');
  await page.click('#accountBtn');
  await settle(page, 900);
  await shot(page, 'login');

  await page.keyboard.press('Escape');
  await settle(page, 300);
  await openRoute(page, 'settings');
  await scrollSettingsSection(page, '关于');
  const narrow = await browser.newPage({ viewport: { width: 720, height: 900 }, deviceScaleFactor: 1 });
  await narrow.goto(BASE, { waitUntil: 'networkidle' });
  await narrow.addStyleTag({
    content: '#alertDock,.alertdock,.alertcard,.toast,.anonbar{display:none!important}',
  });
  await settle(narrow, 900);
  await narrow.click('.nav__item[data-route="settings"]');
  await settle(narrow, 900);
  await scrollSettingsSection(narrow, '关于');
  const overflow = await narrow.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  console.log('narrow about overflow', JSON.stringify(overflow));
  await narrow.close();

  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  }
  await browser.close();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
