'use strict';
/**
 * TTML 逐字歌词取回。
 *
 * 不内置任何公共歌词库地址：不同库的目录结构差异很大，写死一个只会变成
 * 「默认可用、过几天全 404」。模板由用户在设置页自备，必须含 `{id}`。
 */

const CACHE_TTL = 6 * 60 * 60 * 1000;
const MAX_BYTES = 2 * 1024 * 1024;
const cache = new Map();

function buildUrl(template, { id } = {}) {
  if (typeof template !== 'string' || !template.trim()) throw new Error('TTML 模板为空');
  if (!/\{id\}/.test(template)) throw new Error('TTML 模板必须包含 {id}');
  const url = template.trim().replace(/\{id\}/g, encodeURIComponent(String(id == null ? '' : id)));
  if (!/^https?:\/\//i.test(url)) throw new Error('TTML 模板必须是 http(s) 地址');
  return url;
}

async function fetchTtml(template, opts = {}) {
  const url = buildUrl(template, opts);
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.body;

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const resp = await fetch(url, {
      signal: ctl.signal,
      redirect: 'follow',
      headers: { accept: 'application/ttml+xml, application/xml, text/xml, */*' },
    });
    if (!resp.ok) throw new Error(`TTML 请求失败：HTTP ${resp.status}`);
    const len = Number(resp.headers.get('content-length')) || 0;
    if (len > MAX_BYTES) throw new Error('TTML 超过 2MB 上限');
    const text = await resp.text();
    if (text.length > MAX_BYTES) throw new Error('TTML 超过 2MB 上限');
    if (!/<tt[\s>]/.test(text)) throw new Error('返回内容不是 TTML');
    cache.set(url, { at: Date.now(), body: text });
    while (cache.size > 200) cache.delete(cache.keys().next().value);
    return text;
  } finally {
    clearTimeout(timer);
  }
}

function clearCache() {
  cache.clear();
}

module.exports = { buildUrl, fetchTtml, clearCache, CACHE_TTL, MAX_BYTES };
