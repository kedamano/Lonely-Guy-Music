'use strict';
/**
 * 酷我 KWM 容器解码（纯函数：不落盘、不写日志、不改输入）。
 *
 * 来源（MIT）：unlock-music@1.10.3 src/decrypt/kwm.ts
 *
 * 容器布局：
 *   [16]   魔数 "yeelion-kuwo-tme" 或 "yeelion-kuwo\0\0\0\0"
 *   [8]    保留
 *   [8]    文件密钥（u64 小端）
 *   [...]  0x400 之前的填充
 *   [n]    加密音频
 *
 * 音频按 32 字节循环掩码异或；掩码由固定字符串与文件密钥的十进制文本异或。
 */

const { sniffFormat } = require('./sniff');

const MAGIC_HEADER = Buffer.from([
  0x79, 0x65, 0x65, 0x6c, 0x69, 0x6f, 0x6e, 0x2d,
  0x6b, 0x75, 0x77, 0x6f, 0x2d, 0x74, 0x6d, 0x65,
]);
const MAGIC_HEADER_2 = Buffer.from([
  0x79, 0x65, 0x65, 0x6c, 0x69, 0x6f, 0x6e, 0x2d,
  0x6b, 0x75, 0x77, 0x6f, 0x00, 0x00, 0x00, 0x00,
]);
const PREDEFINED_KEY = 'MoOtOiTvINGwd2E6n0E1i7L5t2IoOoNk';
const AUDIO_OFFSET = 0x400;
const MASK_SIZE = 32;

function hasPrefix(buf, prefix) {
  return Buffer.isBuffer(buf) && buf.length >= prefix.length && buf.subarray(0, prefix.length).equals(prefix);
}

/** 两种酷我魔数任一命中。 */
function detectKwm(buf) {
  return hasPrefix(buf, MAGIC_HEADER) || hasPrefix(buf, MAGIC_HEADER_2);
}

/** 与参考实现一致：不足 32 位时用原文自身补足，超出时截断。 */
function trimKey(keyRaw) {
  const text = String(keyRaw);
  if (text.length > MASK_SIZE) return text.slice(0, MASK_SIZE);
  if (text.length < MASK_SIZE) return text.padEnd(MASK_SIZE, text);
  return text;
}

function createMaskFromKey(keyBytes) {
  if (!Buffer.isBuffer(keyBytes) || keyBytes.length < 8) throw new Error('kwm: key must be 8 bytes');
  const keyText = trimKey(keyBytes.readBigUInt64LE(0).toString());
  const mask = Buffer.allocUnsafe(MASK_SIZE);
  for (let i = 0; i < MASK_SIZE; i++) {
    mask[i] = (PREDEFINED_KEY.charCodeAt(i) ^ keyText.charCodeAt(i)) & 0xff;
  }
  return mask;
}

function fail(reason) {
  return { ok: false, reason };
}

/**
 * @param {Buffer} buf 完整 KWM 文件
 * @returns {{ok: true, audio: Buffer, format: string, meta: object}
 *   | {ok: false, reason: 'not-kwm'|'too-small'|'bad-audio'}}
 */
function decodeKwm(buf) {
  if (!detectKwm(buf)) return fail('not-kwm');
  if (buf.length < AUDIO_OFFSET) return fail('too-small');

  const mask = createMaskFromKey(buf.subarray(0x18, 0x20));
  const audio = Buffer.allocUnsafe(buf.length - AUDIO_OFFSET);
  for (let i = 0; i < audio.length; i++) {
    audio[i] = buf[AUDIO_OFFSET + i] ^ mask[i % MASK_SIZE];
  }

  const format = sniffFormat(audio);
  if (!format) return fail('bad-audio');
  return { ok: true, audio, format, meta: {} };
}

module.exports = {
  MAGIC_HEADER,
  MAGIC_HEADER_2,
  PREDEFINED_KEY,
  AUDIO_OFFSET,
  MASK_SIZE,
  detectKwm,
  trimKey,
  createMaskFromKey,
  decodeKwm,
};
