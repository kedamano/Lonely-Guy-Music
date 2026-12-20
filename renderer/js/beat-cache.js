// 节拍分析缓存：纯函数 + 注入 storage，便于 node 单测

export const BEAT_TTL = 30 * 24 * 60 * 60 * 1000;
export const BEAT_PREFIX = 'beat:v1:';
export const MAX_ONSETS = 64;

function keyAt(storage, index) {
  try {
    if (typeof storage.key === 'function') return storage.key(index);
    if (typeof storage.keys === 'function') return Array.from(storage.keys())[index] || null;
  } catch (_) { /* ignore */ }
  return null;
}

function remove(storage, key) {
  try {
    if (typeof storage.removeItem === 'function') storage.removeItem(key);
    else if (typeof storage.delete === 'function') storage.delete(key);
  } catch (_) { /* ignore */ }
}

export function makeKey(platform, id) {
  return `${BEAT_PREFIX}${String(platform || 'wy')}:${String(id ?? '')}`;
}

export function readBeat(storage, key, now = Date.now()) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  let raw;
  try { raw = storage.getItem(key); } catch (_) { return null; }
  if (!raw) return null;

  let data;
  try { data = JSON.parse(raw); } catch (_) {
    remove(storage, key);
    return null;
  }
  const at = Number(data && data.at);
  const stamp = Number(now);
  const expired = !Number.isFinite(at) || !Number.isFinite(stamp) || at > stamp || stamp - at > BEAT_TTL;
  const onsets = data && data.onsets;
  const valid = !expired
    && Number.isFinite(Number(data && data.bpm))
    && Array.isArray(onsets)
    && onsets.length > 0
    && onsets.every((value) => Number.isFinite(Number(value)));
  if (!valid) {
    remove(storage, key);
    return null;
  }

  const bpm = Number(data.bpm);
  const confidence = Number.isFinite(Number(data.confidence)) ? Math.max(0, Math.min(1, Number(data.confidence))) : 0;
  const anchor = Number.isFinite(Number(data.anchor)) ? Number(data.anchor) : Number(onsets[0]) || 0;
  const duration = Number.isFinite(Number(data.duration)) && Number(data.duration) > 0 ? Number(data.duration) : 0;
  return {
    bpm,
    confidence,
    anchor,
    duration,
    onsets: onsets.slice(0, MAX_ONSETS).map(Number),
    at,
  };
}

export function writeBeat(storage, key, data, now = Date.now()) {
  if (!storage || typeof storage.setItem !== 'function' || !data) return false;
  const stamp = Number(now);
  const bpm = Number(data.bpm);
  if (!Number.isFinite(stamp) || !Number.isFinite(bpm) || !Array.isArray(data.onsets)) return false;
  const onsets = data.onsets
    .map(Number)
    .filter((value) => Number.isFinite(value) && value >= 0)
    .slice(0, MAX_ONSETS);
  if (!onsets.length) return false;
  const payload = {
    bpm,
    confidence: Number.isFinite(Number(data.confidence)) ? Math.max(0, Math.min(1, Number(data.confidence))) : 0,
    anchor: Number.isFinite(Number(data.anchor)) ? Number(data.anchor) : onsets[0],
    duration: Number.isFinite(Number(data.duration)) ? Math.max(0, Number(data.duration)) : 0,
    onsets,
    at: stamp,
  };
  try {
    storage.setItem(key, JSON.stringify(payload));
    return true;
  } catch (_) {
    return false;
  }
}

export function pruneBeats(storage, now = Date.now()) {
  if (!storage) return 0;
  const keys = [];
  try {
    if (typeof storage.keys === 'function') {
      keys.push(...Array.from(storage.keys()));
    } else if (Number.isFinite(Number(storage.length)) && typeof storage.key === 'function') {
      for (let i = 0; i < Number(storage.length); i++) {
        const key = keyAt(storage, i);
        if (key != null) keys.push(key);
      }
    }
  } catch (_) { return 0; }

  let removed = 0;
  for (const key of keys) {
    if (!String(key).startsWith(BEAT_PREFIX)) continue;
    if (readBeat(storage, key, now) == null) removed++;
  }
  return removed;
}
