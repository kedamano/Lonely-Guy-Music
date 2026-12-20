'use strict';
/**
 * NCM 解码回归。
 *
 * 不依赖真实 NCM 样本、不访问网络：测试内用同一套常量正向构造
 * 可控 fixture（`encodeNcm`），再验证 decode 的往返与边界。
 * SHA-256 是「fixture 派生向量」，只用于钉死常量与切分位置，
 * 不代表任何上游官方测试向量。
 */

const crypto = require('crypto');
const ncm = require('../server/decrypt/ncm');
const decrypt = require('../server/decrypt/index');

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

const CORE_KEY = Buffer.from('687a4852416d736f356b496e62617857', 'hex');
const META_KEY = Buffer.from('2331346C6A6B5F215C5D2630553C2728', 'hex');
const B64_PREFIX = "163 key(Don't modify):";
const KEY_PREFIX = Buffer.from('neteasecloudmusic', 'ascii');

function aesEncrypt(key, plain) {
  const cipher = crypto.createCipheriv('aes-128-ecb', key, null);
  cipher.setAutoPadding(true);
  return Buffer.concat([cipher.update(plain), cipher.final()]);
}

function u32(value) {
  const buf = Buffer.allocUnsafe(4);
  buf.writeUInt32LE(value >>> 0, 0);
  return buf;
}

/**
 * 测试用编码器。布局与 `server/decrypt/ncm.js` 的注释一一对应。
 * metaChunk 传入时原样写入（用于构造坏元信息）。
 */
function encodeNcm(options = {}) {
  const {
    meta = {},
    metaRaw = null,
    metaChunk = null,
    audio = Buffer.alloc(0),
    cover = null,
    key = Buffer.from('0123456789abcdef', 'ascii'),
    magic = 'CTENFDAM',
  } = options;

  const keyCipher = Buffer.from(aesEncrypt(CORE_KEY, Buffer.concat([KEY_PREFIX, key])));
  for (let i = 0; i < keyCipher.length; i++) keyCipher[i] ^= 0x64;

  let metaBody = metaChunk;
  if (!metaBody) {
    const text = metaRaw == null ? `music:${JSON.stringify(meta)}` : metaRaw;
    metaBody = Buffer.from(
      `${B64_PREFIX}${Buffer.from(aesEncrypt(META_KEY, Buffer.from(text, 'utf8'))).toString('base64')}`,
      'ascii',
    );
    for (let i = 0; i < metaBody.length; i++) metaBody[i] ^= 0x63;
  }

  const keyBox = ncm.deriveKeyBox(key);
  const encAudio = Buffer.allocUnsafe(audio.length);
  for (let i = 0; i < audio.length; i++) encAudio[i] = audio[i] ^ keyBox[i & 0xff];

  const image = cover ? Buffer.from(cover) : Buffer.alloc(0);
  const head = Buffer.alloc(10);
  head.write(magic, 0, 'ascii');

  return Buffer.concat([
    head,
    u32(keyCipher.length),
    keyCipher,
    u32(metaBody.length),
    metaBody,
    u32(0x12345678),
    Buffer.from([cover ? 1 : 0]),
    u32(image.length),
    image,
    u32(0),
    encAudio,
  ]);
}

const FIXTURE_KEY = Buffer.from('0123456789abcdef', 'ascii');
const FIXTURE_AUDIO = Buffer.alloc(512);
for (let i = 4; i < FIXTURE_AUDIO.length; i++) FIXTURE_AUDIO[i] = (i * 37 + 11) & 0xff;
FIXTURE_AUDIO.write('fLaC', 0, 'ascii');
const FIXTURE_META = { musicName: '夜航', artist: '孤男', album: '测试集', format: 'flac' };
const FIXTURE = encodeNcm({ meta: FIXTURE_META, audio: FIXTURE_AUDIO, key: FIXTURE_KEY });

// 由本文件的 encodeNcm 生成；改常量或改切分位置都会让它变化。
const FIXTURE_SHA256 = '705e7a6edfa4e599774a2f853f164dd77e38091696cf3b09c4a4523b4cf37a9f';
const AUDIO_SHA256 = 'b5dae64ddf246f8990f8312c1fe5c8acf0c70741ea980a93494a1624e9a62f31';

