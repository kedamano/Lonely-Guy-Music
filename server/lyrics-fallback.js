'use strict';
/**
 * 歌词兜底链。
 *
 * 「歌能播但歌词是空的」通常不是没有歌词，而是第一条链路先返回了空结果：
 *   1. LX 音源把 { lyric: '' } 当成功返回，Promise.any 直接赢下竞速
 *   2. 非网易云平台只问音源，音源没实现 lyric 就整段空掉
 *   3. 网易云接口偶发限流，前端拿到空 LRC 后缓存 10 分钟
 *
 * 因此这里按「原生 → 自定义音源 → 播放时记录的备选来源 → 严格同曲搜索」
 * 四级兜底，每一级都先用 lyrics-util 校验，空结果不算命中。
 * 只缓存有效结果；失败只做 60 秒短负缓存，用户点「重新获取歌词」可立即绕过。
 */

const ncm = require('./ncm-client');
const sourceManager = require('./source-manager');
const { getJson } = require('./platforms/http');
const { searchPlatform } = require('./platform-search');
const { decodeEntities, cleanText, similarity, mainArtist, hashKey } = require('./song-utils');
const { normalizeLyric } = require('./lyrics-util');

const CACHE_TTL = 6 * 60 * 60 * 1000;
const NEGATIVE_TTL = 60 * 1000;
const CACHE_MAX = 300;
const NATIVE_TIMEOUT_MS = 8000;
const SOURCE_TIMEOUT_MS = 12000;
const TOTAL_BUDGET_MS = 18000;
const STRICT_SCORE = 7;

const cache = new Map(); // key -> { data, exp }
const inflight = new Map();

function cacheKey({ platform, id, musicInfo, name, artist, duration }) {
  const info = musicInfo || {};
  const pid = info.songmid || info.hash || info.rid || info.MUSICRID
    || info.copyrightId || info.songId || (id == null ? '' : id);
  if (pid) return `${String(platform || '').toLowerCase()}:${String(pid)}`;
  return `q:${hashKey(`${name}|${artist}|${Math.round(Number(duration || 0) / 2000)}`)}`;
}

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.exp <= Date.now()) { cache.delete(key); return null; }
  return hit.data;
}

