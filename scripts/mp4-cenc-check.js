'use strict';
/**
 * MP4-CENC 解密回归：手写最小 box + 固定 key/IV 自加密再解密。
 * 不依赖真实样本、不访问网络。
 */

const crypto = require('crypto');
const cenc = require('../server/decrypt/mp4-cenc');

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
function throwsBox(fn, name) {
  try {
    fn();
    ok(name, false, '未抛错');
  } catch (error) {
    ok(name, error instanceof cenc.BoxError, error.message);
  }
}

function u16(value) {
  const buf = Buffer.allocUnsafe(2);
  buf.writeUInt16BE(value & 0xffff, 0);
  return buf;
}
function u32(value) {
  const buf = Buffer.allocUnsafe(4);
  buf.writeUInt32BE(value >>> 0, 0);
  return buf;
}
function box(type, ...payload) {
  const body = Buffer.concat(payload);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]);
}
function fullBox(type, version, flags, ...payload) {
  const vf = Buffer.allocUnsafe(4);
  vf.writeUInt8(version, 0);
  vf.writeUIntBE(flags, 1, 3);
  return box(type, vf, ...payload);
}
function largeBox(type, ...payload) {
  const body = Buffer.concat(payload);
  const head = Buffer.alloc(16);
  head.writeUInt32BE(1, 0);
  head.write(type, 4, 'latin1');
  head.writeBigUInt64BE(BigInt(body.length + 16), 8);
  return Buffer.concat([head, body]);
}

const KEY = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
const KID = Buffer.from('11111111111111111111111111111111', 'hex');

function tencBox({ isProtected = 1, ivSize = 8, version = 0, constantIv = null } = {}) {
  const parts = [Buffer.from([0, isProtected, ivSize]), KID];
  if (version === 1) parts.push(Buffer.from([constantIv.length]), constantIv);
  return fullBox('tenc', version, 0, ...parts);
}

function sinfBox({ scheme = 'cenc', entryType = 'mp4a', tenc = tencBox() } = {}) {
  return box(
    'sinf',
    box('frma', Buffer.from(entryType, 'latin1')),
    fullBox('schm', 0, 0, Buffer.from(scheme, 'latin1'), u32(0x00010000)),
    box('schi', tenc),
  );
}

function stsdBox(options) {
  const visual = Buffer.alloc(78);
  visual.writeUInt16BE(1, 6);
  const entryType = options.entryType || 'mp4a';
  const entry = entryType === 'encv'
    ? box('encv', visual, sinfBox(options))
    : box('enca', Buffer.alloc(28), sinfBox(options));
  return fullBox('stsd', 0, 0, u32(1), entry);
}

function stszBox(sizes, fixed = false) {
  if (fixed) return fullBox('stsz', 0, 0, u32(sizes[0]), u32(sizes.length));
  return fullBox('stsz', 0, 0, u32(0), u32(sizes.length), ...sizes.map(u32));
}

function sencBox({ ivs, subsamples = null }) {
  const parts = [u32(ivs.length)];
  for (let i = 0; i < ivs.length; i++) {
    parts.push(ivs[i]);
    if (subsamples) {
      parts.push(u16(subsamples[i].length));
      for (const sub of subsamples[i]) parts.push(u16(sub.clear), u32(sub.protected));
    }
  }
  return fullBox('senc', 0, subsamples ? 0x2 : 0, ...parts);
}

function counter(iv) {
  const block = Buffer.alloc(16);
  iv.copy(block, 0, 0, Math.min(iv.length, 16));
  return block;
}

function encryptSample(iv, plain, subsamples = null) {
  const cipher = crypto.createCipheriv('aes-128-ctr', KEY, counter(iv));
  if (!subsamples) return Buffer.concat([cipher.update(plain), cipher.final()]);
  const parts = [];
  let offset = 0;
  for (const sub of subsamples) {
    if (sub.clear) {
      parts.push(plain.subarray(offset, offset + sub.clear));
      offset += sub.clear;
    }
    if (sub.protected) {
      parts.push(cipher.update(plain.subarray(offset, offset + sub.protected)));
      offset += sub.protected;
    }
  }
  if (offset < plain.length) parts.push(plain.subarray(offset));
  return Buffer.concat(parts);
}

function buildMp4(options) {
  const {
    samples,
    ivs,
    subsamples = null,
    fixedStsz = false,
    entryType = 'mp4a',
    scheme = 'cenc',
    tenc = tencBox(),
    mdatChunks = null,
    withSenc = true,
    plainMedia = false,
  } = options;

  const encrypted = plainMedia
    ? samples
    : samples.map((sample, index) => encryptSample(ivs[index], sample, subsamples ? subsamples[index] : null));
  const media = Buffer.concat(encrypted);

  let mdatParts;
  if (mdatChunks) {
    mdatParts = [];
    let offset = 0;
    for (const length of mdatChunks) {
      mdatParts.push(box('mdat', media.subarray(offset, offset + length)));
      offset += length;
    }
  } else {
    mdatParts = [box('mdat', media)];
  }

  const stblParts = [
    stsdBox({ entryType, scheme, tenc }),
    stszBox(samples.map((sample) => sample.length), fixedStsz),
  ];
  if (withSenc) stblParts.push(sencBox({ ivs, subsamples }));

  return Buffer.concat([
    box('ftyp', Buffer.from('M4A isom', 'latin1'), u32(0)),
    box('moov', box('trak', box('mdia', box('minf', box('stbl', ...stblParts))))),
    ...mdatParts,
  ]);
}

