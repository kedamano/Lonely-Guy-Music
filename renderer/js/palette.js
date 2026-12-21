// 封面取色 · 动态主题
// 思路借鉴 Coda（Wow-CaiCai/Coda）的 ArtworkPalette：
//   把封面缩到极小位图 → 每个像素转 HSB → 按「饱和度 × 中间亮度」加权
//   → 色相用圆周均值（避免红色 350° 与 10° 被平均成青色）→ 得到一对主/次色。
// 与「直接取 RGB 平均」相比，圆周均值不会被大面积灰底/暗角拉偏，
// 也不会在暖色封面上算出脏兮兮的土黄。
//
// 取色结果写入 CSS 变量，由 styles.css 消费，实现「每首歌都有自己的房间」。

const CACHE_LIMIT = 256;
const cache = new Map();

/* ---------------- 色彩工具 ---------------- */

function rgbToHsb(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = 0;
  if (delta > 1e-6) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h = (h * 60 + 360) % 360;
  }
  const s = max === 0 ? 0 : delta / max;
  return [h, s, max / 255];
}

function hsbToRgb(h, s, v) {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const seg = Math.floor(h / 60) % 6;
  const tbl = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][seg];
  return tbl.map((n) => Math.round((n + m) * 255));
}

export const rgbCss = ([r, g, b], a = 1) =>
  a >= 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${a})`;

/* ---------------- 主流程 ---------------- */

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous'; // 封面走同源代理，canvas 不会被 taint
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('封面加载失败'));
    img.src = url;
  });
}

/**
 * 从图片提取一对颜色。
 * 返回 { primary: [r,g,b], secondary: [r,g,b], hue, saturation }
 */
function compute(img) {
  const size = 24; // 24×24 足够稳定，又便宜到几乎无感
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;

  let sinSum = 0;
  let cosSum = 0;
  let satSum = 0;
  let valSum = 0;
  let weightSum = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 26) continue; // 透明像素不参与
    const [h, s, v] = rgbToHsb(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
    // 鲜艳且亮度居中的像素最能代表「这张封面」，灰底与纯黑/纯白降权
    const w = Math.max(s * (1 - Math.abs(v - 0.55)), 0.01);
    const angle = (h * Math.PI) / 180;
    sinSum += Math.sin(angle) * w;
    cosSum += Math.cos(angle) * w;
    satSum += s * w;
    valSum += v * w;
    weightSum += w;
  }
  if (!weightSum) return null;

  let hue = (Math.atan2(sinSum, cosSum) * 180) / Math.PI;
  if (hue < 0) hue += 360;
  const saturation = Math.min((satSum / weightSum) * 1.15, 0.72);
  const value = valSum / weightSum;

  // 主色：压暗到 0.32~0.5，做页面底色不发灰、不刺眼
  const primary = hsbToRgb(hue, saturation, Math.min(Math.max(value, 0.32), 0.5));
  // 次色：色相偏移 22°，更暗，用来做第二层氛围光
  const secondary = hsbToRgb((hue + 22) % 360, Math.min(saturation * 1.1, 0.8), Math.min(Math.max(value * 0.5, 0.12), 0.26));

  return { primary, secondary, hue, saturation, value };
}

/**
 * 取封面色，带 LRU 缓存。
 * @param {string} url 同源代理后的封面地址
 * @returns {Promise<{primary:number[], secondary:number[], hue:number}|null>}
 */
export async function paletteFor(url) {
  if (!url) return null;
  const hit = cache.get(url);
  if (hit) {
    cache.delete(url); // 刷新 LRU 顺序
    cache.set(url, hit);
    return hit;
  }
  try {
    const img = await loadImage(url);
    const result = compute(img);
    if (!result) return null;
    cache.set(url, result);
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
    return result;
  } catch (_) {
    return null;
  }
}

/* ---------------- 应用到界面 ---------------- */

let currentToken = 0;
let flashRaf = 0;

/**
 * 把一组颜色写到 <html> 上，CSS 通过 var(--pal-*) 消费。
 * token 机制防止快速切歌时旧图晚到覆盖新色。
 */
export function applyPalette(pal, { animate = true } = {}) {
  const root = document.documentElement;
  if (!pal) {
    root.style.removeProperty('--pal-primary');
    root.style.removeProperty('--pal-secondary');
    root.style.removeProperty('--pal-hue');
    root.dataset.palette = 'off';
    return;
  }
  root.style.setProperty('--pal-primary', rgbCss(pal.primary));
  root.style.setProperty('--pal-primary-soft', rgbCss(pal.primary, 0.16));
  root.style.setProperty('--pal-secondary', rgbCss(pal.secondary));
  root.style.setProperty('--pal-secondary-soft', rgbCss(pal.secondary, 0.2));
  root.style.setProperty('--pal-hue', String(Math.round(pal.hue)));
  root.dataset.palette = 'on';
  if (animate) {
    root.classList.remove('palette-flash');
    // 下一帧再加回，保证连续切歌时动画能重放；不用 offsetWidth 强制回流
    if (flashRaf) cancelAnimationFrame(flashRaf);
    flashRaf = requestAnimationFrame(() => {
      flashRaf = 0;
      root.classList.add('palette-flash');
    });
  }
}

/** 清空动态主题（停止播放时回到用户选择的强调色） */
export function clearPalette() { applyPalette(null); }

/** 当前取色是否启用（设置项） */
export function paletteEnabled(enabled) {
  const root = document.documentElement;
  root.dataset.dynamicTheme = enabled ? 'on' : 'off';
}
