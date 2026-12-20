'use strict';
/**
 * 网易云 NCM 容器解码（纯函数：不落盘、不写日志、不改输入）。
 *
 * 容器布局（全部小端）：
 *   [8]      "CTENFDAM"
 *   [2]      版本 / 保留
 *   [4]      keyLen
 *   [keyLen] AES-128-ECB 密文，解密前先逐字节 XOR 0x64
 *   [4]      metaLen
 *   [metaLen] 元信息，XOR 0x63 后是 base64
 *   [4]      CRC
 *   [1]      封面标志
 *   [4]      封面长度
 *   [n]      封面
 *   [4]      保留
 *   [...]    音频，按 256 字节 keyBox 循环 XOR
 *
 * 常量与切分位置来自可运行参考实现 ncm-decrypt@0.0.4
 * （dist/worker/index.js 的 NcmDecrypt）：
 *   - key 明文前 17 字节是 "neteasecloudmusic"；
 *   - 元信息 base64 串前 22 字节是 "163 key(Don't modify):"；
 *   - AES 明文前 6 字节是 "music:"（dj 类型取 mainMusic）。
 * 计划文档里「去掉 0x3a」的写法与参考实现不符，这里以参考实现为准。
 */

const crypto = require('crypto');

const MAGIC = Buffer.from('CTENFDAM', 'ascii');
const CORE_KEY = Buffer.from('687a4852416d736f356b496e62617857', 'hex');
const META_KEY = Buffer.from('2331346C6A6B5F215C5D2630553C2728', 'hex');

const KEY_PLAIN_PREFIX = 17;
const META_B64_PREFIX = 22;
const META_LABEL = 'music:';

// 头部字段是 u32，恶意文件可以声明 4GB。这里给足以覆盖真实文件的硬上限，
// 超限直接拒绝，避免为伪造长度分配大块内存。
const MAX_KEY_BYTES = 64 * 1024;
const MAX_META_BYTES = 4 * 1024 * 1024;

/** 音频容器头 → 扩展名；m4a 的 ftyp 在第 4 字节之后。 */
const AUDIO_SIGNATURES = [
  { format: 'mp3', at: 0, bytes: [0x49, 0x44, 0x33] },
  { format: 'flac', at: 0, bytes: [0x66, 0x4c, 0x61, 0x43] },
  { format: 'ogg', at: 0, bytes: [0x4f, 0x67, 0x67, 0x53] },
  { format: 'wav', at: 0, bytes: [0x52, 0x49, 0x46, 0x46] },
  {
    format: 'wma',
    at: 0,
    bytes: [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62, 0xce, 0x6c],
  },
  { format: 'aac', at: 0, bytes: [0xff, 0xf1] },
  { format: 'dff', at: 0, bytes: [0x46, 0x52, 0x4d, 0x38] },
  { format: 'm4a', at: 4, bytes: [0x66, 0x74, 0x79, 0x70] },
];

const KNOWN_FORMATS = new Set(AUDIO_SIGNATURES.map((s) => s.format));

function fail(reason) {
  return { ok: false, reason };
}

/** 前 8 字节是否为 NCM 魔数。 */
function detect(buf) {
  return Buffer.isBuffer(buf) && buf.length >= MAGIC.length && buf.subarray(0, MAGIC.length).equals(MAGIC);
}

/** AES-128-ECB / PKCS7。密钥长度固定 16 字节，无需 IV。 */
function decryptAes(key, ciphertext) {
  const decipher = crypto.createDecipheriv('aes-128-ecb', key, null);
  decipher.setAutoPadding(true);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/**
 * 音频 key → 256 字节 keyBox。
 * 先按 RC4 KSA 打乱 0..255，再做一轮参考实现里的置换
 * `box[(si + sj) & 255]`（si/sj 取 `i+1` 处的值）。
 */
function deriveKeyBox(keyData) {
  const box = new Uint8Array(256);
  for (let i = 0; i < 256; i++) box[i] = i;

  let j = 0;
  const keyLen = keyData.length;
  for (let i = 0; i < 256; i++) {
    j = (box[i] + j + keyData[i % keyLen]) & 0xff;
    const swap = box[i];
    box[i] = box[j];
    box[j] = swap;
  }

  const out = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const n = (i + 1) & 0xff;
    const si = box[n];
    const sj = box[(n + si) & 0xff];
    out[i] = box[(si + sj) & 0xff];
  }
  return out;
}

