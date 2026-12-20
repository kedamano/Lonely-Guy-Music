'use strict';

// 音源脚本「用户变量」声明解析与取值归一化。
// 说明：@userVariables 是孤男音乐的自有扩展，洛雪官方自定义源 API 并无此字段。
// 声明写法：脚本头部注释块内一行 `@userVariables <JSON 数组>`。

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const TYPES = new Set(['text', 'password', 'number', 'select', 'checkbox']);
const MAX_VARS = 20;
const MAX_OPTIONS = 50;
const MAX_VALUE_LEN = 500;

function clip(v, n) {
  return typeof v === 'string' ? v.slice(0, n) : '';
}

function parseUserVariables(code) {
  if (typeof code !== 'string') return [];
  const m = code.match(/@userVariables[ \t]+(.+)/);
  if (!m) return [];
  // 允许写在单行块注释里：`/* @userVariables [...] */`
  const body = m[1].trim().replace(/\*\/\s*$/, '').trim();
  let raw;
  try {
    raw = JSON.parse(body);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];

  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const key = typeof item.key === 'string' ? item.key : '';
    if (!KEY_RE.test(key) || seen.has(key)) continue;

    const type = TYPES.has(item.type) ? item.type : 'text';
    let options = [];
    if (type === 'select') {
      if (!Array.isArray(item.options)) continue;
      options = item.options
        .map((o) => {
          if (typeof o === 'string') return { value: clip(o, 80), label: clip(o, 80) };
          if (o && typeof o.value === 'string') {
            return { value: clip(o.value, 80), label: clip(o.label, 80) || clip(o.value, 80) };
          }
          return null;
        })
        .filter((o) => o && o.value)
        .slice(0, MAX_OPTIONS);
      if (!options.length) continue;
    }

    let def = item.default;
    if (type === 'checkbox') def = def === true || def === 'true';
    else if (type === 'number') {
      const n = Number(def);
      def = Number.isFinite(n) ? n : 0;
    } else def = typeof def === 'string' ? clip(def, MAX_VALUE_LEN) : '';
    if (type === 'select' && !options.some((o) => o.value === def)) def = options[0].value;

    out.push({
      key,
      label: clip(item.label, 60) || key,
      type,
      options,
      default: def,
      required: item.required === true,
      placeholder: clip(item.placeholder, 120),
      description: clip(item.description, 200),
    });
    seen.add(key);
    if (out.length >= MAX_VARS) break;
  }
  return out;
}

function normalizeValues(specs, values) {
  const src = values && typeof values === 'object' ? values : {};
  const out = {};
  for (const s of specs) {
    const has = Object.prototype.hasOwnProperty.call(src, s.key);
    const v = has ? src[s.key] : s.default;
    if (s.type === 'checkbox') { out[s.key] = v === true || v === 'true'; continue; }
    if (s.type === 'number') {
      const n = Number(v);
      out[s.key] = Number.isFinite(n) ? n : s.default;
      continue;
    }
    const text = typeof v === 'string' ? v : (v === undefined || v === null ? '' : String(v));
    if (s.type === 'select') {
      out[s.key] = s.options.some((o) => o.value === text) ? text : s.default;
      continue;
    }
    out[s.key] = clip(text, MAX_VALUE_LEN);
  }
  return out;
}

function mergeValues(specs, oldValues, incoming) {
  const old = oldValues && typeof oldValues === 'object' ? oldValues : {};
  const src = incoming && typeof incoming === 'object' ? incoming : {};
  const picked = {};
  for (const s of specs) {
    const has = Object.prototype.hasOwnProperty.call(src, s.key);
    const raw = src[s.key];
    // 密码框只写不读：留空表示「保持原值」，避免前端拿到掩码后写回空串
    if (s.type === 'password' && (!has || raw === '' || raw === null || raw === undefined)) {
      picked[s.key] = Object.prototype.hasOwnProperty.call(old, s.key) ? old[s.key] : s.default;
      continue;
    }
    picked[s.key] = has ? raw : (Object.prototype.hasOwnProperty.call(old, s.key) ? old[s.key] : s.default);
  }
  return normalizeValues(specs, picked);
}

function missingRequired(specs, values) {
  const v = values && typeof values === 'object' ? values : {};
  return specs
    .filter((s) => s.required)
    .filter((s) => {
      const x = v[s.key];
      if (s.type === 'checkbox') return false;
      return x === undefined || x === null || String(x).trim() === '';
    })
    .map((s) => s.key);
}

function maskValues(specs, values) {
  const v = values && typeof values === 'object' ? values : {};
  const out = {};
  const set = [];
  for (const s of specs) {
    const has = Object.prototype.hasOwnProperty.call(v, s.key);
    if (s.type === 'password') {
      const filled = has && String(v[s.key] ?? '') !== '';
      out[s.key] = '';
      if (filled) set.push(s.key);
      continue;
    }
    if (has) out[s.key] = v[s.key];
  }
  return { values: out, set };
}

module.exports = {
  parseUserVariables,
  normalizeValues,
  mergeValues,
  missingRequired,
  maskValues,
  KEY_RE,
  MAX_VARS,
  MAX_VALUE_LEN,
};
