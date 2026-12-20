'use strict';
/**
 * MP4-CENC（ISO/IEC 23001-7 `cenc`，AES-128-CTR）解密。
 *
 * 只处理非分片 MP4 的 `stbl` 布局：
 *   moov/trak/mdia/minf/stbl/{stsd,stsz,senc}
 *   stsd → encv|enca → sinf → {frma, schm, schi/tenc}
 *   mdat（可多个，按文件顺序拼接）
 *
 * 明确不做：
 *   - `cbcs`（AES-CBC + pattern）返回 `unsupported-cbcs`；
 *   - `moof` 分片 MP4 返回 `unsupported-fragmented`；
 *   - 不修改输入 Buffer，所有输出都是新 Buffer。
 *
 * box 长度非法（size < 8、越过父级）统一抛 `BoxError('unsupported-box')`，
 * 由 `decryptCenc` 转成结果对象，解析循环不会原地打转。
 */

const crypto = require('crypto');

const CENC_SCHEME = 'cenc';
const CBCS_SCHEME = 'cbcs';
const VISUAL_ENTRY_HEADER = 78;
const AUDIO_ENTRY_HEADER = 28;
const MAX_SAMPLES = 10_000_000;

const FORMAT_BY_SAMPLE_ENTRY = {
  mp4a: 'm4a',
  alac: 'm4a',
  'ac-3': 'm4a',
  'ec-3': 'm4a',
  avc1: 'mp4',
  hvc1: 'mp4',
  hev1: 'mp4',
  mp4v: 'mp4',
  av01: 'mp4',
};

class BoxError extends Error {
  constructor(reason = 'unsupported-box') {
    super(reason);
    this.name = 'BoxError';
    this.reason = reason;
  }
}

/**
 * 平铺解析 [start, end) 内的同级 box。
 * 末尾不足 8 字节的填充会被忽略；`size === 1` 读 64 位 largesize，
 * `size === 0` 表示延伸到父级末尾。
 */
function parseBoxes(buf, start = 0, end = buf.length) {
  if (!Buffer.isBuffer(buf)) throw new BoxError();
  if (!Number.isInteger(start) || !Number.isInteger(end)) throw new BoxError();
  if (start < 0 || end > buf.length || start > end) throw new BoxError();

  const boxes = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = buf.readUInt32BE(offset);
    const type = buf.toString('latin1', offset + 4, offset + 8);
    let headerSize = 8;

    if (size === 1) {
      if (offset + 16 > end) throw new BoxError();
      const large = buf.readBigUInt64BE(offset + 8);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) throw new BoxError();
      size = Number(large);
      headerSize = 16;
    } else if (size === 0) {
      size = end - offset;
    }

    if (size < headerSize || offset + size > end) throw new BoxError();
    boxes.push({
      type,
      start: offset,
      size,
      headerSize,
      payloadStart: offset + headerSize,
      end: offset + size,
    });
    offset += size;
  }
  return boxes;
}

/** 按路径逐级查找第一个匹配的 box；任一级缺失返回 null。 */
function findBox(buf, path, start = 0, end = buf.length) {
  const wanted = Array.isArray(path) ? path : [path];
  let scopeStart = start;
  let scopeEnd = end;
  let found = null;
  for (const type of wanted) {
    const boxes = parseBoxes(buf, scopeStart, scopeEnd);
    found = boxes.find((item) => item.type === type) || null;
    if (!found) return null;
    scopeStart = found.payloadStart;
    scopeEnd = found.end;
  }
  return found;
}

function readFullBox(buf, box) {
  if (box.payloadStart + 4 > box.end) throw new BoxError();
  const value = buf.readUInt32BE(box.payloadStart);
  return { version: value >>> 24, flags: value & 0xffffff };
}

function readSchm(buf, box) {
  if (box.payloadStart + 8 > box.end) throw new BoxError();
  return buf.toString('latin1', box.payloadStart + 4, box.payloadStart + 8);
}

function readFrma(buf, box) {
  if (box.payloadStart + 4 > box.end) throw new BoxError();
  return buf.toString('latin1', box.payloadStart, box.payloadStart + 4);
}

/** tenc：默认是否加密、每样本 IV 长度、KID、v1 constant IV。 */
function readTenc(buf, box) {
  const full = readFullBox(buf, box);
  const base = box.payloadStart + 4;
  if (base + 19 > box.end) throw new BoxError();

  const isProtected = buf[base + 1] === 1;
  const ivSize = buf[base + 2];
  const kid = Buffer.from(buf.subarray(base + 3, base + 19));

  let constantIv = null;
  if (full.version === 1) {
    if (base + 20 > box.end) throw new BoxError();
    const length = buf[base + 19];
    if (base + 20 + length > box.end) throw new BoxError();
    constantIv = Buffer.from(buf.subarray(base + 20, base + 20 + length));
  }
  return { version: full.version, isProtected, ivSize, kid, constantIv };
}

/**
 * stsz：`sampleSize !== 0` 时所有样本等长（sizes 为 null）；
 * 否则 `sizes` 是逐样本长度表。
 */
