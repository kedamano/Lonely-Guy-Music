'use strict';
/**
 * 自包含图标生成器：用 zlib 编码 PNG，再包成 ICO（ICO 可内嵌 PNG）。
 *
 * 图形：冷调深色圆角底 + 五根青→紫蓝渐变声波柱。
 * 所有几何都在 256 设计坐标里描述，按 4× 超采样渲染后盒式降采样，
 * 因此 16px 托盘图标也有干净的抗锯齿边缘，不依赖任何二进制素材。
 */
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const DESIGN = 256;
const SS = 4;

const BASE_TOP = [11, 15, 20];
const BASE_BOTTOM = [20, 26, 34];
const CYAN = [34, 211, 216];
const IRIS = [139, 123, 255];
const WHITE = [255, 255, 255];

// 五根声波柱：x / 高度（宽度统一 15，圆角 7.5 = 端帽半圆）
const BARS = [
  { x: 71.5, h: 56 },
  { x: 96, h: 92 },
  { x: 120.5, h: 126 },
  { x: 145, h: 78 },
  { x: 169.5, h: 48 },
];
const BAR_W = 15;
const BAR_R = BAR_W / 2;

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
function mix(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}
/** 圆角矩形有向距离场（像素单位），内部为负。 */
function sdRoundBox(px, py, halfW, halfH, r) {
  const qx = Math.abs(px) - halfW + r;
  const qy = Math.abs(py) - halfH + r;
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
}
function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (~c) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

/** 超采样渲染 → 盒式降采样，返回 straight RGBA。 */
function renderRGBA(size) {
  const W = Math.max(16, Math.round(size * SS));
  const k = W / DESIGN;
  const cx = W / 2;
  const cy = W / 2;
  const half = 125 * k;
  const radius = 56 * k;
  const rgb = new Float32Array(W * W * 3);
  const alpha = new Float32Array(W * W);

  // 底：纵向冷色渐变 + 中心青紫氛围光 + 顶部高光 + 内描边
  for (let y = 0; y < W; y++) {
    const py = y + 0.5 - cy;
    const ty = clamp01((y + 0.5) / W);
    for (let x = 0; x < W; x++) {
      const px = x + 0.5 - cx;
      const d = sdRoundBox(px, py, half, half, radius);
      const a = clamp01(0.5 - d);
      const i = y * W + x;
      alpha[i] = a;
      if (a <= 0) continue;

      let col = mix(BASE_TOP, BASE_BOTTOM, ty);
      const nx = (x + 0.5) / W - 0.5;
      const ny = ((y + 0.5) / W - 0.52) * 1.05;
      const aura = Math.max(0, 1 - Math.hypot(nx, ny) / 0.46);
      col = mix(col, mix(CYAN, IRIS, clamp01((x + 0.5) / W)), 0.13 * aura * aura);
      col = mix(col, WHITE, 0.05 * Math.max(0, 1 - ty / 0.26));
      const edge = Math.max(0, 1 - Math.abs(d) / (1.25 * k));
      col = mix(col, WHITE, 0.075 * edge);
      rgb[i * 3] = col[0];
      rgb[i * 3 + 1] = col[1];
      rgb[i * 3 + 2] = col[2];
    }
  }

  // 声波柱：先大面积低透明辉光，再实心渐变柱
  BARS.forEach((bar, idx) => {
    const barCx = bar.x * k + (BAR_W * k) / 2;
    const barCy = 128 * k;
    const hw = (BAR_W * k) / 2;
    const hh = (bar.h * k) / 2;
    const pad = 9 * k;
    const x0 = Math.max(0, Math.floor(bar.x * k - pad));
    const x1 = Math.min(W, Math.ceil((bar.x + BAR_W) * k + pad));
    const y0 = Math.max(0, Math.floor((128 - bar.h / 2) * k - pad));
    const y1 = Math.min(W, Math.ceil((128 + bar.h / 2) * k + pad));
    const tone = mix(CYAN, IRIS, idx / (BARS.length - 1));
    for (let y = y0; y < y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x < x1; x++) {
        const px = x + 0.5;
        const i = y * W + x;
        if (alpha[i] <= 0) continue;
        const dGlow = sdRoundBox(px - barCx, py - barCy, hw + pad * 0.55, hh + pad * 0.55, BAR_R * k + pad * 0.55);
        const aGlow = clamp01(0.5 - dGlow) * 0.16;
        const d = sdRoundBox(px - barCx, py - barCy, hw, hh, BAR_R * k);
        const aBar = clamp01(0.5 - d);
        const vertical = clamp01((y - y0) / Math.max(1, y1 - y0));
        const barCol = mix(mix(tone, WHITE, 0.16 * (1 - vertical)), tone, 0.35);
        let r = rgb[i * 3];
        let g = rgb[i * 3 + 1];
        let b = rgb[i * 3 + 2];
        r = r * (1 - aGlow) + tone[0] * aGlow;
        g = g * (1 - aGlow) + tone[1] * aGlow;
        b = b * (1 - aGlow) + tone[2] * aGlow;
        r = r * (1 - aBar) + barCol[0] * aBar;
        g = g * (1 - aBar) + barCol[1] * aBar;
        b = b * (1 - aBar) + barCol[2] * aBar;
        rgb[i * 3] = r;
        rgb[i * 3 + 1] = g;
        rgb[i * 3 + 2] = b;
      }
    }
  });

  // 盒式降采样（预乘 alpha，避免圆角边缘出现暗边）
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sr = 0, sg = 0, sb = 0, sa = 0;
      for (let sy = 0; sy < SS; sy++) {
        const row = (y * SS + sy) * W;
        for (let sx = 0; sx < SS; sx++) {
          const i = row + x * SS + sx;
          const a = alpha[i];
          sr += rgb[i * 3] * a;
          sg += rgb[i * 3 + 1] * a;
          sb += rgb[i * 3 + 2] * a;
          sa += a;
        }
      }
      const n = SS * SS;
      const p = (y * size + x) * 4;
      if (sa > 0) {
        out[p] = Math.round(clamp01(sr / sa / 255) * 255);
        out[p + 1] = Math.round(clamp01(sg / sa / 255) * 255);
        out[p + 2] = Math.round(clamp01(sb / sa / 255) * 255);
      }
      out[p + 3] = Math.round(clamp01(sa / n) * 255);
    }
  }
  return out;
}

