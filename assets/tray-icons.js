'use strict';
// 托盘菜单图标：运行时用 zlib 现编 16×16 单色 PNG，不落地任何二进制资源。
//
// 为什么不用 emoji / 几何字符：
//   1. Windows 托盘菜单按系统 UI 字体渲染，emoji 会变成彩色表情（和菜单风格割裂），
//      部分精简字体下还会掉成「豆腐块」；
//   2. ▶ / ⏸ / ⏭ 在各字体里 advance width 不一致，菜单项右侧的快捷键提示会左右抖动，
//      而 PNG 图标是固定 16×16 占位，整列天然对齐。
//
// 实现：几何命中测试画 4× 超采样遮罩再降采样，得到带抗锯齿的 alpha 通道；
// 颜色交给调用方（深色菜单给浅色图标，浅色菜单给深色图标）。
const zlib = require('zlib');

const DESIGN = 16;   // 设计稿坐标：所有字形都按 16×16 描述
const SS = 4;        // 每像素 4×4 超采样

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

// ---- 几何命中测试（入参都是设计稿坐标）----
// 点到线段距离：用来画斜线、箭头杆这类非轴向笔画
function segDist(x, y, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const wx = x - ax, wy = y - ay;
  const len2 = vx * vx + vy * vy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2));
  const dx = x - (ax + vx * t), dy = y - (ay + vy * t);
  return Math.sqrt(dx * dx + dy * dy);
}

function inStroke(x, y, ax, ay, bx, by, w) {
  return segDist(x, y, ax, ay, bx, by) <= w / 2;
}

