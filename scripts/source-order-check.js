'use strict';
/**
 * 音源优先级排序回归：
 *
 *   - reorderSources 必须同时重排「配置数组」与「内存 registry」
 *     （resolveAction 遍历 registry.values()，只改配置是无效的）
 *   - 参数校验：数量不一致 / 重复 id / 未知 id 都要拒绝，且不改动现有顺序
 *   - 持久化：重排后 config.sources 顺序同步
 *   - 首个音源优先：重排后 resolveMusicUrl 取到的是排在前面的那一个
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.GUMAN_USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'guman-order-'));
process.env.GUMAN_DEBUG = '';

const sm = require('../server/source-manager');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

function makeScript(name, url) {
  return `
/* @name ${name} */
lx.send('inited', {
  status: true,
  sources: { kw: { name: '${name}', actions: ['musicUrl'], qualitys: ['128k'] } },
});
lx.on('request', (req) => {
  if (req.action === 'musicUrl') return ${JSON.stringify(url)};
  return null;
});`;
}

(async () => {
  await sm.init();
  sm.__test.setProbeAudio(() => ({ ok: true, format: 'mp3', totalBytes: 3000000 }));

  const a = await sm.addSource({ code: makeScript('排序源A', 'https://cdn.example.com/a.mp3') });
  const b = await sm.addSource({ code: makeScript('排序源B', 'https://cdn.example.com/b.mp3') });
  const c = await sm.addSource({ code: makeScript('排序源C', 'https://cdn.example.com/c.mp3') });
  const ids = [a.id, b.id, c.id];

  ok('初始顺序与导入顺序一致',
    JSON.stringify(sm.getSources().map((s) => s.id)) === JSON.stringify(ids),
    JSON.stringify(sm.getSources().map((s) => s.id)));

  // 数量不一致
  ok('数量不一致被拒绝',
    (() => { try { sm.reorderSources([a.id]); return false; } catch (e) { return /数量/.test(e.message); } })());
  // 重复 id
  ok('重复 id 被拒绝',
    (() => { try { sm.reorderSources([a.id, a.id, b.id]); return false; } catch (e) { return /重复/.test(e.message); } })());
  // 未知 id
  ok('未知 id 被拒绝',
    (() => { try { sm.reorderSources([a.id, b.id, '不存在']); return false; } catch (e) { return /未知/.test(e.message); } })());
  ok('非数组被拒绝',
    (() => { try { sm.reorderSources('x'); return false; } catch (e) { return /数组/.test(e.message); } })());

  ok('校验失败后顺序未变',
    JSON.stringify(sm.getSources().map((s) => s.id)) === JSON.stringify(ids));

  // 把 C 提到最前
  const res = sm.reorderSources([c.id, a.id, b.id]);
  ok('返回值反映新顺序',
    JSON.stringify(res.order) === JSON.stringify([c.id, a.id, b.id]),
    JSON.stringify(res.order));
  ok('getSources 顺序同步',
    JSON.stringify(sm.getSources().map((s) => s.id)) === JSON.stringify([c.id, a.id, b.id]));

  // 关键：resolveAction 走 registry，必须也跟着变
  const url = await sm.resolveMusicUrl({
    sourcePlatform: 'kw',
    musicInfo: { songmid: '1', name: 'x', singer: 'y' },
    quality: '128k',
  });
  ok('取链命中排在最前的音源', url.sourceId === c.id, `${url.sourceId} vs ${c.id}`);

  const cfgIds = sm.getConfig().sources.map((s) => s.id);
  ok('配置数组同步持久化', JSON.stringify(cfgIds) === JSON.stringify([c.id, a.id, b.id]), JSON.stringify(cfgIds));

  // 恢复原顺序后取链应回到 A
  sm.reorderSources(ids);
  const url2 = await sm.resolveMusicUrl({
    sourcePlatform: 'kw',
    musicInfo: { songmid: '1', name: 'x', singer: 'y' },
    quality: '128k',
  });
  ok('恢复顺序后取链回到 A', url2.sourceId === a.id, url2.sourceId);

  ids.forEach((id) => sm.removeSource(id));

  console.log(`\n${fail ? '✗' : '✓'} source-order：${pass} 通过 / ${fail} 失败\n`);
  if (fail) process.exitCode = 1;
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
