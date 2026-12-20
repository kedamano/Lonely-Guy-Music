'use strict';
/**
 * 逐字歌词进度回归：lineProgress / wordProgress 是 CSS 流光的唯一数据源，
 * 越界、缺词、词时长为 0 都不能把高亮写飞。
 */

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}
function near(a, b, eps = 0.002) {
  return Math.abs(a - b) <= eps;
}

(async () => {
  const k = await import('../renderer/js/karaoke.js');
  const line = { time: 10, duration: 4, text: '你好世界', words: [] };

  ok('无词时进度按行时长', near(k.lineProgress(12, line, []), 0.5));
  ok('行开始为 0', near(k.lineProgress(10, line, []), 0));
  ok('行结束为 1', near(k.lineProgress(14, line, []), 1));
  ok('行前进度为 0', near(k.lineProgress(1, line, []), 0));
  ok('行后进度封顶 1', near(k.lineProgress(30, line, []), 1));
  ok('时刻非数字回落 0', near(k.lineProgress(NaN, line, []), 0));

  const words = [
    { t: 10, d: 0.5, text: '你' },
    { t: 10.5, d: 1.5, text: '好世界' },
  ];
  ok('有词时以首词起点为 0', near(k.lineProgress(10, line, words), 0));
  ok('有词时按首尾词跨度均分', near(k.lineProgress(11, line, words), 0.5));
  ok('有词时末词结束为 1', near(k.lineProgress(12, line, words), 1));
  ok('有词时向前不越界', near(k.lineProgress(9, line, words), 0));

  ok('词开始为 0', near(k.wordProgress(10, words[0]), 0));
  ok('词一半为 0.5', near(k.wordProgress(10.25, words[0]), 0.5));
  ok('词结束为 1', near(k.wordProgress(10.5, words[0]), 1));
  ok('未到的词进度 0', near(k.wordProgress(10.2, words[1]), 0));
  ok('词时长为 0 落回 120ms 兜底', near(k.wordProgress(10.06, { t: 10, d: 0, text: 'x' }), 0.5));
  ok('缺词对象安全', near(k.wordProgress(10, null), 0));
  ok('时刻非数字回落 0', near(k.wordProgress(NaN, words[0]), 0));

  console.log(`\n${fail ? '✗' : '✓'} karaoke：${pass} 通过 / ${fail} 失败\n`);
  process.exitCode = fail ? 1 : 0;
})();