const SAMPLE_A = Buffer.from('A'.repeat(64) + 'B'.repeat(64), 'ascii');
const SAMPLE_B = Buffer.from('C'.repeat(48) + 'D'.repeat(80), 'ascii');
const IV_A = Buffer.from('0102030405060708', 'hex');
const IV_B = Buffer.from('1112131415161718', 'hex');

console.log('\nparseBoxes');
const basic = Buffer.concat([box('ftyp', Buffer.from('isom', 'latin1')), box('mdat', Buffer.from('xy'))]);
const basicBoxes = cenc.parseBoxes(basic);
eq('同级 box 数量', basicBoxes.length, 2);
eq('box 类型', basicBoxes[1].type, 'mdat');
eq('box 大小', basicBoxes[1].size, 10);

const large = largeBox('mdat', Buffer.from('hello'));
eq('64 位 largesize', cenc.parseBoxes(large)[0].size, large.length);
eq('size=0 延伸到末尾', cenc.parseBoxes(Buffer.concat([u32(0), Buffer.from('mdat', 'latin1'), Buffer.from('1234')]))[0].size, 12);
throwsBox(() => cenc.parseBoxes(Buffer.from([0, 0, 0, 4, 0x6d, 0x64, 0x61, 0x74])), 'size < 8 抛 BoxError');
throwsBox(() => cenc.parseBoxes(Buffer.from([0, 0, 0, 20, 0x6d, 0x64, 0x61, 0x74])), '越过父级抛 BoxError');
throwsBox(() => cenc.parseBoxes(Buffer.alloc(8), 0, 9), 'end 越界抛 BoxError');