// 任意尺寸渲染：几何按 256 基准等比缩放（macOS 需要 512+ 的 PNG 才能生成 icns）
function buildPng(size = 512) {
  const W = Math.max(16, Math.round(size));
  const rgba = renderRGBA(W);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(W, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc((W * 4 + 1) * W);
  for (let y = 0; y < W; y++) {
    const off = y * (W * 4 + 1);
    raw[off] = 0; // filter none
    rgba.copy(raw, off + 1, y * W * 4, (y + 1) * W * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * 多尺寸 ICO：Windows 在不同位置（任务栏 / 资源管理器 / 大图标视图）取不同尺寸，
 * 只塞一张 256 会被系统缩放出锯齿。
 */
function buildIco(entries) {
  const list = Array.isArray(entries) ? entries : [{ size: 256, png: entries }];
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(list.length, 4);
  const dirs = [];
  let offset = 6 + 16 * list.length;
  list.forEach(({ size, png }) => {
    const dir = Buffer.alloc(16);
    dir[0] = size >= 256 ? 0 : size;
    dir[1] = size >= 256 ? 0 : size;
    dir[2] = 0; dir[3] = 0;
    dir.writeUInt16LE(1, 4); dir.writeUInt16LE(32, 6);
    dir.writeUInt32LE(png.length, 8);
    dir.writeUInt32LE(offset, 12);
    offset += png.length;
    dirs.push(dir);
  });
  return Buffer.concat([header, ...dirs, ...list.map((e) => e.png)]);
}

let cache = null;
function getIconBuffers() {
  if (cache) return cache;
  const png = buildPng(512); // mac / linux 图标（electron-builder 会转 icns）
  const ico = buildIco([16, 32, 48, 64, 128, 256].map((size) => ({ size, png: buildPng(size) })));
  cache = { png, ico };
  return cache;
}
function writeIcons(dir) {
  const { png, ico } = getIconBuffers();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'icon.png'), png);
  fs.writeFileSync(path.join(dir, 'icon.ico'), ico);
}
module.exports = { getIconBuffers, writeIcons, buildPng, buildIco };
