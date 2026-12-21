// 逐字歌词格式解码：KRC（酷狗）/ LRCX（酷我）/ YRC·QRC（QQ 音乐）
// 行模型统一为 { time, duration, text, words: [{ t, d, text }] }，t/d 单位为秒。
// 浏览器与 Node 门禁脚本共用这一份实现（ESM），不写第二份 CommonJS 版本。

function toSec(ms) {
  return Math.max(0, Number(ms) || 0) / 1000;
}

// 酷我 LRCX：`<l,r>` 是打散过的边界值，l≈起始-时长、r≈起始+时长。
// 还原方式：起始=(l+r)/2，时长=|r-l|/2；`[kuwo:n]` 的十进制各位是缩放因子，
// 第 1 位除起始、第 2 位除时长，缺位或 0 按 1（即不缩放）处理。
// ⚠ 因子语义按 bodian `lrcx` 的公开实现推断，未用真实酷我样本核对过；
// 因此这里只做「有因子才换算、无因子/因子非法则原样保留」的保守处理。
export function decodeLRCX(text) {
  if (typeof text !== 'string' || !text) return '';
  const tag = text.match(/\[kuwo:([^\]]*)\]/);
  const stripped = text.replace(/\[kuwo:[^\]]*\]/g, '');
  if (!tag) return stripped;
  const digits = String(tag[1]).replace(/[^\d]/g, '');
  const startFactor = Number(digits[0]) || 1;
  const durationFactor = Number(digits[1]) || 1;
  return stripped.replace(/<(-?\d+),(-?\d+)>/g, (_m, l, r) => {
    const a = Number(l);
    const b = Number(r);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return `<${l},${r}>`;
    const start = Math.trunc(Math.abs((a + b) / (2 * startFactor)));
    const dur = Math.trunc(Math.abs(Math.abs(b - a) / (2 * durationFactor)));
    return `<${start},${dur}>`;
  });
}

// 逐字标签：`<offset,dur[,0]>字`（KRC/LRCX）或 `(offset,dur[,0])字`（YRC/QRC）
const WORD_RES = {
  angle: /<(-?\d+),(-?\d+)(?:,-?\d+)?>([^<>]+)/g,
  paren: /\((-?\d+),(-?\d+)(?:,-?\d+)?\)([^()]+)/g,
};
const LRC_TAG_RE = /^\s*\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/;

// 解析 "[startMs,durMs]<…>字"（KRC/YRC/QRC）或 "[mm:ss.xx]<…>字"（LRCX/增强 LRC）
// absolute=true 时视标签里的起始值为「相对整首的绝对毫秒」（LRCX 就是这种），
// 否则按「相对该行起始的偏移」处理（KRC / YRC / QRC）。
export function parseWordLines(text, { wrap = 'angle', absolute = false } = {}) {
  if (typeof text !== 'string' || !text) return [];
  const lrcHeadRe = new RegExp(LRC_TAG_RE.source, 'g');
  const lines = [];
  for (const raw of text.split('\n')) {
    let baseMs = 0;
    let durMs = 0;
    let rest = raw;

    const pair = rest.match(/^\s*\[(\d+),(\d+)\]\s*/);
    if (pair) {
      baseMs = Number(pair[1]);
      durMs = Number(pair[2]);
      rest = rest.slice(pair[0].length);
    } else {
      // LRC 风格时间头，可能一行多个：[00:01.00][00:05.00]…
      const first = rest.match(LRC_TAG_RE);
      if (!first) continue;
      const ms = first[3] ? Number(first[3].padEnd(3, '0').slice(0, 3)) : 0;
      baseMs = Number(first[1]) * 60000 + Number(first[2]) * 1000 + ms;
      rest = rest.replace(lrcHeadRe, '');
    }
    // 行内还可能出现 [1000,500] 这样的块标签（LRCX 常见），属于标记而非歌词
    rest = rest.replace(/\[\d+,\d+\]/g, '');

    const wordRe = new RegExp(WORD_RES[wrap].source, 'g');
    const rawWords = [];
    let m;
    while ((m = wordRe.exec(rest))) {
      const offset = Number(m[1]);
      const d = Number(m[2]);
      const w = m[3];
      if (!w) continue;
      rawWords.push({ offset, d, text: w });
    }
    // absolute:'auto'：首字偏移与行起点同量级时按绝对时间处理。
    // 网易云 yrc 的词标签就是绝对毫秒，而 QQ 音乐 QRC 用行内相对偏移，
    // 两者行头形状相同，只能靠首字偏移量级区分（相对偏移不会超过行时长）。
    const abs = absolute === 'auto'
      ? rawWords.length > 0 && rawWords[0].offset >= baseMs - 100
      : !!absolute;
    const words = rawWords.map((w) => ({
      t: toSec(abs ? w.offset : baseMs + w.offset), d: toSec(w.d), text: w.text,
    }));
    const plain = rest.replace(wordRe, '').trim();
    if (!plain && !words.length) continue;
    // 逐字缺失时整行时长取行尾：用最后一个字的结束时间兜底
    const wordEnd = words.length ? words.reduce((a, w) => Math.max(a, w.t + w.d), 0) : 0;
    const dur = durMs
      ? toSec(durMs)
      : Math.max(0.3, words.length ? wordEnd - toSec(baseMs) : 0);
    lines.push({
      time: toSec(baseMs),
      duration: Number.isFinite(dur) && dur > 0 ? dur : Math.max(0.3, words.reduce((a, w) => a + w.d, 0)),
      text: words.length ? words.map((w) => w.text).join('') : plain,
      words,
    });
  }
  return lines.sort((a, b) => a.time - b.time);
}

