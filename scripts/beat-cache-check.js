'use strict';
// B4 门禁：节拍缓存键、TTL、损坏数据、截断与清理
const path = require('path');
const { pathToFileURL } = require('url');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}
function fakeStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    dump: map,
  };
}

(async () => {
  const cache = await import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'js', 'beat-cache.js')).href);
  const D = 24 * 60 * 60 * 1000;
  const now = 1_700_000_000_000;
  const beat = (at = now, count = 3) => ({
    bpm: 120, confidence: 0.9, anchor: 0.1, duration: 200,
    onsets: Array.from({ length: count }, (_, i) => 0.1 + i * 0.5), at,
  });

  ok('缓存键格式', cache.makeKey('wy', 123) === 'beat:v1:wy:123');
  ok('缓存键容错空平台', cache.makeKey('', 0) === 'beat:v1:wy:0');
  ok('TTL 常量为 30 天', cache.BEAT_TTL === 30 * D);

  const s = fakeStorage();
  const key = cache.makeKey('tx', 'abc');
  ok('写入成功', cache.writeBeat(s, key, beat(), now) === true);
  ok('第 30 天仍有效', cache.readBeat(s, key, now + 30 * D) !== null);
  ok('第 31 天失效', cache.readBeat(s, key, now + 31 * D) === null);
  ok('失效数据已删除', s.getItem(key) === null);

  cache.writeBeat(s, key, beat(now, 80), now);
  const truncated = cache.readBeat(s, key, now);
  ok('onsets 读取截断到 64', truncated.onsets.length === 64);
  ok('bpm 读取正确', truncated.bpm === 120);
  ok('confidence 被夹紧', cache.writeBeat(s, key, { ...beat(), confidence: 4 }, now) && cache.readBeat(s, key, now).confidence === 1);

  s.setItem(key, '{broken');
  ok('损坏 JSON 返回 null', cache.readBeat(s, key, now) === null);
  ok('损坏 JSON 自动删除', s.getItem(key) === null);
  s.setItem(key, JSON.stringify({ ...beat(), bpm: 'nope' }));
  ok('非法 bpm 返回 null', cache.readBeat(s, key, now) === null);
  s.setItem(key, JSON.stringify({ ...beat(), onsets: [] }));
  ok('空拍点返回 null', cache.readBeat(s, key, now) === null);

  const p = fakeStorage();
  cache.writeBeat(p, cache.makeKey('wy', 1), beat(now), now);
  cache.writeBeat(p, cache.makeKey('wy', 2), beat(now - 31 * D), now - 31 * D);
  cache.writeBeat(p, cache.makeKey('wy', 3), beat(now - 31 * D), now - 31 * D);
  p.setItem('other:key', 'keep');
  ok('prune 返回删除数', cache.pruneBeats(p, now) === 2);
  ok('prune 保留有效项', p.getItem(cache.makeKey('wy', 1)) !== null);
  ok('prune 不碰其他 key', p.getItem('other:key') === 'keep');

  const broken = {
    getItem() { throw new Error('read denied'); },
    setItem() { throw new Error('write denied'); },
    removeItem() { throw new Error('remove denied'); },
    get length() { throw new Error('length denied'); },
    key() { throw new Error('key denied'); },
  };
  ok('storage 抛错时读取不崩溃', cache.readBeat(broken, key, now) === null);
  ok('storage 抛错时写入返回 false', cache.writeBeat(broken, key, beat(), now) === false);
  ok('storage 抛错时 prune 返回 0', cache.pruneBeats(broken, now) === 0);
  ok('makeKey 对 null id 稳定', cache.makeKey('wy', null) === 'beat:v1:wy:');

  console.log(`\n${fail ? '✗' : '✓'} beat-cache：${pass} 通过 / ${fail} 失败\n`);
  process.exit(fail ? 1 : 0);
})();