console.log('\nfindBox');
const nested = box('moov', box('trak', box('mdia', box('minf', box('stbl', box('stsz', u32(0), u32(0)))))));
eq('嵌套查找命中', cenc.findBox(nested, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsz']).type, 'stsz');
eq('缺失返回 null', cenc.findBox(nested, ['moov', 'trak', 'mdia', 'stbl']), null);

console.log('\nreadSenc');
const sencPlain = sencBox({ ivs: [IV_A, IV_B] });
const sencBoxParsed = cenc.parseBoxes(sencPlain)[0];
const sencRead = cenc.readSenc(sencPlain, sencBoxParsed, 8);
eq('样本数', sencRead.count, 2);
eq('第一段 IV', sencRead.ivs[0].toString('hex'), IV_A.toString('hex'));
eq('无 subsample 标志', sencRead.hasSubsamples, false);

const subSpec = [
  [{ clear: 16, protected: 64 }, { clear: 32, protected: 16 }],
  [{ clear: 0, protected: 128 }],
];
const sencSubPlain = sencBox({ ivs: [IV_A, IV_B], subsamples: subSpec });
const sencSubRead = cenc.readSenc(sencSubPlain, cenc.parseBoxes(sencSubPlain)[0], 8);
eq('subsample 标志', sencSubRead.hasSubsamples, true);
eq('第一样本 subsample 数', sencSubRead.subsamples[0].length, 2);
eq('第二段 protected', sencSubRead.subsamples[0][1].protected, 16);
throwsBox(
  () => cenc.readSenc(sencPlain, cenc.parseBoxes(sencPlain)[0], 16),
  'IV 越界抛 BoxError',
);

console.log('\n单 mdat');
const single = buildMp4({ samples: [SAMPLE_A, SAMPLE_B], ivs: [IV_A, IV_B] });
const singleOut = cenc.decryptCenc(single, KEY, 'm4a');
ok('解密成功', singleOut.ok === true, singleOut.reason || '');
ok('音频逐字节一致', singleOut.ok && singleOut.audio.equals(Buffer.concat([SAMPLE_A, SAMPLE_B])));
eq('mp4a → m4a', singleOut.format, 'm4a');

const snapshot = Buffer.from(single);
cenc.decryptCenc(single, KEY);
ok('输入 Buffer 未被修改', single.equals(snapshot));
singleOut.audio.fill(0);
ok('输出与原 Buffer 相互独立', single.equals(snapshot));

console.log('\n多 mdat / stsz 两种模式');
const dual = buildMp4({
  samples: [SAMPLE_A, SAMPLE_B],
  ivs: [IV_A, IV_B],
  mdatChunks: [40, 24, 40, 152],
});
ok('多 mdat 拼接后一致', cenc.decryptCenc(dual, KEY).audio.equals(Buffer.concat([SAMPLE_A, SAMPLE_B])));
ok(
  '固定 stsz 一致',
  cenc.decryptCenc(buildMp4({ samples: [Buffer.alloc(64, 7), Buffer.alloc(64, 9)], ivs: [IV_A, IV_B], fixedStsz: true }), KEY)
    .audio.equals(Buffer.concat([Buffer.alloc(64, 7), Buffer.alloc(64, 9)])),
);
ok(
  '变长 stsz 一致',
  cenc.decryptCenc(buildMp4({ samples: [SAMPLE_A, SAMPLE_B], ivs: [IV_A, IV_B] }), KEY).audio.equals(
    Buffer.concat([SAMPLE_A, SAMPLE_B]),
  ),
);

console.log('\nsubsample / IV 形态');
const subPlainA = Buffer.concat([
  Buffer.from('clear-A1', 'ascii'),
  Buffer.from('P'.repeat(96), 'ascii'),
  Buffer.from('clear-A2', 'ascii'),
  Buffer.from('tail-A', 'ascii'),
]);
const subPlainB = Buffer.from('protected-B'.repeat(9), 'ascii');
const subIVs = [IV_A, IV_B];
const subSamples = [
  [
    { clear: 8, protected: 96 },
    { clear: 8, protected: 6 },
  ],
  [{ clear: 0, protected: subPlainB.length }],
];
const subMp4 = buildMp4({ samples: [subPlainA, subPlainB], ivs: subIVs, subsamples: subSamples });
ok('subsample 解密一致', cenc.decryptCenc(subMp4, KEY).audio.equals(Buffer.concat([subPlainA, subPlainB])));

const iv16 = [Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex'), Buffer.from('101112131415161718191a1b1c1d1e1f', 'hex')];
ok(
  '16 字节 IV 一致',
  cenc.decryptCenc(buildMp4({ samples: [SAMPLE_A, SAMPLE_B], ivs: iv16, tenc: tencBox({ ivSize: 16 }) }), KEY).audio.equals(
    Buffer.concat([SAMPLE_A, SAMPLE_B]),
  ),
);

const constantIv = Buffer.from('aaaabbbbccccdddd', 'hex');
const constantMp4 = buildMp4({
  samples: [SAMPLE_A],
  ivs: [constantIv, constantIv],
  tenc: tencBox({ version: 1, ivSize: 0, constantIv }),
  withSenc: false,
});
const constantOut = cenc.decryptCenc(constantMp4, KEY);
ok('constant IV 解密一致', constantOut.ok && constantOut.audio.equals(SAMPLE_A), constantOut.reason || '');

console.log('\n边界');
const clearMp4 = buildMp4({
  samples: [SAMPLE_A, SAMPLE_B],
  ivs: [IV_A, IV_B],
  tenc: tencBox({ isProtected: 0 }),
  plainMedia: true,
});
const clearOut = cenc.decryptCenc(clearMp4, KEY);
ok('default_isProtected=0 直接透传', clearOut.ok && clearOut.passthrough === true);
ok('透传内容等于 mdat 媒体', clearOut.ok && clearOut.audio.equals(Buffer.concat([SAMPLE_A, SAMPLE_B])));

eq('cbcs 明确拒绝', cenc.decryptCenc(buildMp4({ samples: [SAMPLE_A], ivs: [IV_A], scheme: 'cbcs' }), KEY).reason, 'unsupported-cbcs');
eq('未知 scheme 拒绝', cenc.decryptCenc(buildMp4({ samples: [SAMPLE_A], ivs: [IV_A], scheme: 'piff' }), KEY).reason, 'unsupported-piff');
eq('缺 senc 拒绝', cenc.decryptCenc(buildMp4({ samples: [SAMPLE_A], ivs: [IV_A], withSenc: false }), KEY).reason, 'unsupported-senc');
eq('非法 key 长度', cenc.decryptCenc(single, Buffer.alloc(8)).reason, 'bad-key');
eq('十六进制 key 可用', cenc.decryptCenc(single, KEY.toString('hex')).ok, true);
eq('非 MP4 拒绝', cenc.decryptCenc(Buffer.from('not an mp4'), KEY).reason, 'not-mp4');
eq('moof 分片拒绝', cenc.decryptCenc(Buffer.concat([single, box('moof')]), KEY).reason, 'unsupported-fragmented');
eq(
  '样本总长超过 mdat',
  cenc.decryptCenc(buildMp4({ samples: [SAMPLE_A], ivs: [IV_A], mdatChunks: [32] }), KEY).reason,
  'truncated-sample',
);
eq(
  'encv 输出 mp4',
  cenc.decryptCenc(buildMp4({ samples: [SAMPLE_A], ivs: [IV_A], entryType: 'encv' }), KEY).format,
  'mp4',
);
eq('截断 box 返回 unsupported-box', cenc.decryptCenc(single.subarray(0, single.length - 1), KEY).ok, false);

console.log(`\n${fail ? '✗' : '✓'} mp4-cenc：${pass} 通过 / ${fail} 失败\n`);
process.exitCode = fail ? 1 : 0;
