'use strict';
/**
 * QQ 音乐 TM2/TM6（iOS M4A）容器解码。
 *
 * 来源（MIT）：unlock-music@1.10.3 src/decrypt/tm.ts
 *
 * TM2 没有可用于内容识别的魔数，只是在原 MP4 前 8 字节上覆盖了一层
 * 固定头。因此 `detectTm2()` 永远返回 false；仅当调用方明确给出
 * tm2/tm6 扩展名时才走 hint-only 回退，避免把普通文件误判为 TM2。
 */

const { sniffFormat } = require('./sniff');

const TM_HEADER = Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]);

/** TM2 无内容魔数，自动嗅探必须始终拒绝。 */
function detectTm2() {
  return false;
}

function fail(reason) {
  return { ok: false, reason };
}

/**
 * 恢复 MP4 的 `ftyp` 头。
 * @param {Buffer} buf TM2/TM6 文件
 * @returns {{ok: true, audio: Buffer, format: 'm4a', meta: object}
 *   | {ok: false, reason: 'not-tm2'|'too-small'|'bad-audio'}}
 */
function decodeTm2(buf) {
  if (!Buffer.isBuffer(buf)) return fail('not-tm2');
  if (buf.length < TM_HEADER.length) return fail('too-small');

  const audio = Buffer.from(buf);
  TM_HEADER.copy(audio, 0);
  const format = sniffFormat(audio);
  if (format !== 'm4a') return fail('bad-audio');
  return { ok: true, audio, format, meta: {} };
}

module.exports = { TM_HEADER, detectTm2, decodeTm2 };