console.log('\ndetect');
ok('合法 NCM 魔数', ncm.detect(FIXTURE));
ok('魔数错误被拒', !ncm.detect(encodeNcm({ magic: 'CTENFDAX' })));
ok('短 Buffer 被拒', !ncm.detect(Buffer.from('CTENFDA')));
ok('非 Buffer 被拒', !ncm.detect('CTENFDAM'));

console.log('\nkeyBox');
const box = ncm.deriveKeyBox(FIXTURE_KEY);
eq('长度 256', box.length, 256);
// 参考实现的第二轮置换会有碰撞（去重后约 170 个值），所以这里不要求双射；
// 双射是 B9 对 qmc 表的要求，不能拿来套 NCM。
ok('不是恒等映射', box.some((value, index) => value !== index));
ok('同 key 可复现', Buffer.compare(box, ncm.deriveKeyBox(FIXTURE_KEY)) === 0);
ok(
  '不同 key 派生不同 keyBox',
  Buffer.compare(box, ncm.deriveKeyBox(Buffer.from('fedcba9876543210', 'ascii'))) !== 0,
);

console.log('\n往返');
const snapshot = Buffer.from(FIXTURE);
const decoded = ncm.decodeNcm(FIXTURE);
ok('解码成功', decoded.ok === true, decoded.reason || '');
ok('音频逐字节一致', decoded.ok && decoded.audio.equals(FIXTURE_AUDIO));
eq('格式按容器头嗅探', decoded.format, 'flac');
eq('中文歌名', decoded.meta.musicName, '夜航');
eq('歌手', decoded.meta.artist, '孤男');
eq('专辑', decoded.meta.album, '测试集');
ok('输入 Buffer 未被修改', FIXTURE.equals(snapshot));

const cover = Buffer.from('JPEGDATA'.repeat(40), 'ascii');
const withCover = encodeNcm({ meta: FIXTURE_META, audio: FIXTURE_AUDIO, cover, key: FIXTURE_KEY });
const coverDecoded = ncm.decodeNcm(withCover);
ok('有封面时仍解出完整音频', coverDecoded.ok && coverDecoded.audio.equals(FIXTURE_AUDIO));
eq('有封面时元信息正常', coverDecoded.meta.musicName, '夜航');

const dj = ncm.decodeNcm(
  encodeNcm({
    metaRaw: `dj:${JSON.stringify({ mainMusic: { musicName: 'DJ 版', artist: '孤男' } })}`,
    audio: FIXTURE_AUDIO,
    key: FIXTURE_KEY,
  }),
);
eq('dj 类型取 mainMusic', dj.meta.musicName, 'DJ 版');

const empty = ncm.decodeNcm(encodeNcm({ meta: { musicName: '空音频' }, audio: Buffer.alloc(0) }));
ok('零长度音频可解', empty.ok === true && empty.audio.length === 0);
eq('零长度音频回退 mp3', empty.format, 'mp3');