function readStsz(buf, box) {
  const base = box.payloadStart + 4;
  if (base + 8 > box.end) throw new BoxError();
  const sampleSize = buf.readUInt32BE(base);
  const count = buf.readUInt32BE(base + 4);
  if (count > MAX_SAMPLES) throw new BoxError();

  if (sampleSize !== 0) return { sampleSize, count, sizes: null };
  if (base + 8 + count * 4 > box.end) throw new BoxError();

  const sizes = new Array(count);
  for (let i = 0; i < count; i++) sizes[i] = buf.readUInt32BE(base + 8 + i * 4);
  return { sampleSize: 0, count, sizes };
}

function sizeOfSample(stsz, index) {
  return stsz.sampleSize !== 0 ? stsz.sampleSize : stsz.sizes[index];
}

/**
 * senc：每样本 IV + 可选 subsample 表。
 * flags bit 0x2 表示带 subsample；IV 长度来自 tenc。
 */
function readSenc(buf, box, ivSize = 8) {
  const full = readFullBox(buf, box);
  const hasSubsamples = (full.flags & 0x2) !== 0;
  let offset = box.payloadStart + 4;
  if (offset + 4 > box.end) throw new BoxError();

  const count = buf.readUInt32BE(offset);
  offset += 4;
  if (count > MAX_SAMPLES) throw new BoxError();

  const ivs = [];
  const subsamples = [];
  for (let i = 0; i < count; i++) {
    if (ivSize > 0) {
      if (offset + ivSize > box.end) throw new BoxError();
      ivs.push(Buffer.from(buf.subarray(offset, offset + ivSize)));
      offset += ivSize;
    }
    if (!hasSubsamples) continue;

    if (offset + 2 > box.end) throw new BoxError();
    const subCount = buf.readUInt16BE(offset);
    offset += 2;
    const list = new Array(subCount);
    for (let j = 0; j < subCount; j++) {
      if (offset + 6 > box.end) throw new BoxError();
      list[j] = { clear: buf.readUInt16BE(offset), protected: buf.readUInt32BE(offset + 2) };
      offset += 6;
    }
    subsamples.push(list);
  }

  return { count, hasSubsamples, ivs, subsamples };
}

/** stsd 里第一个受保护的音视频 sample entry。 */
function findSampleEntry(buf, stsd) {
  const base = stsd.payloadStart;
  if (base + 8 > stsd.end) throw new BoxError();
  const count = buf.readUInt32BE(base + 4);
  let offset = base + 8;

  for (let i = 0; i < count && offset + 8 <= stsd.end; i++) {
    const size = buf.readUInt32BE(offset);
    const type = buf.toString('latin1', offset + 4, offset + 8);
    if (size < 8 || offset + size > stsd.end) throw new BoxError();
    const entry = {
      type,
      start: offset,
      size,
      headerSize: 8,
      payloadStart: offset + 8,
      end: offset + size,
    };
    if (type === 'encv' || type === 'enca') return entry;
    offset += size;
  }
  return null;
}

function childrenOffsetOf(entry) {
  if (entry.type === 'encv') return entry.payloadStart + VISUAL_ENTRY_HEADER;
  if (entry.type === 'enca') return entry.payloadStart + AUDIO_ENTRY_HEADER;
  return -1;
}

function normalizeKey(key) {
  if (Buffer.isBuffer(key) && key.length === 16) return key;
  if (typeof key === 'string' && /^[0-9a-f]{32}$/i.test(key)) return Buffer.from(key, 'hex');
  return null;
}

function counterBlock(iv) {
  if (iv.length === 16) return iv;
  const block = Buffer.alloc(16);
  iv.copy(block, 0, 0, Math.min(iv.length, 16));
  return block;
}

function formatOf(sampleEntryType, hint) {
  if (FORMAT_BY_SAMPLE_ENTRY[sampleEntryType]) return FORMAT_BY_SAMPLE_ENTRY[sampleEntryType];
  const text = String(hint || '').toLowerCase().replace(/^\./, '');
  return /^[a-z0-9]{1,8}$/.test(text) ? text : 'mp4';
}

function fail(reason) {
  return { ok: false, reason };
}

/**
 * 解密 CENC 媒体。
 * @param {Buffer} buf 完整 MP4
 * @param {Buffer|string} key 16 字节，或 32 位十六进制串
 * @param {string} [hint] 原扩展名（无 frma 时兜底）
 * @returns {{ok:true, audio:Buffer, format:string, passthrough?:boolean}
 *   | {ok:false, reason:string}}
 */
