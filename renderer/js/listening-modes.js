// 听歌模式：在「音效场景 + 用户手动参数」之上再叠一层轻量增量。
// 这里只做纯函数，不碰 AudioContext：切换模式不会重建音频链，也不会打断播放。
// 三条约束：
//   1. modeParams 以用户当前参数为底做增量，绝不覆盖 fxWidth / fxReverb 这类手动值；
//   2. 所有输出夹在安全范围内，避免某个模式把增益推到削波；
//   3. pulse 由节拍驱动，关闭动画或系统减少动态时恒为 0（静态光晕仍保留）。

export const MODES = {
  off: { label: '关闭', icon: null, bass: 0, width: 0, pulse: 0, glow: 0 },
  relax: { label: '舒缓', icon: 'i-moon', bass: 0.8, width: -0.1, pulse: 0.15, glow: 0.25 },
  focus: { label: '专注', icon: 'i-focus', bass: -0.6, width: 0, pulse: 0, glow: 0.1 },
  drive: { label: '驾驶', icon: 'i-road', bass: 1.2, width: 0.15, pulse: 0.35, glow: 0.3 },
  pulse: { label: '律动', icon: 'i-heartbeat', bass: 1.5, width: 0.2, pulse: 0.8, glow: 0.45 },
};

export const MODE_KEYS = Object.keys(MODES);

// 低音增益的安全区间（dB）。场景预设本身最高 4.5dB，模式增量再叠也不能顶到削波。
export const BASS_RANGE = [-6, 6];
export const WIDTH_RANGE = [0, 2];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
export const clamp01 = (v) => clamp(num(v, 0), 0, 1);

/** 未知模式一律回落到 off，避免坏配置把音频链留在半开状态 */
export function resolveMode(modeKey) {
  return MODES[modeKey] || MODES.off;
}

/**
 * 把模式性格叠到用户当前参数上。
 * base: { bass, width }，默认取中性值；返回新对象，不修改入参。
 */
export function modeParams(modeKey, energy, base = {}) {
  const mode = resolveMode(modeKey);
  const e = clamp01(energy);
  const b = base && typeof base === 'object' ? base : {};
  const bass0 = num(b.bass, 0);
  const width0 = num(b.width, 1);
  // 能量越大模式越明显：静音/前奏只保留 60% 的性格，避免一进来就过冲
  const k = 0.6 + 0.4 * e;
  return {
    bass: clamp(bass0 + mode.bass * k, BASS_RANGE[0], BASS_RANGE[1]),
    width: clamp(width0 + mode.width * k, WIDTH_RANGE[0], WIDTH_RANGE[1]),
    pulse: mode.pulse > 0 ? clamp01(mode.pulse * (0.5 + 0.5 * e)) : 0,
    glow: mode.glow > 0 ? clamp01(mode.glow * (0.6 + 0.4 * e)) : 0,
  };
}

/**
 * 节拍脉冲：拍点最强，拍间按二次曲线衰减。
 * beat: { bpm, anchor }（anchor 为第一拍的时间戳，秒）。
 * opts.reducedMotion / opts.anim === 'off' 时返回 0。
 */
export function pulseAt(time, beat, energy, opts = {}) {
  if (!opts || opts.reducedMotion || opts.anim === 'off') return 0;
  const bpm = num(beat && beat.bpm, 0);
  if (!(bpm > 0)) return 0;
  const period = 60 / bpm;
  if (!Number.isFinite(period) || period <= 0) return 0;
  const t = num(time, 0);
  const anchor = num(beat && beat.anchor, 0);
  const phase = (((t - anchor) % period) + period) % period;
  const shape = Math.pow(1 - phase / period, 2);
  const amp = 0.35 + 0.65 * clamp01(energy);
  return clamp01(shape * amp);
}

/** 纯逻辑版本：便于单测注入 env */
export function motionAllowed(env = {}) {
  const e = env && typeof env === 'object' ? env : {};
  return e.anim !== 'off' && !e.reduce;
}

/** 读当前运行环境是否允许动效（data-anim="off" 或系统减少动态） */
export function currentMotion(
  doc = typeof document === 'undefined' ? null : document,
  win = typeof window === 'undefined' ? null : window,
) {
  let anim = '';
  try { anim = doc?.documentElement?.dataset?.anim || ''; } catch (_) { anim = ''; }
  let reduce = false;
  try {
    reduce = !!(win && typeof win.matchMedia === 'function'
      && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (_) { reduce = false; }
  return motionAllowed({ anim, reduce });
}

/** 切换到下一个模式（迷你窗徽标点击用），off 也参与轮换 */
export function nextMode(modeKey) {
  const i = MODE_KEYS.indexOf(modeKey);
  return MODE_KEYS[(i + 1) % MODE_KEYS.length];
}
