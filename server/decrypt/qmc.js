'use strict';
/**
 * QQ 音乐 QMC 容器解码（纯函数：不落盘、不写日志、不改输入）。
 *
 * 来源（MIT）：unlock-music@1.10.3
 *   - src/decrypt/qmc.ts        容器尾部密钥定位、QmcDecoder
 *   - src/decrypt/qmc_cipher.ts QmcStaticCipher / QmcMapCipher / QmcRC4Cipher
 *   - src/decrypt/qmc_key.ts    QmcDeriveKey、simpleMakeKey、EncV2 两级 TEA
 *
 * 容器布局：
 *   [audioSize] 加密音频
 *   [keySize]   密钥区（base64 文本，可能带 "QQMusic EncV2,Key:" 前缀）
 *   [8]         "QTag" + u32BE(keySize)；旧格式为 u32LE(keySize)
 *
 * 无尾部密钥时退回 256 字节静态掩码（qmc0 等老文件）。静态掩码不是
 * 双射（去重后 168 个值），因此不能用「256 项双射表」验收。
 */

const { decryptTencentTea } = require('./tea');
const { sniffFormat } = require('./sniff');

/**
 * 静态掩码盒。
 * 来源：unlock-music@1.10.3 src/decrypt/qmc_cipher.ts
 *       QmcStaticCipher.staticCipherBox（256 字节，逐字节一致）。
 */
const STATIC_CIPHER_BOX = Buffer.from(
  '77483273def2c0c895ec30b251c3e1a09ee69dcffa7f14d1ceb8dcc34a6793d6' +
    '28c29170ca8da2a4f00861907e6fa2e0ebae3eb667c792f491b5f66c5e8440f7' +
    'f31b027fd5ab418928f425cc5211ad4368a6418b84b5ff2c924a26d8476a7c95' +
    '61cce6cbbb3f47588975c375a1d9afcc087317dcaa9aa21641d8a206c68bfc66' +
    '349fcf1823a00a74e72b277092e9af37e68ca7bc62659cc208c988b3f343ac74' +
    '2c0fd4afa1c30164954e489ff43578957a39d66aa06d40e84fa8ef111df31b3f' +
    '3f07dd6f5b193019fbef0e37f00ecd1649fe5347131abda4f14019600eed6809' +
    '065f4dcf3d1afe2077e4d9daf9a42b761c71db00bcfd0c6ca547f7f600794a11',
  'hex',
);

const STATIC_BOX_SHA256 = '771a9b8588ec7cb87d033184d71b0025addea173f51bfb957d004a443f513ebf';
const STATIC_MOD = 0x7fff;
const STATIC_SALT = 71214;
const FIRST_SEGMENT_SIZE = 0x80;
const SEGMENT_SIZE = 5120;
const BYTE_COMMA = 0x2c;
const ENCV2_PREFIX = 'QQMusic EncV2,Key:';

// 尾部 keySize 是 u32，恶意文件可以声明 4GB。真实密钥 < 1KB，给足上限后拒绝。
const MAX_KEY_BYTES = 64 * 1024;

/** 来源：unlock-music@1.10.3 src/decrypt/qmc_key.ts 的 mixKey1 / mixKey2。 */
const MIX_KEY1 = Buffer.from('3338365a4a592140232a24255e262928', 'hex');
const MIX_KEY2 = Buffer.from('2a2a232128232425265e6131635a2c54', 'hex');

class QmcStaticCipher {
  static getMask(offset) {
    let pos = offset;
    if (pos > STATIC_MOD) pos %= STATIC_MOD;
    return STATIC_CIPHER_BOX[(pos * pos + 27) & 0xff];
  }

  /** 返回新 Buffer，输入保持不变。 */
  decrypt(buf) {
    const out = Buffer.from(buf);
    for (let i = 0; i < out.length; i++) out[i] ^= QmcStaticCipher.getMask(i);
    return out;
  }
}

class QmcMapCipher {
  constructor(key) {
    if (!Buffer.isBuffer(key) || key.length === 0) throw new Error('qmc: invalid map key');
    this.key = key;
    this.n = key.length;
  }

  static rotate(value, bits) {
    const shift = (bits + 4) % 8;
    return ((value << shift) | (value >> shift)) & 0xff;
  }

  getMask(offset) {
    let pos = offset;
    if (pos > STATIC_MOD) pos %= STATIC_MOD;
    const idx = (pos * pos + STATIC_SALT) % this.n;
    return QmcMapCipher.rotate(this.key[idx], idx & 0x7);
  }