function inRect(x, y, x0, y0, x1, y1) {
  return x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

function inCircle(x, y, cx, cy, r) {
  const dx = x - cx, dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

// 重心坐标判三角形内部（三个叉积同号）
function inTriangle(x, y, ax, ay, bx, by, cx, cy) {
  const d1 = (x - bx) * (ay - by) - (ax - bx) * (y - by);
  const d2 = (x - cx) * (by - cy) - (bx - cx) * (y - cy);
  const d3 = (x - ax) * (cy - ay) - (cx - ax) * (y - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function inRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const rr = Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2);
  const cx = Math.min(Math.max(x, x0 + rr), x1 - rr);
  const cy = Math.min(Math.max(y, y0 + rr), y1 - rr);
  const dx = x - cx, dy = y - cy;
  return dx * dx + dy * dy <= rr * rr;
}

// 圆角矩形描边：外矩形内、且不在内缩后的矩形里
function inRoundRectRing(x, y, x0, y0, x1, y1, r, w) {
  if (!inRoundRect(x, y, x0, y0, x1, y1, r)) return false;
  return !inRoundRect(x, y, x0 + w, y0 + w, x1 - w, y1 - w, Math.max(0, r - w));
}

// 椭圆环（眼睛轮廓）：按归一化半径近似等宽
function inEllipseRing(x, y, cx, cy, rx, ry, w) {
  const d = Math.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2);
  const band = w / 2 / Math.min(rx, ry);
  return Math.abs(d - 1) <= band;
}

// ---- 字形表 ----
// 每个字形是一个 (x, y) => boolean 的覆盖判定，坐标域 0..16。
const GLYPHS = {
  play(x, y) {
    return inTriangle(x, y, 5.1, 2.7, 13.1, 8, 5.1, 13.3);
  },

  pause(x, y) {
    return inRoundRect(x, y, 4.3, 2.7, 6.9, 13.3, 0.7)
      || inRoundRect(x, y, 9.1, 2.7, 11.7, 13.3, 0.7);
  },

  next(x, y) {
    return inTriangle(x, y, 3.1, 2.7, 10.5, 8, 3.1, 13.3)
      || inRoundRect(x, y, 11.3, 2.7, 13.2, 13.3, 0.55);
  },

  prev(x, y) {
    return inTriangle(x, y, 12.9, 2.7, 5.5, 8, 12.9, 13.3)
      || inRoundRect(x, y, 2.8, 2.7, 4.7, 13.3, 0.55);
  },

  eye(x, y) {
    return inEllipseRing(x, y, 8, 8, 6.6, 4.1, 1.5) || inCircle(x, y, 8, 8, 2.0);
  },

  // 眼睛 + 斜杠：先按 1.45 半径清出缝隙，再在缝里重画 1.4 宽的斜杠，
  // 否则 16px 下斜杠会和眼眶/瞳孔糊成一坨（实测会看成一个破碎的椭圆）。
  eyeOff(x, y) {
    const d = segDist(x, y, 3.6, 12.6, 12.4, 3.4);
    if (d <= 1.45) return d <= 0.7;
    return inEllipseRing(x, y, 8, 8, 6.5, 4.0, 1.4) || inCircle(x, y, 8, 8, 1.9);
  },

  // 迷你模式：外窗口轮廓 + 内嵌小窗（画中画）。内窗与边框至少留 1.1 的间隙，
  // 贴着边框画会让 16px 下右下角糊成一个实心块（实测如此）。
  mini(x, y) {
    return inRoundRectRing(x, y, 2.2, 3.4, 13.8, 12.6, 1.8, 1.3)
      || inRoundRect(x, y, 6.8, 6.9, 11.0, 10.2, 1.0);
  },

  // 退出：门框（左竖 + 上下短边）+ 向右穿出的箭头
  quit(x, y) {
    return inRect(x, y, 3.2, 2.6, 4.6, 13.4)
      || inRect(x, y, 3.2, 2.6, 7.4, 3.95)
      || inRect(x, y, 3.2, 12.05, 7.4, 13.4)
      || inStroke(x, y, 7.6, 8, 12.4, 8, 1.5)
      || inTriangle(x, y, 11.1, 5.5, 14.0, 8, 11.1, 10.5);
  },

  // 音符：符头 + 符干 + 旗，托盘菜单顶部用来标当前曲目
  note(x, y) {
    const head = inCircle(x, y, 7.1, 12.2, 2.6);
    const stem = inRect(x, y, 9.0, 3.1, 10.4, 12.2);
    const flag = inTriangle(x, y, 10.4, 3.1, 13.5, 4.3, 13.5, 6.9)
      || inTriangle(x, y, 10.4, 3.1, 13.5, 6.9, 10.4, 5.6);
    return head || stem || flag;
  },
};

const NAMES = Object.keys(GLYPHS);

function hexToRgb(color) {
  const s = String(color || '#ffffff').replace('#', '');
  const full = s.length === 3 ? s.split('').map((c) => c + c).join('') : s;
  const n = parseInt(full.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// 渲染成裸 RGBA 像素（预览/测试用，也是 PNG 编码的唯一来源）
function renderRgba(name, opts) {
  const glyph = GLYPHS[name] || GLYPHS.note;
  const options = opts || {};
  const size = Math.max(8, Math.round(options.size || 32));
  const [r, g, b] = hexToRgb(options.color);
  const k = DESIGN / size;          // 输出像素 → 设计稿坐标
  const step = 1 / SS;              // 超采样步长（输出像素）
  const data = Buffer.alloc(size * size * 4);
  const total = SS * SS;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < SS; sy++) {
        const dy = (py + (sy + 0.5) * step) * k;
        for (let sx = 0; sx < SS; sx++) {
          const dx = (px + (sx + 0.5) * step) * k;
          if (glyph(dx, dy)) hits++;
        }
      }
      const p = (py * size + px) * 4;
      data[p] = r; data[p + 1] = g; data[p + 2] = b;
      data[p + 3] = Math.round((hits / total) * 255);
    }
  }
  return { size, data };
}

// 渲染单色图标 PNG：size 为输出像素边长（默认 32，配合 scaleFactor=2 得到 16 DIP 的清晰位图）
function buildIconPng(name, opts) {
  const { size, data } = renderRgba(name, opts);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;      // bit depth
  ihdr[9] = 6;      // color type: RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  // 每行前置一个 filter 字节（0 = none）
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const off = y * (size * 4 + 1);
    raw[off] = 0;
    data.copy(raw, off + 1, y * size * 4, (y + 1) * size * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { buildIconPng, renderRgba, NAMES };
