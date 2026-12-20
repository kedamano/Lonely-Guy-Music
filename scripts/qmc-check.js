'use strict';
/**
 * QMC / KWM / TM2 解码回归。
 *
 * QMC 样本来自 unlock-music@1.10.3 testdata（MIT），只截取前 64 字节
 * 加密音频，容器尾部保持完整；用真实容器头与目标明文逐字节比对。
 * KWM/TM2 用确定性构造器自加密再解密，不访问网络、不落盘。
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const qmc = require('../server/decrypt/qmc');
const kwm = require('../server/decrypt/kwm');
const tm2 = require('../server/decrypt/tm2');
const decrypt = require('../server/decrypt');

const FIXTURES = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'fixtures', 'qmc-fixtures.json'), 'utf8'),
);

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`);
  }
}
function eq(name, actual, expected) {
  ok(name, actual === expected, `actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
}

function qmcInput(fixture) {
  return Buffer.concat([
    Buffer.from(fixture.raw64, 'base64'),
    Buffer.from(fixture.suffix, 'base64'),
  ]);
}

console.log('\nQMC 静态盒');
eq('盒长度 256', qmc.STATIC_CIPHER_BOX.length, 256);
eq('SHA-256 固定', crypto.createHash('sha256').update(qmc.STATIC_CIPHER_BOX).digest('hex'), qmc.STATIC_BOX_SHA256);
eq('去重值数量 168（非双射）', new Set(qmc.STATIC_CIPHER_BOX).size, 168);
const staticCipher = new qmc.QmcStaticCipher();
const staticPlain = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
ok('静态异或往返', staticCipher.decrypt(staticCipher.decrypt(staticPlain)).equals(staticPlain));

console.log('\nQMC 真实样本');
for (const [name, fixture] of Object.entries(FIXTURES.fixtures)) {
  const input = qmcInput(fixture);
  const before = Buffer.from(input);
  const decoded = qmc.decodeQmc(input);
  const target = Buffer.from(fixture.target64, 'base64');
  ok(`${name} 解码成功`, decoded.ok, decoded.reason);
  if (!decoded.ok) continue;
  eq(`${name} 容器格式`, decoded.format, fixture.container);
  ok(`${name} 前 64 字节逐字节一致`, decoded.audio.subarray(0, target.length).equals(target));
  eq(`${name} 入口自动嗅探`, decrypt.detectFormat(input), 'qmc');
  ok(`${name} 输入未被修改`, input.equals(before));
}

console.log('\nQMC 分派与错误');
const qtag = FIXTURES.fixtures.mflac0_rc4;
eq('QTag 样本格式', decrypt.decodeAudioBuffer(qmcInput(qtag), 'mflac0').format, 'flac');
eq('QTag 错误密钥', qmc.decodeQmc(Buffer.concat([Buffer.alloc(64), Buffer.from('bad-key!', 'ascii'), Buffer.from([0, 0, 0, 8]), Buffer.from('QTag')])).reason, 'bad-key');
eq('STag 缺密钥', qmc.decodeQmc(Buffer.concat([Buffer.alloc(64), Buffer.from('STag')])).reason, 'missing-key');
eq('短输入', qmc.decodeQmc(Buffer.alloc(4)).reason, 'not-qmc');
eq('非 Buffer', qmc.decodeQmc(null).reason, 'not-qmc');
eq('空输入不抛错', qmc.decodeQmc(Buffer.alloc(0)).reason, 'not-qmc');
eq('随机输入不误判', decrypt.detectFormat(crypto.randomBytes(4096)), '');
eq('QMC 扩展名错误输入', decrypt.decodeAudioBuffer(Buffer.from('xxxx'), 'qmc').reason, 'unsupported-qmc');

console.log('\nKWM');
function encodeKwm(plain, keyText, magic = kwm.MAGIC_HEADER) {
  const key = Buffer.alloc(8);
  key.writeBigUInt64LE(BigInt(keyText), 0);
  const mask = kwm.createMaskFromKey(key);
  const out = Buffer.alloc(kwm.AUDIO_OFFSET + plain.length);
  magic.copy(out, 0);
  key.copy(out, 0x18);
  for (let i = 0; i < plain.length; i++) out[kwm.AUDIO_OFFSET + i] = plain[i] ^ mask[i % kwm.MASK_SIZE];
  return out;
}
const kwmPlain = Buffer.concat([Buffer.from('ID3', 'ascii'), Buffer.from('kwm-audio')]);
const kwmInput = encodeKwm(kwmPlain, '12345678901234567890');
const kwmBefore = Buffer.from(kwmInput);
const kwmDecoded = kwm.decodeKwm(kwmInput);
ok('KWM 解码成功', kwmDecoded.ok, kwmDecoded.reason);
ok('KWM 音频一致', kwmDecoded.ok && kwmDecoded.audio.equals(kwmPlain));
eq('KWM 格式', kwmDecoded.ok && kwmDecoded.format, 'mp3');
ok('KWM 输入未被修改', kwmInput.equals(kwmBefore));
eq('KWM 第二种魔数', kwm.decodeKwm(encodeKwm(kwmPlain, '1', kwm.MAGIC_HEADER_2)).ok, true);
eq('KWM 魔数错误', kwm.decodeKwm(Buffer.alloc(kwm.AUDIO_OFFSET)).reason, 'not-kwm');
eq('KWM 过短', kwm.decodeKwm(kwm.MAGIC_HEADER).reason, 'too-small');
eq('KWM 空输入', kwm.decodeKwm(Buffer.alloc(0)).reason, 'not-kwm');
eq('KWM 自动嗅探', decrypt.detectFormat(kwmInput), 'kwm');

console.log('\nTM2');
const tm2Input = Buffer.concat([Buffer.from([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff, 0, 1]), Buffer.from('M4A isom', 'ascii')]);
const tm2Before = Buffer.from(tm2Input);
eq('TM2 无内容魔数', tm2.detectTm2(tm2Input), false);
const tm2Decoded = tm2.decodeTm2(tm2Input);
ok('TM2 解码成功', tm2Decoded.ok, tm2Decoded.reason);
eq('TM2 格式', tm2Decoded.ok && tm2Decoded.format, 'm4a');
ok('TM2 前 8 字节修复', tm2Decoded.ok && tm2Decoded.audio.subarray(0, 8).equals(tm2.TM_HEADER));
ok('TM2 输入未被修改', tm2Input.equals(tm2Before));
eq('TM2 过短', tm2.decodeTm2(Buffer.alloc(4)).reason, 'too-small');
eq('TM2 非 Buffer', tm2.decodeTm2(null).reason, 'not-tm2');
eq('TM2 自动嗅探不误判', decrypt.detectFormat(tm2Input), '');
eq('TM2 扩展名回退', decrypt.decodeAudioBuffer(tm2Input, '.TM6').format, 'm4a');

console.log(`\n${fail ? '✗' : '✓'} qmc/kwm/tm2：${pass} 通过 / ${fail} 失败\n`);
process.exitCode = fail ? 1 : 0;
