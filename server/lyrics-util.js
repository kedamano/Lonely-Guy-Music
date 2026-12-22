'use strict';
/**
 * 歌词载荷归一化与校验（纯函数）。
 *
 * 各家音源返回歌词的形状差异极大：
 *   - 字符串 LRC / KRC base64 / 逐字 JSON（yrc、qrc 形状）
 *   - { lyric } / { lrc } / { lyric: { lyric } } / { data: { lyric } } / [ {...} ]
 *   - 被二次 JSON.stringify 过的字符串
 *   - HTML 实体、UTF-8 BOM、占位文案「暂无歌词」
 *
 * 上层（source-manager 的 Promise.any、歌词兜底链）必须先把这些收敛成
 * 「有内容就一定有行」的字符串，否则空结果会先赢下竞速，把真正有歌词的音源挤掉。
 */

const { cleanText, decodeEntities } = require('./song-utils');

const MAX_TEXT = 400000;
const TIME_TAG_RE = /\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/;
const BASE64_RE = /^[A-Za-z0-9+/=\r\n]+$/;

// 归一化后（去标点空白）的整段占位文案
const PLACEHOLDERS = new Set([
  '', '暂无歌词', '暂无', '无歌词', '没有歌词', '纯音乐', '请欣赏', '请欣赏旋律',
  '暂无歌词请欣赏', '暂无歌词请欣赏旋律', '该歌曲没有歌词', '无', 'n/a', 'null',
  'undefined', 'none', 'instrumental', 'nolyrics', 'onlymusic',
]);

const TEXT_FIELDS = [
  'lyric', 'lrc', 'krc', 'yrc', 'qrc', 'lrcx', 'ttml', 'a2',
  'text', 'content', 'lyrics', 'lyricText',
];
const TRANS_FIELDS = ['tlyric', 'trans', 'translation', 'translated', 'transText'];
const ROMAN_FIELDS = ['romalrc', 'roman', 'romalyric', 'rlyric'];

/** 去 BOM、统一换行、解 HTML 实体、截断超长载荷 */
function normalizeText(raw) {
  if (raw == null) return '';
  let s = String(raw);
  if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
  s = s.replace(/\r\n?/g, '\n').replace(/\u0000/g, '');
  s = decodeEntities(s);
  if (s.length > MAX_TEXT) s = s.slice(0, MAX_TEXT);
  return s;
}

/**
 * 从任意形状里递归找歌词正文。
 * 深度限制 4 层，先按字段名找，再下探 data / result。
 * 字符串若是 JSON 载荷会先解析，避免把 {"lyric":""} 当成正文。
 */
function pickText(value, fields, depth = 0) {
  if (value == null || depth > 4) return '';
  if (typeof value === 'string') {
    const s = value.trim();
    if (!s) return '';
    if (s[0] === '{' || s[0] === '[') {
      try {
        const parsed = JSON.parse(s);
        const got = pickText(parsed, fields, depth + 1);
        if (got) return got;
        return '';
      } catch (_) { /* 不是 JSON，按原文处理 */ }
    }
    return value;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const got = pickText(item, fields, depth + 1);
      if (got) return got;
    }
    return '';
  }
  if (typeof value === 'object') {
    for (const f of fields) {
      const got = pickText(value[f], fields, depth + 1);
      if (got) return got;
    }
    for (const key of ['data', 'result']) {
      const nested = value[key];
      if (nested && typeof nested === 'object') {
        const got = pickText(nested, fields, depth + 1);
        if (got) return got;
      }
    }
    return '';
  }
  return '';
}

/** HTML 错误页 / 网关拦截页不是歌词；TTML 自身也含 body，需要先区分 */
function isHtmlDocument(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  if (/^<\?xml[\s>]/i.test(s) && /<tt[\s>]/i.test(s)) return false;
  if (/^<tt[\s>]/i.test(s) && /<\/tt>/i.test(s)) return false;
  return /^<!doctype\s+html/i.test(s)
    || /^<html[\s>]/i.test(s)
    || /<head[\s>]/i.test(s)
    || /<body[\s>]/i.test(s);
}

/**
 * 去掉时间标签后的正文行。
 * 只剥普通 LRC 时间轴与元信息，保留 TTML / KRC / LRCX / YRC 的私有标签，
 * 避免把逐字歌词误判成空文本。
 */
