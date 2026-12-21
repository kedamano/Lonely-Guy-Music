'use strict';
/**
 * 加密音频落盘缓存。
 *
 * 为什么在导入时解密而不是播放时流式解密：
 *   /api/local 依赖 Range 请求做拖拽与 Web Audio 取样，边解边送就得自己实现
 *   按字节对齐的分段解密（NCM 的密钥流按 256 字节块循环，QMC 的 key 偏移
 *   还依赖容器尾部索引），一旦算错就是爆音。导入时解一次、写成普通音频，
 *   后面整条播放链路（Range / seek / 频谱 / AutoMix）都不需要知道加密格式。
 *
 * 缓存命名用「原文件路径 + 大小 + mtime」派生，源文件变了自动换一份新的，
 * 不会把旧明文一直留在磁盘上。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { decodeAudioBuffer } = require('./index');
const { formatFromHint } = require('./sniff');

/** 需要解密才能播放的扩展名。自动嗅探识别不了的（TM2）也必须靠它。 */
const ENCRYPTED_EXT = new Set([
  'ncm',
  'qmc', 'qmc0', 'qmc2', 'qmc3', 'qmc4', 'qmc6', 'qmc8', 'qmcflac', 'qmcogg',
  'mflac', 'mflac0', 'mgg', 'mgg0', 'mgg1', 'mggl', 'mmp4',
  'kwm', 'tm2', 'tm6',
  'bkcmp3', 'bkcm4a', 'bkcflac', 'bkcwav', 'bkcape', 'bkcogg', 'bkcwma', 'tkm',
]);

/** 单文件上限：解密要整份读进内存，超过这个尺寸直接拒绝而不是把进程拖死。 */
const MAX_INPUT_BYTES = 256 * 1024 * 1024;

let DIR = '';

function init(dataDir) {
  DIR = path.join(String(dataDir || ''), 'decoded');
  try {
    fs.mkdirSync(DIR, { recursive: true });
  } catch (e) {
    console.warn('[decrypt] 解密缓存目录创建失败:', e.message);
  }
}

function extOf(p) {
  return String(path.extname(String(p || '')) || '').replace('.', '').toLowerCase();
}

function isEncrypted(p) {
  return ENCRYPTED_EXT.has(extOf(p));
}

/** 缓存文件名：内容指纹（路径 + 大小 + mtime），源文件改动即失效。 */
function cacheKey(srcPath) {
  let st = null;
  try {
    st = fs.statSync(srcPath);
  } catch (_) { /* 交给调用方判错 */ }
  const seed = [path.resolve(srcPath), st ? st.size : 0, st ? Math.trunc(st.mtimeMs) : 0].join('|');
  return crypto.createHash('sha1').update(seed).digest('hex').slice(0, 20);
}

function cachePathFor(srcPath, format) {
  const ext = format || 'bin';
  return path.join(DIR, `${cacheKey(srcPath)}.${ext}`);
}

/**
 * 解密单个文件并落到缓存。
 * @param {string} srcPath 原始加密文件绝对路径
 * @returns {{ok: true, path: string, format: string, meta: object, cached: boolean}
 *   | {ok: false, reason: string}}
 */
function decodeFile(srcPath) {
  const p = String(srcPath || '');
  if (!p) return { ok: false, reason: 'empty' };
  if (!isEncrypted(p)) return { ok: false, reason: 'not-encrypted' };
  if (!DIR) return { ok: false, reason: 'no-cache-dir' };

  const hint = extOf(p);
  let stat;
  try {
    stat = fs.statSync(p);
  } catch (_) {
    return { ok: false, reason: 'missing' };
  }
  if (!stat.isFile()) return { ok: false, reason: 'not-file' };
  if (stat.size > MAX_INPUT_BYTES) return { ok: false, reason: 'too-large' };
  if (!stat.size) return { ok: false, reason: 'empty-file' };

  let buf;
  try {
    buf = fs.readFileSync(p);
  } catch (_) {
    return { ok: false, reason: 'read-failed' };
  }

  let decoded;
  try {
    decoded = decodeAudioBuffer(buf, hint);
  } catch (e) {
    return { ok: false, reason: 'decode-error' };
  }
  if (!decoded || !decoded.ok) return { ok: false, reason: (decoded && decoded.reason) || 'decode-failed' };

  const format = decoded.format || formatFromHint(hint) || 'bin';
  const target = cachePathFor(p, format);
  if (fs.existsSync(target)) {
    // 同一源文件重复导入：明文已在，跳过写盘
    return { ok: true, path: target, format, meta: decoded.meta || {}, cached: true };
  }

  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(tmp, decoded.audio);
    fs.renameSync(tmp, target);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (_) { /* 临时文件清不掉也不影响主流程 */ }
    return { ok: false, reason: 'write-failed' };
  }
  return { ok: true, path: target, format, meta: decoded.meta || {}, cached: false };
}

/** 删除某份缓存（曲目被移除时调用）；文件不存在按成功处理。 */
function forget(cachePath) {
  const p = String(cachePath || '');
  if (!p || !DIR) return false;
  const resolved = path.resolve(p);
  // 只允许删缓存目录内的文件，防止调用方传任意路径进来
  if (!resolved.startsWith(path.resolve(DIR) + path.sep)) return false;
  try {
    fs.unlinkSync(resolved);
    return true;
  } catch (_) {
    return false;
  }
}

/** 缓存概况：给本地音乐页显示「已解密 N 首 / X MB」，也给清理按钮用。 */
function stats() {
  const out = { count: 0, bytes: 0 };
  if (!DIR) return out;
  let names = [];
  try {
    names = fs.readdirSync(DIR);
  } catch (_) {
    return out;
  }
  for (const name of names) {
    if (!/^[0-9a-f]{20}\.[a-z0-9]+$/i.test(name)) continue;
    try {
      const st = fs.statSync(path.join(DIR, name));
      if (st.isFile()) { out.count++; out.bytes += st.size; }
    } catch (_) { /* 并发删除时跳过 */ }
  }
  return out;
}

module.exports = {
  ENCRYPTED_EXT,
  MAX_INPUT_BYTES,
  init,
  isEncrypted,
  decodeFile,
  forget,
  stats,
  cachePathFor,
};
