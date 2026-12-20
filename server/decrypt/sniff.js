'use strict';
/**
 * 音频容器头嗅探（纯函数）。
 *
 * 签名与 server/decrypt/ncm.js 保持一致，qmc / kwm / tm2 共用，
 * 避免每个解码器各写一份「什么算合法音频」。
 */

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

/** 扩展名 → 音频格式。只用于「解出来后嗅探不到头」时的兜底。 */
const FORMAT_BY_HINT = {
  mp3: 'mp3',
  flac: 'flac',
  ogg: 'ogg',
  wav: 'wav',
  wma: 'wma',
  aac: 'aac',
  dff: 'dff',
  m4a: 'm4a',
  mp4: 'm4a',
  qmc0: 'mp3',
  qmc2: 'ogg',
  qmc3: 'mp3',
  qmc4: 'ogg',
  qmc6: 'ogg',
  qmc8: 'ogg',
  qmcflac: 'flac',
  qmcogg: 'ogg',
  mflac: 'flac',
  mflac0: 'flac',
  mgg: 'ogg',
  mgg0: 'ogg',
  mgg1: 'ogg',
  mggl: 'ogg',
  mmp4: 'm4a',
  bkcmp3: 'mp3',
  bkcm4a: 'm4a',
  bkcflac: 'flac',
  bkcwav: 'wav',
  bkcape: 'ape',
  bkcogg: 'ogg',
  bkcwma: 'wma',
  tkm: 'm4a',
  '666c6163': 'flac',
  '6d7033': 'mp3',
  '6f6767': 'ogg',
  '6d3461': 'm4a',
  776176: 'wav',
};

function normalizeHint(hint) {
  return String(hint == null ? '' : hint)
    .toLowerCase()
    .replace(/^\./, '');
}

/** 内容嗅探；识别不出时返回 null，由调用方决定是否回退到扩展名。 */
function sniffFormat(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 2) return null;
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

function formatFromHint(hint) {
  return FORMAT_BY_HINT[normalizeHint(hint)] || '';
}

module.exports = {
  AUDIO_SIGNATURES,
  FORMAT_BY_HINT,
  normalizeHint,
  sniffFormat,
  formatFromHint,
};