function textLines(text) {
  const out = [];
  String(text == null ? '' : text).split('\n').forEach((raw) => {
    const line = cleanText(
      raw
        .replace(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g, '')
        .replace(/^\[[a-zA-Z]+:.*\]$/, ''),
    );
    if (!line) return;
    if (/^\[[a-zA-Z]+:.*\]$/.test(line)) return; // [ti:xxx] 之类的元信息行
    out.push(line);
  });
  return out;
}

/** 整段只有「暂无歌词 / 纯音乐」之类的占位文案 */
function isPlaceholder(text) {
  if (text == null) return true;
  const lines = textLines(text);
  const compact = lines.join('').replace(/[\s·。，,.、!！?？~～…—_-]/g, '').toLowerCase();
  if (!compact) return true;
  if (PLACEHOLDERS.has(compact)) return true;
  // 「暂无歌词，请欣赏」「纯音乐，请欣赏」这类带尾巴的占位
  return compact.length <= 14 && /^(暂无歌词|无歌词|没有歌词|纯音乐|请欣赏)/.test(compact);
}

/** 仅由 base64 字符组成的长串才可能是 KRC 等压缩载荷 */
function looksLikeBase64(text) {
  const s = String(text || '').trim();
  if (s.length < 48 || s.length > 200000) return false;
  if (!BASE64_RE.test(s)) return false;
  if (/\s{2,}/.test(s)) return false;
  const compact = s.replace(/\s+/g, '');
  if (compact.length < 48) return false;
  return /[A-Z]/.test(compact) && /[a-z]/.test(compact)
    && (/[0-9]/.test(compact) || /=$/.test(compact) || compact.length % 4 === 0);
}

/**
 * KRC base64 / 逐字 JSON / TTML / LRCX / A2：前端有专门的解码器，
 * 这些格式不能按普通 LRC 的「时间标签 + 正文」规则校验。
 */