function decryptCenc(buf, key, hint = '') {
  if (!Buffer.isBuffer(buf)) return fail('not-mp4');
  const aesKey = normalizeKey(key);
  if (!aesKey) return fail('bad-key');
  // MP4 首 box 必须是 ftyp；否则无法把它当容器解析。
  if (buf.length < 12 || buf.toString('latin1', 4, 8) !== 'ftyp') return fail('not-mp4');

  try {
    const top = parseBoxes(buf);
    if (top.some((box) => box.type === 'moof')) return fail('unsupported-fragmented');

    const moov = top.find((box) => box.type === 'moov');
    if (!moov) return fail('unsupported-box');
    const mdats = top.filter((box) => box.type === 'mdat');
    if (!mdats.length) return fail('unsupported-box');

    const stbl = findBox(buf, ['trak', 'mdia', 'minf', 'stbl'], moov.payloadStart, moov.end);
    if (!stbl) return fail('unsupported-box');

    const stsd = findBox(buf, ['stsd'], stbl.payloadStart, stbl.end);
    if (!stsd) return fail('unsupported-box');
    const entry = findSampleEntry(buf, stsd);
    if (!entry) return fail('unsupported-box');

    const childStart = childrenOffsetOf(entry);
    if (childStart < entry.payloadStart || childStart > entry.end) return fail('unsupported-box');
    const entryChildren = parseBoxes(buf, childStart, entry.end);
    const sinf = entryChildren.find((box) => box.type === 'sinf');
    if (!sinf) return fail('unsupported-box');

    const sinfChildren = parseBoxes(buf, sinf.payloadStart, sinf.end);
    const frma = sinfChildren.find((box) => box.type === 'frma');
    const schm = sinfChildren.find((box) => box.type === 'schm');
    const schi = sinfChildren.find((box) => box.type === 'schi');
    if (!schm || !schi) return fail('unsupported-box');

    const scheme = readSchm(buf, schm);
    if (scheme === CBCS_SCHEME) return fail('unsupported-cbcs');
    if (scheme !== CENC_SCHEME) return fail(`unsupported-${scheme || 'scheme'}`);

    const tenc = findBox(buf, ['tenc'], schi.payloadStart, schi.end);
    if (!tenc) return fail('unsupported-box');
    const track = readTenc(buf, tenc);

    const media = Buffer.concat(mdats.map((box) => buf.subarray(box.payloadStart, box.end)));
    const format = formatOf(frma ? readFrma(buf, frma) : '', hint);

    // 未加密轨道直接透传，不做任何 AES 操作。
    if (!track.isProtected) {
      return { ok: true, audio: Buffer.from(media), format, passthrough: true };
    }

    const stsz = findBox(buf, ['stsz'], stbl.payloadStart, stbl.end);
    if (!stsz) return fail('unsupported-box');
    const sizes = readStsz(buf, stsz);
    if (!sizes.count) return fail('empty-track');

    let total = 0;
    for (let i = 0; i < sizes.count; i++) total += sizeOfSample(sizes, i);
    if (total > media.length) return fail('truncated-sample');

    const senc = findBox(buf, ['senc'], stbl.payloadStart, stbl.end);
    const needsSampleIv = track.ivSize > 0;
    if (needsSampleIv && !senc) return fail('unsupported-senc');
    if (!needsSampleIv && !track.constantIv) return fail('unsupported-iv');

    const sampleCrypto = senc ? readSenc(buf, senc, track.ivSize) : { count: 0, ivs: [], subsamples: [], hasSubsamples: false };
    if (needsSampleIv && sampleCrypto.count < sizes.count) return fail('unsupported-senc');

    const audio = Buffer.allocUnsafe(total);
    let source = 0;
    let target = 0;

    for (let i = 0; i < sizes.count; i++) {
      const sampleSize = sizeOfSample(sizes, i);
      const sampleEnd = source + sampleSize;
      const iv = needsSampleIv ? sampleCrypto.ivs[i] : track.constantIv;
      if (!iv) return fail('unsupported-iv');

      const cipher = crypto.createCipheriv('aes-128-ctr', aesKey, counterBlock(iv));
      const subs = sampleCrypto.subsamples[i];

      if (subs && subs.length) {
        let offset = source;
        for (const sub of subs) {
          if (offset + sub.clear + sub.protected > sampleEnd) return fail('truncated-sample');
          if (sub.clear) {
            media.copy(audio, target, offset, offset + sub.clear);
            target += sub.clear;
            offset += sub.clear;
          }
          if (sub.protected) {
            const plain = cipher.update(media.subarray(offset, offset + sub.protected));
            plain.copy(audio, target);
            target += plain.length;
            offset += sub.protected;
          }
        }
        // CENC 允许 subsample 表不覆盖样本尾部；剩余部分按明文处理。
        if (offset < sampleEnd) {
          media.copy(audio, target, offset, sampleEnd);
          target += sampleEnd - offset;
        }
      } else {
        const plain = cipher.update(media.subarray(source, sampleEnd));
        plain.copy(audio, target);
        target += plain.length;
      }
      source = sampleEnd;
    }

    if (target !== total) return fail('truncated-sample');
    return { ok: true, audio, format };
  } catch (error) {
    return fail(error instanceof BoxError ? error.reason : 'unsupported-box');
  }
}

module.exports = {
  CENC_SCHEME,
  CBCS_SCHEME,
  BoxError,
  parseBoxes,
  findBox,
  readSenc,
  readStsz,
  readTenc,
  decryptCenc,
};
