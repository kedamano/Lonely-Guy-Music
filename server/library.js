'use strict';
/**
 * 本地音乐清单（跨会话持久化）
 * - 导入的音频以「绝对路径 + 不透明 id」登记到 userData/library.json；
 *   渲染层只用 id 访问 /api/local?id=，路径不出后端，也不接受任意路径 → 无路径穿越面。
 * - 为什么不用 objectURL：blob: 无法跨刷新持久化，用户导入的曲库会整批丢失。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const decryptStore = require('./decrypt/store');

const AUDIO_EXT = new Set(['mp3', 'flac', 'wav', 'ogg', 'oga', 'm4a', 'm4b', 'aac', 'opus', 'ape', 'wma', 'aiff', 'aif', 'dsf']);
const MIME = {
  mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  m4a: 'audio/mp4', m4b: 'audio/mp4', aac: 'audio/aac', opus: 'audio/ogg',
  ape: 'audio/x-ape', wma: 'audio/x-ms-wma', aiff: 'audio/aiff', aif: 'audio/aiff', dsf: 'audio/x-dsf',
};
const MAX_FILES = 2000;
const MAX_DEPTH = 4;

let FILE = '';
let items = []; // [{id, path, name, artist, ext, size, duration, addedAt}]

function init(dataDir) {
  decryptStore.init(dataDir);
  FILE = path.join(dataDir, 'library.json');
  try {
    if (fs.existsSync(FILE)) {
      const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      items = Array.isArray(j.items) ? j.items : [];
      const alive = [];
      let restored = 0;
      for (const it of items) {
        if (!it.path) continue;
        if (fs.existsSync(it.path)) { alive.push(it); continue; }
        // 解密曲目的明文缓存可能被用户清掉了：原文件还在就重建一份，
        // 原文件也没了才丢弃（否则下次启动整首歌凭空消失且无法解释）。
        if (it.decrypted && it.origin) {
          const rebuilt = decryptStore.decodeFile(it.origin);
          if (rebuilt.ok) {
            it.path = rebuilt.path;
            it.format = rebuilt.format;
            alive.push(it);
            restored++;
            continue;
          }
        }
      }
      const gone = items.length - alive.length;
      items = alive;
      console.log(`[library] 已恢复本地曲库 ${items.length} 首`
        + (restored ? `（${restored} 首重新解密）` : '')
        + (gone ? `（${gone} 个文件已移动或删除，自动移除）` : ''));
    }
  } catch (e) {
    console.warn('[library] 读取本地曲库失败，按空库处理:', e.message);
    items = [];
  }
}

function save() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify({ items }, null, 2));
  } catch (e) {
    console.warn('[library] 保存本地曲库失败:', e.message);
  }
}

function extOf(p) {
  return String(path.extname(p) || '').replace('.', '').toLowerCase();
}
function isAudio(p) {
  return AUDIO_EXT.has(extOf(p));
}
function isEncrypted(p) {
  return decryptStore.isEncrypted(p);
}
/** 可导入 = 普通音频 + 能解密的加密音频 */
function isImportable(p) {
  return isAudio(p) || isEncrypted(p);
}

// 文件名惯例「艺人 - 歌名」/「歌名」
// NCM 的元信息里有真实的歌名/艺人，优先用它，文件名只作兜底
function parseName(p, meta = null) {
  const metaName = meta && typeof meta.musicName === 'string' ? meta.musicName.trim() : '';
  if (metaName) {
    const rawArtist = meta && meta.artist;
    const artist = Array.isArray(rawArtist)
      ? rawArtist.filter((a) => typeof a === 'string' && a.trim()).map((a) => a.trim()).join(' / ')
      : (typeof rawArtist === 'string' ? rawArtist.trim() : '');
    return { name: metaName.slice(0, 200), artist: artist.slice(0, 200) };
  }
  const base = path.basename(p, path.extname(p)).replace(/^\s*\d{1,3}\s*[-_.]\s*/, '').trim();
  const m = base.split(/\s+-\s+/);
  if (m.length >= 2) return { name: m.slice(1).join(' - ').trim() || base, artist: m[0].trim() };
  return { name: base || path.basename(p), artist: '' };
}

function idOf(p) {
  return 'lb_' + crypto.createHash('sha1').update(path.resolve(p)).digest('hex').slice(0, 12);
}