function cacheSet(key, data, ttl) {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, { data, exp: Date.now() + ttl });
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} 超时`)), ms);
    if (timer.unref) timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function maybeBase64(text) {
  const s = String(text || '').trim();
  if (s.length < 32 || !/^[A-Za-z0-9+/=\s]+$/.test(s) || /[.[\]:]/.test(s)) return text;
  try {
    const out = Buffer.from(s, 'base64').toString('utf8');
    if (out && !/\u0000/.test(out)) return out;
  } catch (_) { /* 不是 base64，原样返回 */ }
  return text;
}

function stamp(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
}

// ============== 平台原生歌词 ==============

async function fromNetease({ id, musicInfo }) {
  const sid = (musicInfo && (musicInfo.id || musicInfo.songId)) || id;
  if (!sid) throw new Error('缺少网易云歌曲 id');
  if (!ncm.isReady()) throw new Error('网易云接口未就绪');
  // 直接读原始响应：除了 lrc 之外还要拿 yrc/klyric（逐字）与 romalrc（罗马音）
  const j = await ncm.getJson(`/lyric?id=${encodeURIComponent(sid)}`);
  const lyric = (j && j.yrc && j.yrc.lyric)
    || (j && j.klyric && j.klyric.lyric)
    || (j && j.lrc && j.lrc.lyric)
    || '';
  const tlyric = (j && j.tlyric && j.tlyric.lyric) || '';
  const romalrc = (j && j.romalrc && j.romalrc.lyric) || '';
  if (!String(lyric).trim()) throw new Error('网易云没有返回歌词');
  return { lyric, tlyric, romalrc, source: 'wy-native' };
}

async function fromKuwo({ id, musicInfo }) {
  const info = musicInfo || {};
  const rid = String(info.rid || info.MUSICRID || '').replace(/^MUSIC_/i, '')
    || String(id || '').replace(/^kw:/i, '');
  if (!rid) throw new Error('缺少酷我歌曲 id');
  const j = await getJson(
    `https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(rid)}`,
    { mobile: true, headers: { Referer: 'https://m.kuwo.cn/' } },
  );
  const list = j && j.data && j.data.lrclist;
  if (!Array.isArray(list) || !list.length) throw new Error('酷我没有返回歌词');
  const lyric = list.map((it) => {
    const t = Number(it && it.time);
    const text = cleanText((it && (it.lineLyric || it.lyric)) || '');
    if (!Number.isFinite(t) || t < 0 || !text) return '';
    return `[${stamp(t)}]${text}`;
  }).filter(Boolean).join('\n');
  if (!lyric) throw new Error('酷我歌词为空');
  return { lyric, tlyric: '', source: 'kw-native' };
}

async function fromQQ({ id, musicInfo }) {
  const info = musicInfo || {};
  const mid = String(info.songmid || '').trim() || String(id || '').replace(/^tx:/i, '');
  if (!mid) throw new Error('缺少 QQ 歌曲 mid');
  const url = 'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg'
    + `?songmid=${encodeURIComponent(mid)}&format=json&nobase64=1&g_tk=5381`;
  const j = await getJson(url, { headers: { Referer: 'https://y.qq.com/', Origin: 'https://y.qq.com' } });
  const lyric = decodeEntities(maybeBase64(j && j.lyric));
  const tlyric = decodeEntities(maybeBase64(j && j.trans));
  if (!String(lyric).trim()) throw new Error('QQ 音乐没有返回歌词');
  return { lyric, tlyric, source: 'tx-native' };
}

async function fromKugou({ musicInfo, name, artist, duration }) {
  const info = musicInfo || {};
  let hash = String(info.hash || (info.hashes && info.hashes['128']) || '').trim();
  let durMs = Number(duration || 0) || (Number(info.interval || 0) * 1000);
  const keyword = [name, mainArtist(artist)].filter(Boolean).join(' ').trim();
  if (!keyword) throw new Error('缺少歌曲名');

  if (!hash) {
    const r = await searchPlatform('kg', keyword, 1, 10);
    const target = { name, artist, duration: durMs };
    const best = (r.list || [])
      .filter((t) => t && t.musicInfo && t.musicInfo.hash)
      .map((t) => ({ t, score: similarity(t, target) }))
      .filter((x) => x.score >= STRICT_SCORE)
      .sort((a, b) => b.score - a.score)[0];
    if (!best) throw new Error('酷狗未找到同曲');
    hash = best.t.musicInfo.hash;
    if (!durMs) durMs = Number(best.t.duration || 0);
  }

  const krcs = await getJson(
    `https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=${encodeURIComponent(keyword)}`
    + `&duration=${Math.round(durMs || 0)}&hash=${encodeURIComponent(hash)}`,
    { mobile: true, headers: { Referer: 'https://m.kugou.com/' } },
  );
  const cand = krcs && Array.isArray(krcs.candidates) ? krcs.candidates[0] : null;
  if (!cand || !cand.id || !cand.accesskey) throw new Error('酷狗歌词检索无结果');

  const dl = await getJson(
    'https://lyrics.kugou.com/download?ver=1&client=pc'
    + `&id=${encodeURIComponent(cand.id)}&accesskey=${encodeURIComponent(cand.accesskey)}&fmt=lrc&charset=utf8`,
    { mobile: true, headers: { Referer: 'https://m.kugou.com/' } },
  );
  const content = dl && dl.content;
  if (!content) throw new Error('酷狗歌词下载为空');
  const lyric = Buffer.from(String(content), 'base64').toString('utf8').replace(/^\uFEFF/, '');
  if (!lyric.trim()) throw new Error('酷狗歌词解码为空');
  return { lyric, tlyric: '', source: 'kg-native' };
}

/**
 * 按平台取原生歌词。
 * ctx: { id, musicInfo, name, artist, duration }
 */
function nativeLyric(platform, ctx) {
  switch (String(platform || '').toLowerCase()) {
    case 'wy': return fromNetease(ctx);
    case 'kw': return fromKuwo(ctx);
    case 'tx': return fromQQ(ctx);
    case 'kg': return fromKugou(ctx);
    default: return Promise.reject(new Error(`平台 ${platform || '未知'} 没有原生歌词接口`));
  }
}

/** 严格同曲候选：相似度必须达到 7（同名 + 同歌手 + 时长接近） */
function strictCandidates(list, target, limit = 5) {
  const seen = new Set();
  return (Array.isArray(list) ? list : [])
    .map((t) => ({ track: t, score: Number(t && t.matchScore != null ? t.matchScore : similarity(t, target)) }))
    .filter((x) => x.track && x.score >= STRICT_SCORE)
    .sort((a, b) => b.score - a.score)
    .filter((x) => {
      const key = `${x.track.platform}:${x.track.platformId || x.track.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit);
}

