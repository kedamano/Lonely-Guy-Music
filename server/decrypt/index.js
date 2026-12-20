'use strict';
/**
 * 加密音频解码分派。
 *
 * 只有通过硬验收的格式才注册解码器；其余一律返回
 * `{ ok: false, reason: 'unsupported-<fmt>' }`，由调用方决定提示文案。
 * 自动嗅探只使用有稳定内容特征的格式。TM2 没有魔数，只在调用方明确
 * 给出 tm2/tm6 扩展名时回退，避免普通文件被误判。
 */

const ncm = require('./ncm');
const qmc = require('./qmc');
const kwm = require('./kwm');
const tm2 = require('./tm2');

const DECODERS = [
  {
    format: 'ncm',
    // 可核对来源：ncm-decrypt@0.0.4 dist/worker/index.js（NcmDecrypt）
    source: 'ncm-decrypt@0.0.4',
    detect: ncm.detect,
    decode: ncm.decodeNcm,
  },
  {
    format: 'qmc',
    // 可核对来源：unlock-music@1.10.3 src/decrypt/qmc*.ts
    source: 'unlock-music@1.10.3',
    detect: qmc.detectQmc,
    decode: qmc.decodeQmc,
  },
  {
    format: 'kwm',
    // 可核对来源：unlock-music@1.10.3 src/decrypt/kwm.ts
    source: 'unlock-music@1.10.3',
    detect: kwm.detectKwm,
    decode: kwm.decodeKwm,
  },
];

const HINT_RE = /^[a-z0-9]{1,12}$/;
const TM2_HINTS = new Set(['tm2', 'tm6']);

/** 扩展名提示只用于「已知不支持」的报错，必须白名单化，避免回显任意字符串。 */
function normalizeHint(hint) {
  const text = String(hint == null ? '' : hint)
    .toLowerCase()
    .replace(/^\./, '');
  return HINT_RE.test(text) ? text : '';
}

/** @returns {string} 命中的格式 id；未命中返回空串。 */
function detectFormat(buf) {
  for (const decoder of DECODERS) {
    if (decoder.detect(buf)) return decoder.format;
  }
  return '';
}

/**
 * @param {Buffer} buf 加密音频原始字节
 * @param {string} [hint] 扩展名（可带点），只用于不支持时的原因
 * @returns {{ok: true, audio: Buffer, format: string, meta: object}
 *   | {ok: false, reason: string}}
 */
function decodeAudioBuffer(buf, hint) {
  const format = detectFormat(buf);
  const normalizedHint = normalizeHint(hint);
  if (!format) {
    if (TM2_HINTS.has(normalizedHint)) {
      const decoded = tm2.decodeTm2(buf);
      if (decoded.ok || decoded.reason !== 'not-tm2') return decoded;
    }
    return { ok: false, reason: `unsupported-${normalizedHint || 'unknown'}` };
  }
  const decoder = DECODERS.find((item) => item.format === format);
  return decoder.decode(buf);
}

module.exports = { DECODERS, detectFormat, decodeAudioBuffer, normalizeHint };