const noise = Buffer.alloc(64);
for (let i = 0; i < noise.length; i++) noise[i] = (i * 97 + 3) & 0xff;
eq('无容器头时用 meta.format', ncm.decodeNcm(encodeNcm({ meta: { format: 'wav' }, audio: noise })).format, 'wav');
eq('无容器头无 meta.format 回退 mp3', ncm.decodeNcm(encodeNcm({ audio: noise })).format, 'mp3');
eq(
  'm4a 的 ftyp 允许在第 4 字节',
  ncm.sniffFormat(Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A ', 'ascii')])),
  'm4a',
);
eq('ID3 识别为 mp3', ncm.sniffFormat(Buffer.from('ID3\u0004\u0000', 'binary')), 'mp3');
eq('AAC 同步字识别', ncm.sniffFormat(Buffer.from([0xff, 0xf1, 0x50, 0x80])), 'aac');
eq('未知容器头返回 null', ncm.sniffFormat(Buffer.from([1, 2, 3, 4])), null);

console.log('\n截断与畸形');
eq('keyLen 字段不完整', ncm.decodeNcm(FIXTURE.subarray(0, 12)).reason, 'truncated');
eq('key 区不完整', ncm.decodeNcm(FIXTURE.subarray(0, 10 + 4 + 5)).reason, 'truncated');

const keyLen = FIXTURE.readUInt32LE(10);
const metaLenAt = 10 + 4 + keyLen;
const metaLen = FIXTURE.readUInt32LE(metaLenAt);
const coverLenAt = metaLenAt + 4 + metaLen + 5;

eq('metaLen 字段不完整', ncm.decodeNcm(FIXTURE.subarray(0, metaLenAt + 2)).reason, 'truncated');
eq('meta 区不完整', ncm.decodeNcm(FIXTURE.subarray(0, metaLenAt + 4 + 5)).reason, 'truncated');
eq(
  '封面区不完整',
  ncm.decodeNcm(withCover.subarray(0, coverLenAt + 5)).reason,
  'truncated',
);
eq('空 Buffer 不抛错', ncm.decodeNcm(Buffer.alloc(0)).reason, 'not-ncm');
eq('随机 Buffer 不抛错', ncm.decodeNcm(crypto.randomBytes(4096)).reason, 'not-ncm');
eq('非 Buffer 不抛错', ncm.decodeNcm(null).reason, 'not-ncm');

const badKey = Buffer.from(FIXTURE);
badKey.writeUInt32LE(keyLen - 1, 10);
eq('key 密文非整块 → bad-key', ncm.decodeNcm(badKey).reason, 'bad-key');

const hugeKey = Buffer.from(FIXTURE);
hugeKey.writeUInt32LE(0x7fffffff, 10);
eq('keyLen 超上限 → too-large', ncm.decodeNcm(hugeKey).reason, 'too-large');

const hugeMeta = Buffer.from(FIXTURE);
hugeMeta.writeUInt32LE(0x7fffffff, metaLenAt);
eq('metaLen 超上限 → too-large', ncm.decodeNcm(hugeMeta).reason, 'too-large');

const shortKey = Buffer.from(FIXTURE);
shortKey.writeUInt32LE(8, 10);
eq('keyLen 小于 16 → truncated', ncm.decodeNcm(shortKey).reason, 'truncated');

eq('元信息 JSON 坏掉不阻塞音频', ncm.decodeNcm(encodeNcm({ metaRaw: '{oops', audio: FIXTURE_AUDIO })).ok, true);
eq('元信息没有标签分隔符时返回空对象', ncm.decodeNcm(encodeNcm({ metaRaw: 'no-colon', audio: FIXTURE_AUDIO })).meta.musicName, undefined);
eq('元信息短于 22 字节时返回空对象', ncm.decodeNcm(encodeNcm({ metaChunk: Buffer.from('abcde'), audio: FIXTURE_AUDIO })).meta.musicName, undefined);
eq('元信息是数组时返回空对象', ncm.decodeNcm(encodeNcm({ metaRaw: 'music:[]', audio: FIXTURE_AUDIO })).meta.length, undefined);

console.log('\n分派');
eq('detectFormat 命中 ncm', decrypt.detectFormat(FIXTURE), 'ncm');
eq('decodeAudioBuffer 走 ncm', decrypt.decodeAudioBuffer(FIXTURE, 'ncm').ok, true);
eq('未知格式带扩展名', decrypt.decodeAudioBuffer(Buffer.from('xxxx'), 'qmc').reason, 'unsupported-qmc');
eq('未知格式大写带点', decrypt.decodeAudioBuffer(Buffer.alloc(0), '.KWM').reason, 'unsupported-kwm');
eq('无扩展名 → unknown', decrypt.decodeAudioBuffer(Buffer.alloc(0)).reason, 'unsupported-unknown');
eq('非法扩展名不回显', decrypt.decodeAudioBuffer(Buffer.alloc(0), '../etc').reason, 'unsupported-unknown');
eq('normalizeHint 去点小写', decrypt.normalizeHint('.QMC'), 'qmc');

console.log('\n固定向量');
const fixtureHash = crypto.createHash('sha256').update(FIXTURE).digest('hex');
const audioHash = crypto.createHash('sha256').update(decoded.audio).digest('hex');
ok('fixture 容器 SHA-256', fixtureHash === FIXTURE_SHA256, `actual=${fixtureHash}`);
ok('fixture 音频 SHA-256', audioHash === AUDIO_SHA256, `actual=${audioHash}`);

console.log(`\n${fail ? '✗' : '✓'} ncm：${pass} 通过 / ${fail} 失败\n`);
process.exitCode = fail ? 1 : 0;
