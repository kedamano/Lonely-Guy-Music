// 版本号显示回归测试（默认不启动 GUI，避免与正在运行的实例抢单实例锁）
//
// 历史问题：主进程传 "v1.2.1"，渲染层又拼一个 v →「关于」面板显示「v v1.2.1」。
// 这里同时校验「传参契约」和「格式化结果」，任何一端再加 v 都会失败。
// 需要真机 DOM 校验时：set GUMAN_VERSION_GUI=1，要求先退出正在运行的应用。
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ' — ' + detail : ''}`);
}

const mainSrc = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const settingsSrc = fs.readFileSync(path.join(root, 'renderer/js/settings.js'), 'utf8');

// 1. 主进程只传裸版本号
const metaLine = (mainSrc.match(/--guman-meta=[^`]*/) || [''])[0];
check('主进程传参不带 v 前缀', !!metaLine && !/--guman-meta=v\}\$/.test(metaLine) && !/=v\$/.test(metaLine), metaLine.trim());

// 2. 渲染层剥离可能的前缀（兼容旧主进程）
check('关于面板会剥离 v 前缀', /appVersion[\s\S]{0,120}replace\(\/\^v\/i,\s*''\)/.test(settingsSrc), 'settings.js 版本读取');

const pkgVersion = require('../package.json').version;
const heroVersion = (settingsSrc.match(/class:\s*'about__ver',\s*text:\s*`([^`]+)`/) || [])[1] || '';
const metaVersion = (settingsSrc.match(/\['版本',\s*`([^`]+)`\]/) || [])[1] || '';
check(
  '关于页 Hero 版本号只拼接一层 v',
  heroVersion === 'v${ver}' && !/v\s*v/i.test(heroVersion),
  heroVersion || 'missing about__ver',
);
check(
  '关于页元信息版本号只拼接一层 v',
  metaVersion === 'v${ver}' && !/v\s*v/i.test(metaVersion),
  metaVersion || 'missing meta version',
);

// 4. 新关于页的结构化字段必须同时存在于繁体与英文字典
const i18nSrc = fs.readFileSync(path.join(root, 'renderer/js/i18n.js'), 'utf8');
const aboutBlocks = [...i18nSrc.matchAll(/\/\/ 关于\r?\n([\s\S]*?)(?=\r?\n\s*音效:)/g)].map((m) => m[1]);
const aboutKeys = ['版本', '运行模式', '平台', '曲库模式', '下载最新版', '问题反馈', '把曲库和声场'];
check('i18n 含繁中与英文关于页字典', aboutBlocks.length === 2, `blocks=${aboutBlocks.length}`);
for (const key of aboutKeys) {
  const missing = aboutBlocks.filter((block) => !block.includes(key)).length;
  check(`i18n 关于页字段「${key}」已翻译`, aboutBlocks.length === 2 && missing === 0, `missing=${missing}`);
}

// 可选：真机校验（需要先退出正在运行的应用）
if (process.env.GUMAN_VERSION_GUI === '1') {
  const { _electron: electron } = require('playwright');
  (async () => {
    const app = await electron.launch({ args: [root], env: { ...process.env, ENABLE_NCM: '0' } });
    const page = await app.firstWindow();
    await page.waitForTimeout(3500);
    await page.click('.nav__item[data-route="settings"]');
    await page.waitForTimeout(1500);
    const about = await page.evaluate(() => {
      const version = document.querySelector('.about__ver')?.textContent?.trim() || '';
      const meta = [...document.querySelectorAll('.about__meta-row')]
        .map((row) => row.textContent?.trim() || '');
      const actions = document.querySelectorAll('.about__action').length;
      return { version, meta, actions };
    });
    const ok = about.version === `v${pkgVersion}`
      && (about.version.match(/v/gi) || []).length === 1
      && about.meta.some((row) => row.startsWith(`版本v${pkgVersion}`))
      && about.actions === 4;
    check('真机「关于」品牌页版本号与操作入口', ok, JSON.stringify(about));
    await app.close();
    finish();
  })().catch((e) => { console.error('真机校验异常：', e.message); process.exit(1); });
} else {
  finish();
}

function finish() {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n================ 汇总 ================`);
  console.log(`通过 ${results.length - failed.length}/${results.length}`);
  if (failed.length) {
    console.log('失败项：');
    failed.forEach((f) => console.log(` - ${f.name}（${f.detail}）`));
    process.exit(1);
  }
}