/** 内容嗅探；识别不出时返回 null，由调用方决定回退。 */
function sniffFormat(buf) {
  if (!buf || buf.length < 2) return null;
  for (const sig of AUDIO_SIGNATURES) {
    if (buf.length < sig.at + sig.bytes.length) continue;
    let hit = true;
    for (let i = 0; i < sig.bytes.length; i++) {
      if (buf[sig.at + i] !== sig.bytes[i]) {
        hit = false;
        break;
      }
    }
    if (hit) return sig.format;
  }
  return null;
}

/**
 * 元信息区：XOR 0x63 → 去掉 22 字节 base64 前缀 → base64 解码
 * → AES 解密 → "label:json"。
 * 任何一步失败都返回空对象：坏标签不应阻止音频播放。
 */
function decodeMeta(chunk) {
  if (!Buffer.isBuffer(chunk) || chunk.length <= META_B64_PREFIX) return {};

  const body = Buffer.from(chunk.subarray(META_B64_PREFIX));
  for (let i = 0; i < body.length; i++) body[i] ^= 0x63;

  let plain;
  try {
    plain = decryptAes(META_KEY, Buffer.from(body.toString('ascii'), 'base64'));
  } catch (_) {
    return {};
  }

  const text = plain.toString('utf8');
  const labelAt = text.indexOf(':');
  if (labelAt < 0) return {};

  let meta;
  try {
    meta = JSON.parse(text.slice(labelAt + 1));
  } catch (_) {
    return {};
  }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return {};
  if (text.slice(0, labelAt) === 'dj' && meta.mainMusic && typeof meta.mainMusic === 'object') {
    return meta.mainMusic;
  }
  return meta;
}

/**
 * 解码 NCM。
 * @returns {{ok: true, audio: Buffer, format: string, meta: object}
 *   | {ok: false, reason: 'not-ncm'|'truncated'|'too-large'|'bad-key'}}
 */
function decodeNcm(buf) {
  if (!detect(buf)) return fail('not-ncm');

  let offset = 10;
  if (buf.length < offset + 4) return fail('truncated');
  const keyLen = buf.readUInt32LE(offset);
  offset += 4;
  if (keyLen > MAX_KEY_BYTES) return fail('too-large');
  if (keyLen < 16 || buf.length < offset + keyLen) return fail('truncated');

  let keyPlain;
  try {
    const keyCipher = Buffer.from(buf.subarray(offset, offset + keyLen));
    for (let i = 0; i < keyCipher.length; i++) keyCipher[i] ^= 0x64;
    keyPlain = decryptAes(CORE_KEY, keyCipher);
  } catch (_) {
    return fail('bad-key');
  }
  offset += keyLen;

  if (keyPlain.length <= KEY_PLAIN_PREFIX) return fail('bad-key');
  const keyData = keyPlain.subarray(KEY_PLAIN_PREFIX);
  if (!keyData.length) return fail('bad-key');
  const keyBox = deriveKeyBox(keyData);

  if (buf.length < offset + 4) return fail('truncated');
  const metaLen = buf.readUInt32LE(offset);
  offset += 4;
  if (metaLen > MAX_META_BYTES) return fail('too-large');
  if (buf.length < offset + metaLen) return fail('truncated');
  const meta = metaLen > 0 ? decodeMeta(buf.subarray(offset, offset + metaLen)) : {};
  offset += metaLen;

  // CRC(4) + 封面标志(1) + 封面长度(4) + 封面(n) + 保留(4)
  if (buf.length < offset + 9) return fail('truncated');
  const coverLen = buf.readUInt32LE(offset + 5);
  const audioStart = offset + 13 + coverLen;
  if (audioStart > buf.length) return fail('truncated');

  const audio = Buffer.allocUnsafe(buf.length - audioStart);
  for (let i = 0; i < audio.length; i++) audio[i] = buf[audioStart + i] ^ keyBox[i & 0xff];

  const format = sniffFormat(audio) || (KNOWN_FORMATS.has(meta.format) ? meta.format : 'mp3');
  return { ok: true, audio, format, meta };
}

module.exports = {
  MAGIC,
  CORE_KEY,
  META_KEY,
  KEY_PLAIN_PREFIX,
  META_B64_PREFIX,
  MAX_KEY_BYTES,
  MAX_META_BYTES,
  detect,
  deriveKeyBox,
  sniffFormat,
  decodeMeta,
  decodeNcm,
};
