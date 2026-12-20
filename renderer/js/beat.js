// 节拍分析纯函数：能量包络、起音检测、BPM 估计与拍点网格
// 不依赖 DOM / AudioContext，可直接在 node 中回归测试

function finiteNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function energyEnvelope(samples, sampleRate, hopSec, frameSec = hopSec) {
  const rate = finiteNumber(sampleRate);
  const hop = finiteNumber(hopSec);
  const frame = finiteNumber(frameSec, hop);
  if (!samples || !samples.length || rate <= 0 || hop <= 0 || frame <= 0) return new Float32Array(0);

  const hopSamples = Math.max(1, Math.round(rate * hop));
  const frameSamples = Math.max(1, Math.round(rate * frame));
  const count = samples.length < frameSamples
    ? 1
    : Math.max(1, Math.floor((samples.length - frameSamples) / hopSamples) + 1);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const start = i * hopSamples;
    const end = Math.min(samples.length, start + frameSamples);
    let sum = 0;
    let n = 0;
    for (let j = start; j < end; j++) {
      const v = finiteNumber(samples[j]);
      sum += v * v;
      n++;
    }
    out[i] = n ? Math.sqrt(sum / n) : 0;
  }
  return out;
}

export function onsetStrength(envelope) {
  if (!envelope || !envelope.length) return new Float32Array(0);
  const out = new Float32Array(envelope.length);
  for (let i = 1; i < envelope.length; i++) {
    const prev = finiteNumber(envelope[i - 1]);
    const cur = finiteNumber(envelope[i]);
    out[i] = Math.max(0, cur - prev);
  }
  return out;
}

export function detectOnsets(strength, hopSec, opts = {}) {
  if (!strength || !strength.length) return [];
  const hop = finiteNumber(hopSec);
  if (hop <= 0) return [];
  const k = Math.max(0, finiteNumber(opts.k, 1.4));
  const minGap = Math.max(0, finiteNumber(opts.minGap, 0.12));
  const radius = Math.max(1, Math.floor(finiteNumber(opts.window, 8)));
  const candidates = [];

  for (let i = 1; i < strength.length; i++) {
    const v = finiteNumber(strength[i]);
    if (v <= 0) continue;
    const from = Math.max(0, i - radius);
    const to = Math.min(strength.length, i + radius + 1);
    let sum = 0;
    let sumSq = 0;
    let n = 0;
    for (let j = from; j < to; j++) {
      const x = finiteNumber(strength[j]);
      sum += x;
      sumSq += x * x;
      n++;
    }
    const mean = n ? sum / n : 0;
    const variance = n ? Math.max(0, sumSq / n - mean * mean) : 0;
    const threshold = mean + k * Math.sqrt(variance);
    const left = i > 0 ? finiteNumber(strength[i - 1]) : -Infinity;
    const right = i + 1 < strength.length ? finiteNumber(strength[i + 1]) : -Infinity;
    if (v >= threshold && v >= left && v > right) candidates.push({ i, v });
  }

  if (!candidates.length) return [];
  candidates.sort((a, b) => b.v - a.v);
  const picked = [];
  for (const candidate of candidates) {
    const time = candidate.i * hop;
    if (picked.every((p) => Math.abs(p.i * hop - time) >= minGap)) picked.push(candidate);
  }
  return picked.map((p) => p.i * hop).sort((a, b) => a - b);
}

export function estimateBpm(onsets, duration) {
  if (!Array.isArray(onsets) || onsets.length < 4) return { bpm: 0, confidence: 0 };
  const times = onsets
    .map((value) => finiteNumber(value, NaN))
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);
  if (times.length < 4) return { bpm: 0, confidence: 0 };

  const candidates = [];
  for (let i = 1; i < times.length; i++) {
    let interval = times[i] - times[i - 1];
    if (!(interval > 0)) continue;
    let bpm = 60 / interval;
    while (bpm > 200) bpm /= 2;
    while (bpm < 60) bpm *= 2;
    if (bpm >= 60 && bpm <= 200) candidates.push(bpm);
  }
  if (!candidates.length) return { bpm: 0, confidence: 0 };

  const bpm = median(candidates);
  const tolerance = bpm * 0.08;
  const close = candidates.filter((value) => Math.abs(value - bpm) <= tolerance).length;
  return {
    bpm: Math.round(bpm * 10) / 10,
    confidence: close / candidates.length,
  };
}

export function beatGrid(anchor, bpm, duration) {
  const a = finiteNumber(anchor, NaN);
  const b = finiteNumber(bpm);
  const d = finiteNumber(duration, NaN);
  if (!Number.isFinite(a) || !Number.isFinite(d) || b <= 0 || d <= 0) return [];

  const period = 60 / b;
  if (!(period > 0) || !Number.isFinite(period)) return [];
  let value = a;
  if (value < 0) value += Math.ceil(-value / period) * period;
  if (value > d) return [];

  const out = [];
  const maxPoints = 20000;
  while (value <= d + 1e-9 && out.length < maxPoints) {
    out.push(value);
    value += period;
  }
  return out;
}

export function nearestBeat(cur, grid) {
  if (!Array.isArray(grid) || !grid.length) return null;
  const target = finiteNumber(cur, NaN);
  if (!Number.isFinite(target)) return null;
  let lo = 0;
  let hi = grid.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (grid[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  const right = grid[lo];
  const left = lo > 0 ? grid[lo - 1] : null;
  if (left == null) return right;
  return Math.abs(left - target) <= Math.abs(right - target) ? left : right;
}