function addPaths(paths, extra = null) {
  const added = [];
  const failed = [];
  let skipped = 0;
  for (const raw of paths || []) {
    const p = String(raw || '');
    const encrypted = isEncrypted(p);
    if (!p || (!encrypted && !isAudio(p))) { skipped++; continue; }
    let st;
    try {
      st = fs.statSync(p);
    } catch (_) { skipped++; continue; }
    if (!st.isFile()) { skipped++; continue; }
    const id = idOf(p);
    const exist = items.find((it) => it.id === id);
    if (exist) {
      // 下载器重下同一首时会带新的时长/歌词线索，允许覆盖
      if (extra) Object.assign(exist, extra);
      continue;
    }

    // 加密音频：导入时解一次并落盘，之后整条播放链路只认普通音频
    let playPath = p;
    let decodedMeta = null;
    let decrypted = false;
    let format = '';
    if (encrypted) {
      const out = decryptStore.decodeFile(p);
      if (!out.ok) {
        failed.push({ name: path.basename(p), reason: out.reason });
        skipped++;
        continue;
      }
      playPath = out.path;
      decodedMeta = out.meta || {};
      decrypted = true;
      format = out.format;
    }

    const { name, artist } = parseName(p, decodedMeta);
    items.unshift({
      id, path: playPath, name, artist, ext: extOf(playPath),
      ...(decrypted ? { origin: p, decrypted: true, format } : {}),
      size: st.size, duration: 0, addedAt: Date.now(),
      ...(extra || {}),
    });
    added.push(publicOf(id));
  }
  save();
  return { added, skipped, failed };
}

function scanDir(dir, limit = 800) {
  const out = [];
  const walk = (d, depth) => {
    if (depth > MAX_DEPTH || out.length >= limit) return;
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch (_) { return; }
    for (const e of entries) {
      if (out.length >= limit) return;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (e.isFile() && isImportable(full)) out.push(full);
    }
  };
  try {
    if (!fs.statSync(dir).isDirectory()) return [];
  } catch (_) { return []; }
  walk(dir, 0);
  return out;
}

function remove(id) {
  const i = items.findIndex((it) => it.id === id);
  if (i < 0) return false;
  const [gone] = items.splice(i, 1);
  save();
  // 明文缓存按内容寻址，可能被多首曲目共用：还有人引用就留着
  if (gone && gone.decrypted && gone.path && !items.some((x) => x.path === gone.path)) {
    decryptStore.forget(gone.path);
  }
  return true;
}

function clear() {
  const cached = items.filter((it) => it.decrypted && it.path).map((it) => it.path);
  items = [];
  save();
  for (const p of new Set(cached)) decryptStore.forget(p);
}

/** 上报时长（渲染层用 <audio> 读 metadata 后回写），避免每次重扫 */
function setMeta(id, { duration, name, artist }) {
  const it = items.find((x) => x.id === id);
  if (!it) return null;
  if (Number.isFinite(duration) && duration > 0) it.duration = Math.round(duration);
  if (name) it.name = String(name).slice(0, 200);
  if (artist) it.artist = String(artist).slice(0, 200);
  save();
  return publicOf(id);
}

// 路径绝不返回给渲染层：只用 id 寻址
function publicOf(id) {
  const it = items.find((x) => x.id === id);
  if (!it) return null;
  // path / origin 都是本机绝对路径，绝不下发渲染层
  const { path: _drop, origin, ...rest } = it;
  return {
    ...rest,
    ...(it.decrypted ? { originName: path.basename(origin || '') } : {}),
    url: `/api/local?id=${encodeURIComponent(it.id)}`,
    source: 'local',
  };
}

function list() {
  return items.map((it) => publicOf(it.id)).filter(Boolean);
}

/** 下载器按 id 取真实路径（只在后端内部使用，绝不下发给渲染层） */
function pathOf(id) {
  const it = items.find((x) => x.id === id);
  return it ? it.path : null;
}

/** 供 /api/local 流式播放：id → 真实路径（白名单式查找） */
function resolve(id) {
  const it = items.find((x) => x.id === id);
  if (!it) return null;
  try {
    if (!fs.existsSync(it.path) || !fs.statSync(it.path).isFile()) return null;
  } catch (_) { return null; }
  return { path: it.path, mime: MIME[extOf(it.path)] || 'application/octet-stream', id: it.id };
}

module.exports = {
  init, addPaths, scanDir, remove, clear, setMeta, list, resolve, pathOf,
  isAudio, isEncrypted, isImportable,
};