  decrypt(buf, offset = 0) {
    const out = Buffer.from(buf);
    for (let i = 0; i < out.length; i++) out[i] ^= this.getMask(offset + i);
    return out;
  }
}

class QmcRC4Cipher {
  constructor(key) {
    if (!Buffer.isBuffer(key) || key.length === 0) throw new Error('qmc: invalid rc4 key');
    this.key = key;
    this.N = key.length;

    this.S = new Uint8Array(this.N);
    for (let i = 0; i < this.N; i++) this.S[i] = i & 0xff;

    let j = 0;
    for (let i = 0; i < this.N; i++) {
      j = (this.S[i] + j + this.key[i % this.N]) % this.N;
      const swap = this.S[i];
      this.S[i] = this.S[j];
      this.S[j] = swap;
    }

    // 参考实现：累积乘积，遇到 0 或非递增即停止。
    this.hash = 1;
    for (let i = 0; i < this.N; i++) {
      const value = this.key[i];
      if (!value) continue;
      const next = (this.hash * value) >>> 0;
      if (next === 0 || next <= this.hash) break;
      this.hash = next;
    }
  }

  getSegmentKey(id) {
    const seed = this.key[id % this.N];
    const idx = Math.floor((this.hash / ((id + 1) * seed)) * 100.0);
    return idx % this.N;
  }

  encFirstSegment(buf, offset) {
    for (let i = 0; i < buf.length; i++) buf[i] ^= this.key[this.getSegmentKey(offset + i)];
  }

  encASegment(buf, offset) {
    const S = this.S.slice(0);
    const skipLen = (offset % SEGMENT_SIZE) + this.getSegmentKey(Math.floor(offset / SEGMENT_SIZE));

    let j = 0;
    let k = 0;
    for (let i = -skipLen; i < buf.length; i++) {
      j = (j + 1) % this.N;
      k = (S[j] + k) % this.N;
      const swap = S[k];
      S[k] = S[j];
      S[j] = swap;

      if (i >= 0) buf[i] ^= S[(S[j] + S[k]) % this.N];
    }
  }

  decrypt(input, offset = 0) {
    const buf = Buffer.from(input);
    let toProcess = buf.length;
    let processed = 0;
    let pos = offset;
    const post = (len) => {
      toProcess -= len;
      processed += len;
      pos += len;
      return toProcess === 0;
    };

    if (pos < FIRST_SEGMENT_SIZE) {
      const len = Math.min(buf.length, FIRST_SEGMENT_SIZE - pos);
      this.encFirstSegment(buf.subarray(0, len), pos);
      if (post(len)) return buf;
    }

    if (pos % SEGMENT_SIZE !== 0) {
      const len = Math.min(SEGMENT_SIZE - (pos % SEGMENT_SIZE), toProcess);
      this.encASegment(buf.subarray(processed, processed + len), pos);
      if (post(len)) return buf;
    }

    while (toProcess > SEGMENT_SIZE) {
      this.encASegment(buf.subarray(processed, processed + SEGMENT_SIZE), pos);
      post(SEGMENT_SIZE);
    }

    if (toProcess > 0) this.encASegment(buf.subarray(processed), pos);
    return buf;
  }
}

/** 来源：unlock-music@1.10.3 src/decrypt/qmc_key.ts simpleMakeKey。 */
function simpleMakeKey(salt, length) {
  const out = [];
  for (let i = 0; i < length; i++) {
    const value = Math.tan(salt + i * 0.1);
    out.push(0xff & (Math.abs(value) * 100.0));
  }
  return out;
}

function decryptV2Key(key) {
  if (key.length < 18 || key.subarray(0, 18).toString('utf8') !== ENCV2_PREFIX) return key;

  let out = decryptTencentTea(key.subarray(18), MIX_KEY1);
  out = decryptTencentTea(out, MIX_KEY2);
  const decoded = Buffer.from(out.toString('utf8'), 'base64');
  if (decoded.length < 16) throw new Error('qmc: EncV2 key decode failed');
  return decoded;
}

/**
 * 密钥区文本 → 实际流密钥。
 * 前 8 字节参与 TEA key，剩余部分用 TEA 解出。
 */
