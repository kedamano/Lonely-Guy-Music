// 交叉淡变纯函数：曲线求值、时长归一、窗口与进度
// 只做数学，不碰 AudioContext / DOM，便于 node 单测

export const CURVES = ['equalPower', 'linear', 'sCurve'];
export const MIN_FADE = 0.25;
export const MAX_FADE = 12;

function clamp01(t) {
  if (!Number.isFinite(t)) return t === Infinity ? 1 : 0;
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

// sCurve 只改变进度推进速度，最终仍按等功率求值，保证功率守恒
function shape(t, curve) {
  if (curve === 'linear') return t;
  if (curve === 'sCurve') return t * t * (3 - 2 * t);
  return t;
}

export function curveGains(t, curve) {
  const name = CURVES.includes(curve) ? curve : 'equalPower';
  const angle = (shape(clamp01(t), name) * Math.PI) / 2;
  return { out: Math.cos(angle), in: Math.sin(angle) };
}

export function normalizeFade(sec, duration) {
  if (!Number.isFinite(sec) || sec <= 0) return 0;
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  return Math.min(MAX_FADE, Math.max(MIN_FADE, sec), duration / 2);
}

export function fadeWindow(duration, fadeSec) {
  const length = normalizeFade(fadeSec, duration);
  if (!length) return { start: 0, end: 0, length: 0 };
  return { start: duration - length, end: duration, length };
}

export function fadeProgress(cur, win) {
  if (!win || !(win.length > 0)) return 1;
  if (!Number.isFinite(cur) || cur <= win.start) return 0;
  if (cur >= win.end) return 1;
  return (cur - win.start) / win.length;
}

export function shouldStartFade(cur, win, lead) {
  if (!win || !(win.length > 0)) return false;
  if (!Number.isFinite(cur)) return false;
  return cur >= win.start - Math.max(0, Number(lead) || 0);
}

// Float32Array 交替写 out/in，可直接喂给 setValueCurveAtTime
export function curveTable(curve, points) {
  const n = Math.max(2, Math.floor(Number(points) || 2));
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const g = curveGains(i / (n - 1), curve);
    out[i * 2] = g.out;
    out[i * 2 + 1] = g.in;
  }
  return out;
}
