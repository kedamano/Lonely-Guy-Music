'use strict';
/**
 * 腾讯 TEA 兼容解密（QQ 音乐密钥格式）。
 *
 * 来源（MIT）：
 *   - unlock-music@1.10.3 src/utils/tea.ts
 *   - unlock-music@1.10.3 src/decrypt/qmc_key.ts
 *
 * 注意：这是 16 轮 TEA 的腾讯变体。链接状态是上一块的 TEA 解密
 * 输出（不是明文），最终输出再与上一块密文异或，不是标准 CBC。
 * 只用于兼容既有密钥格式，不要当作通用加密原语使用。
 */

const DELTA = 0x9e3779b9;
const ROUNDS = 32;
const SALT_LEN = 2;
const ZERO_LEN = 7;

function u32(value) {
  return value >>> 0;
}

/** 解密一个 8 字节分组；key 必须为 16 字节。 */
function decryptBlock(key, block) {
  const k0 = key.readUInt32BE(0);
  const k1 = key.readUInt32BE(4);
  const k2 = key.readUInt32BE(8);
  const k3 = key.readUInt32BE(12);

  let v0 = block.readUInt32BE(0);
  let v1 = block.readUInt32BE(4);
  let sum = u32(DELTA * (ROUNDS / 2));

  for (let i = 0; i < ROUNDS / 2; i++) {
    v1 = u32(v1 - ((((v0 << 4) + k2) ^ (v0 + sum)) ^ ((v0 >>> 5) + k3)));
    v0 = u32(v0 - ((((v1 << 4) + k0) ^ (v1 + sum)) ^ ((v1 >>> 5) + k1)));
    sum = u32(sum - DELTA);
  }

  const out = Buffer.allocUnsafe(8);
  out.writeUInt32BE(v0, 0);
  out.writeUInt32BE(v1, 4);
  return out;
}

/**
 * 解腾讯 TEA 密文。
 * 密文格式：PadLen(1) + Padding(0..7) + Salt(2) + Body + Zero(7)。
 */
function decryptTencentTea(inBuf, key) {
  if (!Buffer.isBuffer(inBuf) || inBuf.length % 8 !== 0) {
    throw new Error('tea: input must be a multiple of the block size');
  }
  if (inBuf.length < 16) throw new Error('tea: input too small');
  if (!Buffer.isBuffer(key) || key.length !== 16) throw new Error('tea: key must be 16 bytes');

  // 逐块移植 unlock-music src/utils/tea.ts + src/decrypt/qmc_key.ts 的
  // decryptTencentTea：PadLen(1) + Padding(0..7) + Salt(2) + Body + Zero(7)。
  const tmpBuf = Buffer.from(decryptBlock(key, inBuf.subarray(0, 8)));
  const padLen = tmpBuf[0] & 0x7;
  const outLen = inBuf.length - 1 - padLen - SALT_LEN - ZERO_LEN;
  if (outLen < 0) throw new Error('tea: bad padding');

  const outBuf = Buffer.allocUnsafe(outLen);
  let ivPrev = Buffer.alloc(8);
  let ivCur = inBuf.subarray(0, 8);
  let inBufPos = 8;
  let tmpIdx = 1 + padLen;

  const cryptBlock = () => {
    if (inBufPos + 8 > inBuf.length) throw new Error('tea: truncated');
    ivPrev = ivCur;
    ivCur = inBuf.subarray(inBufPos, inBufPos + 8);
    for (let i = 0; i < 8; i++) tmpBuf[i] ^= ivCur[i];
    decryptBlock(key, tmpBuf).copy(tmpBuf);
    inBufPos += 8;
    tmpIdx = 0;
  };

  // 跳过 Salt。
  for (let i = 1; i <= SALT_LEN; ) {
    if (tmpIdx < 8) {
      tmpIdx++;
      i++;
    } else {
      cryptBlock();
    }
  }

  let outPos = 0;
  while (outPos < outLen) {
    if (tmpIdx < 8) {
      outBuf[outPos] = tmpBuf[tmpIdx] ^ ivPrev[tmpIdx];
      outPos++;
      tmpIdx++;
    } else {
      cryptBlock();
    }
  }

  for (let i = 1; i <= ZERO_LEN; i++) {
    if (tmpBuf[tmpIdx] !== ivPrev[tmpIdx]) throw new Error('tea: zero check failed');
  }

  return outBuf;
}

module.exports = { DELTA, ROUNDS, SALT_LEN, ZERO_LEN, decryptBlock, decryptTencentTea };