function deriveKey(raw) {
  const rawDec = decryptV2Key(Buffer.from(raw.toString('ascii'), 'base64'));
  if (rawDec.length < 16) throw new Error('qmc: key length is too short');

  const simpleKey = simpleMakeKey(106, 8);
  const teaKey = Buffer.alloc(16);
  for (let i = 0; i < 8; i++) {
    teaKey[i << 1] = simpleKey[i];
    teaKey[(i << 1) + 1] = rawDec[i];
  }

  const sub = decryptTencentTea(rawDec.subarray(8), teaKey);
  const out = Buffer.allocUnsafe(8 + sub.length);
  rawDec.copy(out, 0, 0, 8);
  sub.copy(out, 8);
  return out;
}

function makeCipher(key) {
  return key.length > 300 ? new QmcRC4Cipher(key) : new QmcMapCipher(key);
}

function parseSongId(raw) {
  const end = raw.indexOf(BYTE_COMMA);
  const text = (end < 0 ? raw : raw.subarray(0, end)).toString('latin1');
  if (!/^\d{1,16}$/.test(text)) return undefined;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : undefined;
}

/**
 * 解析容器尾部，返回音频长度与密码。不在这里解密音频。
 * @returns {{ok: true, audioSize: number, cipher: object, songId?: number}
 *   | {ok: false, reason: string}}
 */
function planDecode(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) return { ok: false, reason: 'not-qmc' };

  const size = buf.length;
  const tail = buf.subarray(size - 4).toString('latin1');

  if (tail === 'STag') return { ok: false, reason: 'missing-key' };

  if (tail === 'QTag') {
    const keySize = buf.readUInt32BE(size - 8);
    if (keySize > MAX_KEY_BYTES) return { ok: false, reason: 'too-large' };
    if (keySize < 4 || keySize + 8 >= size) return { ok: false, reason: 'truncated' };

    const audioSize = size - keySize - 8;
    const rawKey = buf.subarray(audioSize, size - 8);
    const keyEnd = rawKey.indexOf(BYTE_COMMA);
    if (keyEnd < 0) return { ok: false, reason: 'bad-key' };

    let key;
    try {
      key = deriveKey(rawKey.subarray(0, keyEnd));
    } catch (_) {
      return { ok: false, reason: 'bad-key' };
    }
    return {
      ok: true,
      audioSize,
      cipher: makeCipher(key),
      songId: parseSongId(rawKey.subarray(keyEnd + 1)),
    };
  }

  const keySize = buf.readUInt32LE(size - 4);
  if (keySize < 0x400) {
    if (keySize > MAX_KEY_BYTES) return { ok: false, reason: 'too-large' };
    if (keySize < 1 || keySize + 4 >= size) return { ok: false, reason: 'truncated' };

    const audioSize = size - keySize - 4;
    let key;
    try {
      key = deriveKey(buf.subarray(audioSize, size - 4));
    } catch (_) {
      return { ok: false, reason: 'bad-key' };
    }
    return { ok: true, audioSize, cipher: makeCipher(key) };
  }

  return { ok: true, audioSize: size, cipher: new QmcStaticCipher() };
}

/**
 * 内容检测。
 *
 * 静态 QMC 没有魔数，任何尾 4 字节 >= 0x400 的文件都可能是静态加密；
 * 因此这里解密前 32 字节并嗅探容器头，避免把普通音频误判成 QMC。
 * QTag / STag 是明确标记，即使密钥损坏也返回 true，由 decode 给出原因。
 */
function detectQmc(buf) {
  const plan = planDecode(buf);
  if (!plan.ok) return plan.reason === 'missing-key' || plan.reason === 'bad-key';

  const probeLen = Math.min(32, plan.audioSize);
  if (probeLen < 4) return false;
  return sniffFormat(plan.cipher.decrypt(buf.subarray(0, probeLen))) !== null;
}

/**
 * @returns {{ok: true, audio: Buffer, format: string, meta: object}
 *   | {ok: false, reason: string}}
 */
function decodeQmc(buf) {
  const plan = planDecode(buf);
  if (!plan.ok) return { ok: false, reason: plan.reason };

  const audio = plan.cipher.decrypt(buf.subarray(0, plan.audioSize));
  const format = sniffFormat(audio);
  if (!format) return { ok: false, reason: 'bad-audio' };

  const meta = {};
  if (plan.songId !== undefined) meta.songId = plan.songId;
  return { ok: true, audio, format, meta };
}

module.exports = {
  STATIC_CIPHER_BOX,
  STATIC_BOX_SHA256,
  MAX_KEY_BYTES,
  MIX_KEY1,
  MIX_KEY2,
  QmcStaticCipher,
  QmcMapCipher,
  QmcRC4Cipher,
  simpleMakeKey,
  deriveKey,
  planDecode,
  detectQmc,
  decodeQmc,
};