function isPrivateFormat(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  if (/^<tt[\s>]/i.test(s) && /<\/tt>/i.test(s)) return true;
  if (/^<\?xml[\s>]/i.test(s) && /<tt[\s>]/i.test(s)) return true;
  if (/\[kuwo:/i.test(s)) return true;
  if (/^\[id:\$[0-9A-Fa-f]+\]/m.test(s)) return true;
  if (/^\[\d+,\d+\]\s*[<(]/m.test(s)) return true;
  if (/^\[\d+,\d+\]/m.test(s) && /[<(]\d+,\d+/.test(s)) return true;
  if (/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]\s*<\d{1,3}:\d{1,2}/.test(s)) return true;
  if ((s[0] === '{' || s[0] === '[')
    && /"(?:t|time|start|st|et|duration|words|lyric)"\s*:/.test(s)) return true;
  if (looksLikeBase64(s)) return true;
  return false;
}

/** 给前端 / 日志一个更具体的格式提示 */
function detectFormat(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  if (/^<tt[\s>]/i.test(s) || (/^<\?xml[\s>]/i.test(s) && /<tt[\s>]/i.test(s))) return 'ttml';
  if (/\[kuwo:/i.test(s)) return 'lrcx';
  if (/^\[id:\$[0-9A-Fa-f]+\]/m.test(s)) return 'krc';
  if (/^\[\d+,\d+\]\s*</m.test(s)) return 'krc';
  if (/^\[\d+,\d+\]\s*\(/m.test(s)) return 'yrc';
  if (/^\[\d+,\d+\]/m.test(s) && /[<(]\d+,\d+/.test(s)) return 'qrc';
  if (/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]\s*<\d{1,3}:\d{1,2}/.test(s)) return 'a2';
  if (looksLikeBase64(s)) return 'base64';
  if ((s[0] === '{' || s[0] === '[') && /"(?:t|time|start|st|et|duration|words)"\s*:/.test(s)) return 'json';
  if (TIME_TAG_RE.test(s)) return 'lrc';
  return 'text';
}

/**
 * 校验一段歌词是否「有内容」。
 * 返回 { ok, reason }；reason 只用于写日志/失败汇总，不直接展示给用户。
 */
function validateLyric(text) {
  const s = String(text == null ? '' : text).trim();
  if (!s) return { ok: false, reason: '歌词为空' };
  if (isHtmlDocument(s)) return { ok: false, reason: '返回的是 HTML 页面' };
  if (isPrivateFormat(s)) {
    if (s.length < 12 && !TIME_TAG_RE.test(s)) return { ok: false, reason: '歌词内容过短' };
    return { ok: true, reason: '' };
  }
  if (isPlaceholder(s)) return { ok: false, reason: '只有占位文本' };
  if (TIME_TAG_RE.test(s)) {
    return textLines(s).length
      ? { ok: true, reason: '' }
      : { ok: false, reason: '只有时间标签没有正文' };
  }
  const lines = textLines(s);
  if (!lines.length) return { ok: false, reason: '歌词为空' };
  if (lines.length >= 2) return { ok: true, reason: '' };
  const only = lines[0];
  if (only.length >= 8 && !/^[[{]/.test(only)) return { ok: true, reason: '' };
  return { ok: false, reason: '歌词内容过短' };
}

/** [mm:ss:x] → [mm:ss.xxx]；其余标签原样保留 */
function normalizeTimeTags(text) {
  return String(text == null ? '' : text).replace(
    /\[(\d{1,3}):(\d{1,2}):(\d{1,3})\]/g,
    (m, mm, ss, frac) => `[${mm}:${ss}.${String(frac).padEnd(3, '0').slice(0, 3)}]`,
  );
}

function lrcStamp(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${String(m).padStart(2, '0')}:${rest.toFixed(2).padStart(5, '0')}`;
}

/**
 * 纯文本歌词 → 带时间轴的 LRC。
 * 有总时长就按「前奏 2s、结尾留 4s」均分，没有就每行 4s。
 * 这样滚动歌词至少能跟住播放进度，不会整段挤在 0 秒。
 */
function textToLrc(text, durationMs) {
  const lines = textLines(text);
  if (!lines.length) return '';
  const count = lines.length;
  const totalSec = Number(durationMs || 0) / 1000;
  const start = 2;
  const end = totalSec > 0 ? Math.max(start + count * 1.5, totalSec - 4) : start + count * 4;
  let step = count > 1 ? (end - start) / (count - 1) : 0;
  if (!Number.isFinite(step) || step < 0.5) step = 4;
  return lines.map((line, i) => `[${lrcStamp(start + i * step)}]${line}`).join('\n');
}

/** 译文 / 罗马音走同一套校验，但允许行数比原文少 */
function normalizeAuxiliary(raw, duration) {
  const text = normalizeText(raw).trim();
  if (!text) return { text: '', converted: false };
  const check = validateLyric(text);
  if (!check.ok) return { text: '', converted: false };
  if (isPrivateFormat(text)) return { text, converted: false };
  if (TIME_TAG_RE.test(text)) return { text: normalizeTimeTags(text), converted: false };
  return { text: textToLrc(text, duration), converted: true };
}

/**
 * 统一入口：任意原始返回值 → { lyric, tlyric, romalrc, formatHint, converted, reason }。
 * 校验失败时 lyric 为空字符串，调用方据此判定该来源无效。
 */
function normalizeLyric(raw, opts = {}) {
  const duration = Number(opts.duration || 0) || 0;
  const mainRaw = normalizeText(pickText(raw, TEXT_FIELDS)).trim();
  const check = validateLyric(mainRaw);
  if (!check.ok) {
    return {
      lyric: '', tlyric: '', romalrc: '', formatHint: '', converted: false, reason: check.reason,
    };
  }

  let lyric = mainRaw;
  let converted = false;
  let formatHint = detectFormat(lyric) || 'lrc';
  if (isPrivateFormat(lyric)) {
    formatHint = formatHint === 'text' ? 'private' : formatHint;
  } else if (!TIME_TAG_RE.test(lyric)) {
    const lrc = textToLrc(lyric, duration);
    if (lrc) {
      lyric = lrc;
      converted = true;
      formatHint = 'lrc';
    }
  } else {
    lyric = normalizeTimeTags(lyric);
    formatHint = 'lrc';
  }

  const trans = normalizeAuxiliary(pickText(raw, TRANS_FIELDS), duration);
  const roman = normalizeAuxiliary(pickText(raw, ROMAN_FIELDS), duration);

  return {
    lyric,
    tlyric: trans.text,
    romalrc: roman.text,
    formatHint,
    converted,
    reason: '',
  };
}

/** 便捷判定：只关心「这条返回值能不能当歌词用」 */
function isUsableLyric(raw, opts = {}) {
  return !!normalizeLyric(raw, opts).lyric;
}

module.exports = {
  MAX_TEXT,
  TIME_TAG_RE,
  TEXT_FIELDS,
  TRANS_FIELDS,
  ROMAN_FIELDS,
  normalizeText,
  pickText,
  textLines,
  isPlaceholder,
  isHtmlDocument,
  validateLyric,
  normalizeTimeTags,
  textToLrc,
  isPrivateFormat,
  detectFormat,
  normalizeLyric,
  isUsableLyric,
  __test: { pickText, textLines, looksLikeBase64 },
};
