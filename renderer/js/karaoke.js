// 逐字歌词的进度计算（纯函数，便于 Node 侧回归）。
//
// 行模型来自 lyrics-formats.js / lyrics-ttml.js：
//   { time, duration, text, words: [{ t, d, text }] }
// 有 words 时按真实词时间算；没有时退回「整行按行时长均分」。
// 返回的进度都是 0..1，越界一律夹紧，调用方不需要再判空。

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

/** 单行整体扫过进度：首词开始 → 末词结束。words 为空则用行时长。 */
export function lineProgress(cur, line, words) {
  const list = Array.isArray(words) ? words : [];
  if (list.length) {
    const first = list[0];
    const last = list[list.length - 1];
    const t0 = Number(first.t) || 0;
    const end = (Number(last.t) || 0) + (Number(last.d) || 0.12);
    const span = Math.max(0.12, end - t0);
    return clamp01((cur - t0) / span);
  }
  if (!line) return 0;
  const start = Number(line.time) || 0;
  const dur = Math.max(0.1, Number(line.duration) || 3);
  return clamp01((cur - start) / dur);
}

/** 单个词自己的扫过进度：到了该词才开始走，走完停在 1。 */
export function wordProgress(cur, word) {
  if (!word) return 0;
  const t = Number(word.t) || 0;
  // 词时长缺失或为 0 时落回 120ms：既不会除零，也不会让一个字瞬间跳满
  const d = Number(word.d) > 0 ? Number(word.d) : 0.12;
  return clamp01((cur - t) / d);
}
