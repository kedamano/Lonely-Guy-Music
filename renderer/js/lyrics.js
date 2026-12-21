import {
  detectLyricFormat, decodeLRCX, decodeKRC, parseA2LRC, parseEnhancedLRC,
  parseKRC, parseYRC, parseQRC,
} from './lyrics-formats.js';
import { parseTTML } from './lyrics-ttml.js';

// LRC 歌词解析与逐行定位
export function parseLRC(text) {
  if (!text) return [];
  const lines = [];
  const tagRe = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  text.split('\n').forEach((line) => {
    const tags = line.match(tagRe);
    if (!tags) return;
    const content = line.replace(tagRe, '').trim();
    if (!content) return;
    tags.forEach((tag) => {
      const p = tag.match(/\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/);
      const min = +p[1], sec = +p[2];
      const ms = p[3] ? +String(p[3]).padEnd(3, '0') : 0;
      lines.push({ time: min * 60 + sec + ms / 1000, text: content, words: [] });
    });
  });
  lines.sort((a, b) => a.time - b.time);
  // 每行时长 = 下一行时间 - 本行时间（卡拉OK逐字高亮用）
  for (let i = 0; i < lines.length; i++) {
    const next = lines[i + 1];
    lines[i].duration = next ? Math.max(0.3, next.time - lines[i].time) : 4;
  }
  return lines;
}

// 下载落盘的歌词把译文拼在原文后面，用 [译文] 标记分隔。
// 读回时先拆成「原文 / 译文」两段，分别解析后再归并，避免译文被当普通行丢掉。
export function splitTranslation(text) {
  if (typeof text !== 'string' || !text) return { main: '', transText: '', hasTrans: false };
  const idx = text.indexOf('[译文]');
  if (idx < 0) return { main: text, transText: '', hasTrans: false };
  return {
    main: text.slice(0, idx),
    transText: text.slice(idx + '[译文]'.length).replace(/^\s+/, ''),
    hasTrans: true,
  };
}

// KRC 的线上载荷是 base64（无 LRC 时间标签），detectLyricFormat 认不出来。
// 这里用字符集粗判：只含 base64 字符、长度合理、没有歌词标签，才尝试 KRC 解码。
function isKrcBase64(text) {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  if (t.length < 32 || t.length > 200000) return false;
  return !/[^A-Za-z0-9+/=\s]/.test(t);
}

// 多语言分节：[language:zh] / [language:en] 把同一份载荷切成多段，
// 第一段是原文、后续段是译文（部分平台会把逐字歌词与多语言译文放在同一份里）。
// 返回去空后的正文数组；没有分节标记时返回单元素数组。
export function splitLanguageSections(text) {
  if (typeof text !== 'string' || !text) return [];
  const re = /^\[language:[^\]]*\]\s*$/gim;
  const parts = [];
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    parts.push(text.slice(last, m.index));
    last = re.lastIndex;
  }
  parts.push(text.slice(last));
  return parts.map((p) => p.trim()).filter(Boolean);
}

// 统一入口：按内容识别 KRC / LRCX / YRC / QRC，其余一律按普通 LRC 解析。
// 解码器抛错或解不出行时静默回落到 LRC，避免一句坏歌词让整首变空白。
// 返回 Promise：KRC 载荷需要异步解压，其余格式同步解析后立即 resolve。
const PARSERS = {
  lrcx: parseEnhancedLRC, a2: parseA2LRC, krc: parseKRC,
  yrc: parseYRC, qrc: parseQRC, ttml: parseTTML,
};

export async function parseLyricAuto(text) {
  if (typeof text !== 'string' || !text) return { lines: [], format: 'unknown' };
  let { main, transText, hasTrans } = splitTranslation(text);

  // KRC 的线上载荷是 base64（没有歌词标签，detectLyricFormat 认不出）：先解压，
  // 解压后再做多语言分节与格式识别。解压失败时原样走后续兜底。
  if (isKrcBase64(main)) {
    const decoded = await decodeKRC(main);
    if (decoded) main = decoded;
  }

  // [language:xx] 多语言分节：第一段原文、其余段拼成译文；已有 [译文] 时不覆盖。
  if (!hasTrans) {
    const sections = splitLanguageSections(main);
    if (sections.length > 1) {
      main = sections[0];
      transText = sections.slice(1).join('\n');
      hasTrans = true;
    }
  }

  const format = detectLyricFormat(main);
  let lines = [];
  const parser = PARSERS[format];
  if (parser) {
    try {
      lines = parser(main);
    } catch (_) { lines = []; }
  }
  if (!lines.length) lines = parseLRC(decodeLRCX(main));
  return finish(lines, format === 'unknown' ? 'lrc' : format, transText, hasTrans);
}

function finish(lines, format, transText, hasTrans) {
  if (hasTrans && transText) attachTranslation(lines, transText);
  return { lines, format };
}

// 网易云 tlyric 的时间轴常与原歌词不一一对应（译文行更少或整体偏移）。
// 三轮对齐，逐级兜底，宁可留空也不串行：
//   1) 时间落在主行区间内（时间轴对齐时最准）
//   2) 对仍缺译文的行做时间最近邻（应对译文稀疏 / 整体偏移）
//   3) 行数一致但时间轴完全对不上时，按行序兜底
// field 允许复用同一套对齐逻辑给其他字段（例如平台自带的 romalrc → line.roman）。
export function attachTranslation(lines, tlyricText, field = 'trans') {
  const tr = parseLRC(tlyricText);
  if (!lines || !lines.length || !tr.length) return lines;
  // 第一轮：译文落在主行区间内
  let ti = 0;
  lines.forEach((line, i) => {
    const next = lines[i + 1];
    const end = next ? next.time : Infinity;
    const buf = [];
    while (ti < tr.length && tr[ti].time < end) {
      if (tr[ti].time >= line.time - 0.5) buf.push(tr[ti].text);
      ti++;
    }
    if (buf.length) line[field] = buf.join(' ');
  });
  // 第二轮：时间最近邻，补上区间对齐漏掉的行
  for (const line of lines) {
    if (line[field]) continue;
    const mid = line.time + (line.duration || 0) / 2;
    let best = -1;
    let bestD = Infinity;
    for (let j = 0; j < tr.length; j++) {
      const d = Math.abs(tr[j].time - mid);
      if (d < bestD) { bestD = d; best = j; }
    }
    const tol = Math.max(3, (line.duration || 2) * 1.5);
    if (best >= 0 && bestD <= tol) line[field] = tr[best].text;
  }
  // 第三轮：行数一致但时间轴完全对不上时按行序兜底
  if (lines.some((l) => !l[field]) && tr.length === lines.length) {
    lines.forEach((l, i) => { if (!l[field]) l[field] = tr[i].text; });
  }
  return lines;
}

// 返回当前时间对应的歌词行索引（-1 表示还没开始）
export function activeLine(lines, time) {
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time <= time + 0.15) idx = i; else break;
  }
  return idx;
}
