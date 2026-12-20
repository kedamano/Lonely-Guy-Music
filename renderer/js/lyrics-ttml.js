// TTML 解析：<p begin end> 为行，内部 <span begin end> 为逐字。
// 只依赖浏览器 DOMParser；Node 下没有 DOMParser 时返回空数组，不引入 jsdom。

function parseClock(v) {
  if (v == null) return NaN;
  const s = String(v).trim();
  if (!s) return NaN;
  const colon = s.split(':');
  if (colon.length === 3) {
    const h = Number(colon[0]);
    const m = Number(colon[1]);
    const sec = parseFloat(colon[2]);
    return Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(sec)
      ? h * 3600 + m * 60 + sec
      : NaN;
  }
  if (colon.length === 2) {
    const m = Number(colon[0]);
    const sec = parseFloat(colon[1]);
    return Number.isFinite(m) && Number.isFinite(sec) ? m * 60 + sec : NaN;
  }
  const m = s.match(/^([\d.]+)\s*(ms|h|s|m|f|t)?$/i);
  if (!m) return NaN;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return NaN;
  const unit = (m[2] || 's').toLowerCase();
  if (unit === 'h') return n * 3600;
  if (unit === 'm') return n * 60;
  if (unit === 'ms') return n / 1000;
  // frame / tick 没有帧率信息，按秒处理并保持单调，避免整段塌成 0
  return n;
}

export function parseTTML(xml) {
  if (typeof xml !== 'string' || !xml.trim()) return [];
  if (typeof DOMParser === 'undefined') return [];
  let doc;
  try {
    doc = new DOMParser().parseFromString(xml, 'application/xml');
  } catch (_) {
    return [];
  }
  if (!doc || doc.getElementsByTagName('parsererror').length) return [];

  const lines = [];
  const ps = doc.getElementsByTagName('p');
  for (const p of ps) {
    const start = parseClock(p.getAttribute('begin'));
    if (!Number.isFinite(start)) continue;
    const end = parseClock(p.getAttribute('end'));
    const spans = p.getElementsByTagName('span');
    const words = [];
    let text = '';
    if (spans.length) {
      for (const sp of spans) {
        const w = (sp.textContent || '').replace(/\s+/g, ' ').trim();
        if (!w) continue;
        const ws = parseClock(sp.getAttribute('begin'));
        const we = parseClock(sp.getAttribute('end'));
        const t = Number.isFinite(ws) ? ws : start;
        const d = Number.isFinite(we) && we > t ? we - t : 0.1;
        words.push({ t, d, text: w });
        text += w;
      }
    }
    if (!text) text = (p.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const duration = Number.isFinite(end) && end > start
      ? end - start
      : Math.max(0.3, words.reduce((a, w) => a + w.d, 0) || 3);
    lines.push({ time: start, duration, text, words });
  }
  return lines.sort((a, b) => a.time - b.time);
}
