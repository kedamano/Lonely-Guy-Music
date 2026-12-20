'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.GUMAN_USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'guman-alert-'));

const { normalizeUpdateAlert, alertKey } = require('../server/source-alert');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

const good = { log: '新版本 v2.0 已发布', updateUrl: 'https://example.com/s.js' };
const n1 = normalizeUpdateAlert(good, false);
ok('合法提醒通过', n1 && n1.log === good.log && n1.updateUrl === good.updateUrl);
ok('已有提醒时丢弃', normalizeUpdateAlert(good, true) === null);
ok('超长 log 整条丢弃', normalizeUpdateAlert({ log: 'x'.repeat(1025) }, false) === null);
ok('1024 边界保留', normalizeUpdateAlert({ log: 'x'.repeat(1024) }, false) !== null);
ok('空 log 丢弃', normalizeUpdateAlert({ log: '   ' }, false) === null);
ok('非字符串 log 丢弃', normalizeUpdateAlert({ log: 123 }, false) === null);
ok('无 updateUrl 可接受', normalizeUpdateAlert({ log: 'hi' }, false).updateUrl === '');
ok('非 http 协议丢弃', normalizeUpdateAlert({ log: 'hi', updateUrl: 'ftp://a/b' }, false) === null);
ok('超长 URL 丢弃', normalizeUpdateAlert({ log: 'hi', updateUrl: 'https://a/' + 'b'.repeat(1024) }, false) === null);
ok('非对象丢弃', normalizeUpdateAlert('hi', false) === null);
ok('相同 log 同 key', alertKey(n1) === alertKey(normalizeUpdateAlert(good, false)));
ok('不同 log 不同 key', alertKey(n1) !== alertKey(normalizeUpdateAlert({ log: 'other' }, false)));

// —— 经由真实音源运行时：只接受一次、非法数据不入库 ——
(async () => {
  const sm = require('../server/source-manager');
  await sm.init();

  const SCRIPT = `/**
 * @name 提醒测试源
 */
lx.send('inited', { status: true, sources: { kw: { name: '酷我', actions: ['musicUrl'], qualitys: ['128k'] } } });
lx.send('updateAlert', { log: 'v3 已发布', updateUrl: 'https://example.com/v3.js' });
lx.send('updateAlert', { log: '第二次应被忽略' });
lx.on('request', () => {});`;

  const added = await sm.addSource({ code: SCRIPT });
  ok('A4 导入成功', added.inited === true, added.error || '');
  ok('A4 首次提醒保留', added.updateAlert && added.updateAlert.log === 'v3 已发布');
  ok('A4 第二次提醒被忽略', added.updateAlert.log === 'v3 已发布');
  ok('A4 提醒有 key', /^[0-9a-f]{16}$/.test(added.updateAlertKey || ''));

  const BAD = `/**
 * @name 非法提醒源
 */
lx.send('inited', { status: true, sources: { kw: { name: '酷我', actions: ['musicUrl'], qualitys: ['128k'] } } });
lx.send('updateAlert', { log: '${'x'.repeat(1100)}' });
lx.on('request', () => {});`;
  const bad = await sm.addSource({ code: BAD });
  ok('A4 超长 log 不入库', bad.updateAlert === null, JSON.stringify(bad.updateAlert));

  sm.removeSource(added.id);
  sm.removeSource(bad.id);

  console.log(`\n${fail ? '✗' : '✓'} source-alert：${pass} 通过 / ${fail} 失败\n`);
  process.exit(fail ? 1 : 0);
})();