function resultOf(norm, meta) {
  return {
    lyric: norm.lyric,
    tlyric: norm.tlyric || '',
    romalrc: meta.romalrc || '',
    formatHint: norm.formatHint,
    converted: !!norm.converted,
    platform: meta.platform || '',
    source: meta.source || '',
    matched: meta.matched || null,
  };
}

/**
 * 主入口。永不抛错：全部失败时返回 { ok:false, reason, attempts }，
 * 由路由原样透出，前端据此显示「重新获取歌词」而不是无限转圈。
 */
async function resolveLyric(input = {}) {
  const platform = String(input.platform || '').toLowerCase();
  const base = {
    platform,
    id: input.id,
    musicInfo: input.musicInfo || {},
    name: cleanText(input.name || (input.musicInfo && input.musicInfo.name) || ''),
    artist: cleanText(input.artist || (input.musicInfo && input.musicInfo.singer) || ''),
    duration: Number(input.duration || 0) || 0,
  };
  const key = cacheKey(base);
  if (!input.force) {
    const hit = cacheGet(key);
    if (hit) return hit;
  }
  if (inflight.has(key)) return inflight.get(key);

  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const attempts = [];
  const used = new Set();

  const attempt = async (stage, fn, meta = {}) => {
    const label = `${stage}${meta.label ? ':' + meta.label : ''}`;
    if (used.has(label)) return null;
    used.add(label);
    const left = deadline - Date.now();
    if (left <= 300) return null;
    try {
      const raw = await withTimeout(Promise.resolve().then(fn), Math.min(meta.timeout || NATIVE_TIMEOUT_MS, left), label);
      const norm = normalizeLyric(raw, { duration: Number(meta.duration || base.duration) || 0 });
      if (!norm.lyric) {
        attempts.push({ stage: label, err: norm.reason || '无有效歌词' });
        return null;
      }
      return resultOf(norm, {
        platform: meta.platform || base.platform,
        source: (raw && raw.source) || meta.source || stage,
        matched: meta.matched || null,
        romalrc: raw && raw.romalrc,
      });
    } catch (e) {
      attempts.push({ stage: label, err: (e && e.message) || String(e) });
      return null;
    }
  };

  // 同一级内并发的多个任务，取第一个「校验通过」的结果
  const first = (tasks) => new Promise((resolve) => {
    const list = tasks.filter(Boolean);
    if (!list.length) { resolve(null); return; }
    let done = false;
    let left = list.length;
    list.forEach((p) => {
      Promise.resolve(p).then((r) => {
        if (r && !done) { done = true; resolve(r); }
      }).catch(() => {}).finally(() => {
        left--;
        if (left <= 0 && !done) { done = true; resolve(null); }
      });
    });
  });

  const task = (async () => {
    // 1) 当前平台原生 + 已启用 LX 音源，同时发起，谁先给出有效结果用谁
    const stage1 = [];
    if (platform) {
      stage1.push(attempt('native', () => nativeLyric(platform, base), { platform }));
      stage1.push(attempt('source', () => sourceManager.resolveAction({
        sourcePlatform: platform,
        action: 'lyric',
        musicInfo: base.musicInfo,
      }), { platform, timeout: SOURCE_TIMEOUT_MS, source: 'lx-source' }));
    }
    let hit = await first(stage1);

    // 2) 播放时记录的备选来源（同曲的其它平台），各自走原生接口
    if (!hit && Array.isArray(input.sources) && input.sources.length) {
      const tasks = input.sources.slice(0, 6).map((alt) => {
        if (!alt || !alt.platform) return null;
        const altCtx = {
          platform: String(alt.platform).toLowerCase(),
          id: alt.id || alt.platformId,
          musicInfo: alt.musicInfo || {},
          name: cleanText(alt.name || base.name),
          artist: cleanText(alt.artist || base.artist),
          duration: Number(alt.duration || 0) || base.duration,
        };
        return attempt('alt', () => nativeLyric(altCtx.platform, altCtx), {
          platform: altCtx.platform,
          duration: altCtx.duration,
          label: altCtx.id,
          matched: { platform: altCtx.platform, id: altCtx.id, name: altCtx.name, artist: altCtx.artist },
        });
      });
      hit = await first(tasks);
    }

    // 3) 严格同曲搜索：只有「同名 + 同歌手 + 时长接近」才拿来取歌词
    if (!hit && base.name) {
      try {
        const keyword = [base.name, mainArtist(base.artist)].filter(Boolean).join(' ').trim();
        const pools = await withTimeout(Promise.allSettled(
          ['kw', 'tx', 'kg']
            .filter((k) => k !== platform)
            .map((k) => searchPlatform(k, keyword, 1, 8)),
        ), Math.max(1000, deadline - Date.now()), '跨平台搜索');
        const merged = [];
        pools.forEach((r) => {
          if (r.status === 'fulfilled' && r.value && Array.isArray(r.value.list)) merged.push(...r.value.list);
        });
        const cands = strictCandidates(merged, base, 5);
        const tasks = cands.map(({ track }) => {
          const ctx = {
            platform: String(track.platform).toLowerCase(),
            id: track.platformId || track.id,
            musicInfo: track.musicInfo || {},
            name: track.name,
            artist: track.artist,
            duration: Number(track.duration || 0) || base.duration,
          };
          return attempt('search', () => nativeLyric(ctx.platform, ctx), {
            platform: ctx.platform,
            duration: ctx.duration,
            label: ctx.id,
            matched: { platform: ctx.platform, id: ctx.id, name: ctx.name, artist: ctx.artist },
          });
        });
        hit = await first(tasks);
      } catch (e) {
        attempts.push({ stage: 'search', err: (e && e.message) || String(e) });
      }
    }

    if (hit) {
      const out = { ok: true, ...hit, attempts };
      cacheSet(key, out, CACHE_TTL);
      return out;
    }
    const detail = attempts.slice(0, 4).map((a) => `${a.stage}（${a.err}）`).join('；');
    const out = {
      ok: false,
      lyric: '',
      tlyric: '',
      reason: detail ? `未找到可用歌词：${detail}` : '未找到可用歌词',
      attempts,
    };
    cacheSet(key, out, NEGATIVE_TTL);
    return out;
  })();

  inflight.set(key, task);
  try {
    return await task;
  } finally {
    inflight.delete(key);
  }
}

function clearCache() {
  cache.clear();
}

function cacheStats() {
  let valid = 0;
  const now = Date.now();
  for (const v of cache.values()) if (v.exp > now && v.data && v.data.lyric) valid++;
  return { entries: cache.size, valid };
}

module.exports = {
  resolveLyric,
  nativeLyric,
  strictCandidates,
  clearCache,
  cacheStats,
  STRICT_SCORE,
  __test: { cacheKey, maybeBase64, strictCandidates },
};
