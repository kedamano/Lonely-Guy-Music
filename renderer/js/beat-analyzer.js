// 节拍分析编排：缓存 → Range 拉流 → 离线解码/降采样 → beat.js
import { energyEnvelope, onsetStrength, detectOnsets, estimateBpm } from './beat.js';
import { makeKey, readBeat, writeBeat } from './beat-cache.js';

const TARGET_RATE = 8000;
const FRAME_SIZE = 1024;
const HOP_SIZE = 256;
const MAX_SECONDS = 180;
const MAX_BYTES = 4 * 1024 * 1024;
const inflight = new Map();
const memory = new Map();

function trackIds(track) {
  const platform = track?.platform || track?.source || 'wy';
  const id = track?.id ?? track?.songmid ?? track?.url ?? '';
  return { platform: String(platform), id: String(id) };
}

export function beatKeyFor(track) {
  const ids = trackIds(track);
  return makeKey(ids.platform, ids.id);
}

export function readTrackBeat(track, now = Date.now()) {
  const key = beatKeyFor(track);
  try {
    const cached = readBeat(globalThis.localStorage, key, now);
    if (cached) memory.set(key, cached);
    return cached;
  } catch (_) {
    return memory.get(key) || null;
  }
}

export function analyzeBuffer(buffer, duration = 0) {
  if (!buffer || !buffer.length || !buffer.sampleRate) return null;
  const mono = new Float32Array(buffer.length);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const src = buffer.getChannelData(ch);
    for (let i = 0; i < src.length; i++) mono[i] += src[i] / buffer.numberOfChannels;
  }
  const hopSec = HOP_SIZE / TARGET_RATE;
  const frameSec = FRAME_SIZE / TARGET_RATE;
  const envelope = energyEnvelope(mono, TARGET_RATE, hopSec, frameSec);
  const strength = onsetStrength(envelope);
  const onsets = detectOnsets(strength, hopSec);
  const result = estimateBpm(onsets, duration || buffer.duration || 0);
  return {
    bpm: result.bpm,
    confidence: result.confidence,
    anchor: onsets[0] || 0,
    duration: Number(duration) > 0 ? Number(duration) : buffer.duration || 0,
    onsets: onsets.slice(0, 64),
  };
}

async function decodeAndAnalyze(arrayBuffer, duration, OfflineCtx) {
  if (!OfflineCtx) throw new Error('OfflineAudioContext unavailable');
  const probe = new OfflineCtx(1, 1, TARGET_RATE);
  const decoded = await probe.decodeAudioData(arrayBuffer);
  const seconds = Math.min(MAX_SECONDS, decoded.duration || 0);
  if (!(seconds > 0)) throw new Error('empty-audio');
  const frames = Math.max(1, Math.ceil(seconds * TARGET_RATE));
  const ctx = new OfflineCtx(1, frames, TARGET_RATE);
  const src = ctx.createBufferSource();
  src.buffer = decoded;
  src.connect(ctx.destination);
  src.start(0);
  const resampled = await ctx.startRendering();
  return analyzeBuffer(resampled, duration);
}

export async function analyzeTrack(track, url, opts = {}) {
  if (!track) return { ok: false, reason: 'no-track' };
  const key = beatKeyFor(track);
  const now = Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now();
  const storage = opts.storage || globalThis.localStorage;
  const cached = readBeat(storage, key, now);
  if (cached) {
    memory.set(key, cached);
    return { ok: true, data: cached, cached: true };
  }
  if (opts.enabled === false || (opts.enabled == null && globalThis.store?.get?.('beatAnalysis') === false)) {
    return { ok: false, reason: 'disabled' };
  }
  if (!url) return { ok: false, reason: 'no-url' };
  if (inflight.has(key)) return inflight.get(key);

  const task = (async () => {
    const fetchImpl = opts.fetchImpl || globalThis.fetch;
    if (typeof fetchImpl !== 'function') return { ok: false, reason: 'no-fetch' };
    try {
      const res = await fetchImpl(url, { headers: { Range: `bytes=0-${MAX_BYTES - 1}` } });
      if (!res || (!res.ok && res.status !== 206)) return { ok: false, reason: `http-${res?.status || 0}` };
      const bytes = await res.arrayBuffer();
      if (!bytes || !bytes.byteLength) return { ok: false, reason: 'empty-body' };
      const OfflineCtx = opts.OfflineCtx || globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
      const data = await decodeAndAnalyze(bytes, (Number(track.duration) || 0) / 1000, OfflineCtx);
      if (!data) return { ok: false, reason: 'no-beat-data' };
      const wrote = writeBeat(storage, key, data, now);
      if (!wrote) return { ok: true, data, cached: false, persisted: false };
      memory.set(key, { ...data, at: now });
      return { ok: true, data: { ...data, at: now }, cached: false, persisted: true };
    } catch (error) {
      const reason = error?.name === 'EncodingError' ? 'decode-failed' : (error?.message || 'analysis-failed');
      return { ok: false, reason };
    }
  })();
  inflight.set(key, task);
  try { return await task; }
  finally { inflight.delete(key); }
}