export function parseEnhancedLRC(text) {
  return parseWordLines(decodeLRCX(text), { wrap: 'angle', absolute: true });
}

export function parseKRC(text) {
  return parseWordLines(text, { wrap: 'angle' });
}

export function parseYRC(text) {
  return parseWordLines(text, { wrap: 'paren', absolute: 'auto' });
}

export function parseQRC(text) {
  return parseWordLines(text, { wrap: 'paren' });
}

// A2 增强歌词：[mm:ss.xx]<mm:ss.xx>字。词标签是「相对整首的绝对时间」，本身不带时长，
// 时长由下一个词 / 下一行起点推导。部分平台私有逐字变体会输出这种形状，
// 与 LRCX 的区别是尖括号里是时间（冒号）而不是 `<l,r>` 边界（逗号）。
export function parseA2LRC(text) {
  if (typeof text !== 'string' || !text) return [];
  const headRe = new RegExp(LRC_TAG_RE.source, 'g');
  const wordRe = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>([^<>]+)/g;
  const lines = [];
  for (const raw of text.split('\n')) {
    const head = raw.match(LRC_TAG_RE);
    if (!head) continue;
    const hms = head[3] ? Number(head[3].padEnd(3, '0').slice(0, 3)) : 0;
    const baseMs = Number(head[1]) * 60000 + Number(head[2]) * 1000 + hms;
    const rest = raw.replace(headRe, '');
    const words = [];
    let m;
    wordRe.lastIndex = 0;
    while ((m = wordRe.exec(rest))) {
      const wms = m[3] ? Number(m[3].padEnd(3, '0').slice(0, 3)) : 0;
      const t = Number(m[1]) * 60000 + Number(m[2]) * 1000 + wms;
      words.push({ t: toSec(t), d: 0, text: m[4] });
    }
    const plain = rest.replace(/<[^<>]*>/g, '').trim();
    if (!plain && !words.length) continue;
    lines.push({
      time: toSec(baseMs),
      duration: 0,
      text: plain || words.map((w) => w.text).join(''),
      words,
    });
  }
  lines.sort((a, b) => a.time - b.time);
  // 词时长 = 下一词起点 - 本词起点；行尾词用下一行起点兜底。行时长沿用「下一行 - 本行」。
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = lines[i + 1];
    const lineEnd = next ? next.time : Infinity;
    for (let j = 0; j < line.words.length; j++) {
      const w = line.words[j];
      const nextT = j + 1 < line.words.length ? line.words[j + 1].t : lineEnd;
      w.d = Math.max(0.05, (Number.isFinite(nextT) ? nextT : w.t + 0.5) - w.t);
    }
    const lastWord = line.words[line.words.length - 1];
    const tail = lastWord ? lastWord.t + lastWord.d : line.time + 4;
    line.duration = next ? Math.max(0.3, next.time - line.time) : Math.max(0.3, tail - line.time);
  }
  return lines;
}

// KRC：base64 → zlib inflate → 每字节 XOR 0x40 → 去 "krc1" 头。
// 注意顺序：先解压再异或（异或后的数据不是合法 zlib 流）。
// 用 Web 的 DecompressionStream，浏览器与 Node 18+ 都自带，无需 zlib 分支。
export async function decodeKRC(b64) {
  if (typeof b64 !== 'string' || !b64) return '';
  try {
    const bin = atob(b64.trim());
    const packed = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) packed[i] = bin.charCodeAt(i);
    const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate'));
    const buf = await new Response(stream).arrayBuffer();
    const raw = new Uint8Array(buf);
    for (let i = 0; i < raw.length; i++) raw[i] ^= 0x40;
    let text = new TextDecoder('utf-8').decode(raw);
    if (text.startsWith('krc1')) text = text.slice(4);
    return text;
  } catch {
    return '';
  }
}

export function detectLyricFormat(text) {
  if (typeof text !== 'string' || !text.trim()) return 'unknown';
  if (/\[kuwo:/.test(text)) return 'lrcx';
  if (/<\?xml|xmlns=["'][^"']*ttml/i.test(text)) return 'ttml';
  if (/^\[\d+,\d+\]</m.test(text)) return 'krc';
  if (/^\[\d+,\d+\]\(/m.test(text)) return 'yrc';
  // A2：[mm:ss.xx]<mm:ss.xx>字，必须在普通 LRC 判定之前（它也以 [mm:ss] 开头）
  if (/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]\s*<\d{1,3}:\d{1,2}/.test(text)) return 'a2';
  if (/^\s*\[\d{1,2}:\d{1,2}/m.test(text)) return 'lrc';
  return 'unknown';
}
