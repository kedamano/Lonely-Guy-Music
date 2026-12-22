'use strict';
/**
 * 歌词兜底链回归：空结果不能算命中，严格同曲必须达标。
 *
 * resolveLyric 的四级兜底（原生→音源→备选来源→同曲搜索）是「歌能播但歌词空」
 * 的修复核心，这里用 __test 导出的纯函数 + normalizeLyric 校验空载荷，
 * 全部本地完成，不依赖任何网络或外部进程。
 */

const { __test: T } = require('../server/lyrics-fallback.js');
const { normalizeLyric, isUsableLyric } = require('../server/lyrics-util.js');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

// —— 缓存键：优先用平台内的曲目 id，无 id 退化为名称+歌手+时长的哈希 ——
const k1 = T.cacheKey({ platform: 'kg', id: 5, musicInfo: { hash: 'abc' }, name: 'x', artist: 'y' });
ok('缓存键用平台+曲目id', k1 === 'kg:abc', k1);
const k2 = T.cacheKey({ platform: 'kg', name: '歌名', artist: '歌手', duration: 200000 });
ok('缓存键无id退化为查询', k2.startsWith('q:'), k2);
ok('缓存键平台名归一', T.cacheKey({ platform: 'TX', id: 'M' }) === 'tx:M');

// —— maybeBase64：短串 / 含标签的文本不应被误当 base64 ——
ok('普通 LRC 不当 base64', maybeSafe('[00:12.00]你好') === '[00:12.00]你好');
ok('含标签的串不当 base64', maybeSafe('[ti:歌名]') === '[ti:歌名]');

function maybeSafe(s) { return T.maybeBase64(s); }

// —— 严格同曲候选：相似度不足不入选 ——
const target = { name: '晴天', artist: '周杰伦', duration: 240000 };
const good = { platform: 'kg', platformId: 'g1', name: '晴天', artist: '周杰伦', duration: 239000, musicInfo: {} };
const badName = { platform: 'kg', platformId: 'g2', name: '阴天', artist: '周杰伦', duration: 239000, musicInfo: {} };
const badDuration = { platform: 'kg', platformId: 'g3', name: '晴天', artist: '周杰伦', duration: 100000, musicInfo: {} };
const cands = T.strictCandidates([good, badName, badDuration], target);
ok('严格同曲只留达标项', cands.length === 1 && cands[0].track.platformId === 'g1',
  `got ${cands.length}`);
ok('严格同曲过滤歌名不符', !cands.some((c) => c.track.platformId === 'g2'));
ok('严格同曲过滤时长不符', !cands.some((c) => c.track.platformId === 'g3'));
ok('严格同曲去重', T.strictCandidates([good, { ...good }], target).length === 1);
ok('严格同曲空列表', T.strictCandidates([], target).length === 0);

// —— 空结果校验：占位文案 / 空串 / HTML 页都不能算有效歌词 ——
ok('空串不算歌词', !isUsableLyric(''));
ok('暂无歌词不算', !isUsableLyric('暂无歌词，请欣赏'));
ok('纯音乐不算', !isUsableLyric('纯音乐'));
ok('HTML 页不算', !isUsableLyric('<!DOCTYPE html><html><body>x</body></html>'));
ok('只有时间标签不算', !isUsableLyric('[00:01.00]'));
ok('有正文的 LRC 算', isUsableLyric('[00:01.00]你好世界'));
ok('纯文本够长算（会被转成 LRC）', isUsableLyric('这是一段足够长的纯文本歌词正文'));

// 兜底链各平台原生接口返回的 tlyric 已是扁平字符串，这里按真实形状校验
const norm = normalizeLyric({ lyric: '[00:01.00]你好', tlyric: '[00:01.00]hi' });
ok('normalizeLyric 取正文', norm.lyric.includes('你好'));
ok('normalizeLyric 取译文', norm.tlyric.includes('hi'));
ok('normalizeLyric 空载荷给空', normalizeLyric({ lrc: { lyric: '暂无歌词' } }).lyric === '');

console.log(`\n${fail ? '✗' : '✓'} lyrics-fallback：${pass} 通过 / ${fail} 失败\n`);
process.exitCode = fail ? 1 : 0;
