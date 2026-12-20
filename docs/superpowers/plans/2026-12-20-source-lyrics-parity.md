# 音源与歌词对齐计划（A 线 · A1–A10）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让自定义音源具备「用户变量 / 更新提醒 / 优先级」，让歌词层支持 KRC、LRCX、YRC、QRC、TTML 与逐字流光；全部逻辑可 node-only 单测。

**Architecture:** 新增 4 个纯逻辑模块（`server/source-vars.js`、`server/source-alert.js`、`server/ttml.js`、`renderer/js/lyrics-formats.js`），只由 `server/source-manager.js`、`renderer/js/lyrics.js`、`renderer/js/player.js`、`renderer/js/settings.js` 调用。每个模块配一个 `scripts/*-check.js` 门禁脚本，逻辑一律不写进 `app.js`。

**Tech Stack:** Node 24（`crypto`、`zlib`、`DecompressionStream`）、Express、原生 ESM 渲染层、现有 `scripts/check-all.js` 门禁体系。不新增运行时依赖。

---

## 前置事实（实现时不得违反）

1. `lx.userVariables` **不是洛雪官方 API**。抓取 `https://lxmusic.toside.cn/desktop/custom-source` 全文 81,654 字节，`userVariables` 零命中；官方只有 `lx.version / lx.env / lx.currentScriptInfo / lx.EVENT_NAMES / lx.on / lx.send / lx.request / lx.utils`。本项目把它定义成**自有扩展**：脚本文档块里写 `@userVariables <JSON 数组>`，文档中不得声称「兼容洛雪」。
2. `updateAlert` 官方契约：`lx.send(lx.EVENT_NAMES.updateAlert, { log, updateUrl })`。`log` 必传、字符串、**超过 1024 字符整条丢弃**（不是截断）；每次脚本运行只能生效一次。
3. 音源优先级由 `registry` 的 Map 插入顺序决定（`resolveAction` 遍历 `registry.values()`）。只改 `config.sources` 数组顺序完全无效，必须重建 registry。
4. `vm` 不是安全边界。本计划所有改动只提高利用门槛，不宣称做了沙箱隔离。

## 任务依赖

```
A1 → A2 → A3
A4 独立
A5 独立
A6 → A7 → A8 → A9
A10 收尾（依赖 A1–A9）
```

---

## A1 · `@userVariables` 解析器

**Files:** `server/source-vars.js`（新建）、`scripts/source-vars-check.js`（新建）

**接口**

```js
parseUserVariables(code)                -> VarSpec[]
normalizeValues(specs, values)          -> Record<string, any>
mergeValues(specs, oldValues, incoming) -> Record<string, any>
missingRequired(specs, values)          -> string[]
maskValues(specs, values)               -> { values, set: string[] }
```

`VarSpec = { key, label, type, options: [{ value, label }], default, required, placeholder, description }`，`type ∈ text | password | number | select | checkbox`。

**常量**

```js
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const MAX_VARS = 20;
const MAX_VALUE_LEN = 500;
const MAX_OPTIONS = 50;
```

**Step 1 · 写失败测试** `scripts/source-vars-check.js`

```js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.GUMAN_USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'guman-vars-'));

const sv = require('../server/source-vars');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

const DOC = `/**
 * @name 测试源
 * @userVariables [{"key":"token","label":"令牌","type":"password","required":true},{"key":"mode","type":"select","options":["a",{"value":"b","label":"B 模式"}],"default":"zzz"},{"key":"limit","type":"number","default":"40"},{"key":"raw","type":"checkbox"}]
 */`;

const specs = sv.parseUserVariables(DOC);
ok('解析出 4 项', specs.length === 4, `got ${specs.length}`);
ok('password 必填', specs[0].key === 'token' && specs[0].type === 'password' && specs[0].required === true);
ok('select 选项归一', specs[1].options.length === 2 && specs[1].options[0].value === 'a' && specs[1].options[1].label === 'B 模式');
ok('非法默认值回落首项', specs[1].default === 'a', `got ${specs[1].default}`);
ok('number 默认转数字', specs[2].default === 40, `got ${JSON.stringify(specs[2].default)}`);
ok('checkbox 默认 false', specs[3].default === false);

const bad = sv.parseUserVariables('/* @userVariables [{"key":"1bad"},{"key":"ok"}] */');
ok('非法 key 被丢弃', bad.length === 1 && bad[0].key === 'ok');
ok('无选项 select 整项丢弃', sv.parseUserVariables('/* @userVariables [{"key":"x","type":"select"}] */').length === 0);
ok('非数组返回空', sv.parseUserVariables('/* @userVariables {"key":"x"} */').length === 0);
ok('无标记返回空', sv.parseUserVariables('// nothing').length === 0);

const values = sv.normalizeValues(specs, { token: 'abc', mode: 'b', limit: '64', raw: 'true' });
ok('值归一', values.limit === 64 && values.raw === true && values.mode === 'b');
ok('未知 key 不进入', !('evil' in sv.normalizeValues(specs, { evil: 1 })));
ok('超长值被切成 500', sv.normalizeValues(specs, { token: 'x'.repeat(900) }).token.length === 500);

ok('缺失必填被报出', sv.missingRequired(specs, { token: '' }).includes('token'));
ok('已填必填不报', sv.missingRequired(specs, { token: 'abc' }).length === 0);

const merged = sv.mergeValues(specs, { token: 'old' }, { token: '', mode: 'b' });
ok('password 留空保留旧值', merged.token === 'old');
ok('其它字段正常写入', merged.mode === 'b');

const masked = sv.maskValues(specs, { token: 'secret' });
ok('密码不外泄', masked.values.token === '' && masked.set.includes('token'));

console.log(`\n${fail ? '✗' : '✓'} source-vars：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
```

**Step 2 · 运行确认失败**

```
node scripts/source-vars-check.js
# 期望：Cannot find module '../server/source-vars'
```

**Step 3 · 最小实现** `server/source-vars.js`

```js
'use strict';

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
  let raw;
  try {
    raw = JSON.parse(m[1].trim());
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
```

**Step 4 · 运行确认通过**

```
node scripts/source-vars-check.js
# 期望：✓ source-vars：21 通过 / 0 失败
```

**Step 5 · commit** `feat(source): 解析 @userVariables 定义块（自有扩展）`

---

## A2 · 变量持久化 + 沙箱注入 + 热重载

**Files:** `server/source-manager.js`（改）、`scripts/source-vars-check.js`（追加用例）

**为什么要先修定时器：** 现在 `makeSandbox` 把裸 `setTimeout / setInterval` 直接塞进沙箱。改一次变量就要重跑脚本，旧脚本的 `setInterval` 不会自己停，每改一次就叠一层。必须先给 record 加 `timers: Set` 并在重跑前清理。

### 改动 1 · 引入变量模块

`server/source-manager.js` 顶部 require 区追加：

```js
const varSpecs = require('./source-vars');
```

### 改动 2 · `makeSandbox` 换成可追踪定时器

把 `makeSandbox` 里的四行

```js
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
```

替换为：

```js
    setTimeout: trackTimeout(record),
    clearTimeout: (t) => {
      record.timers.delete(t);
      clearTimeout(t);
    },
    setInterval: trackInterval(record),
    clearInterval: (t) => {
      record.timers.delete(t);
      clearInterval(t);
    },
```

并在 `makeSandbox` 之前新增：

```js
function trackTimeout(record) {
  return (fn, ms, ...args) => {
    if (typeof fn !== 'function') return setTimeout(fn, ms);
    const t = setTimeout(() => {
      record.timers.delete(t);
      try {
        fn(...args);
      } catch (e) {
        console.error(`[source:${record.id}] 定时器异常:`, e && e.message);
      }
    }, ms);
    record.timers.add(t);
    return t;
  };
}

function trackInterval(record) {
  return (fn, ms, ...args) => {
    if (typeof fn !== 'function') return setInterval(fn, ms);
    const t = setInterval(() => {
      try {
        fn(...args);
      } catch (e) {
        console.error(`[source:${record.id}] 定时器异常:`, e && e.message);
      }
    }, ms);
    record.timers.add(t);
    return t;
  };
}

function disposeRecord(record) {
  if (!record || record.disposed) return;
  record.disposed = true;
  if (record.initTimer) clearTimeout(record.initTimer);
  for (const t of record.timers) {
    clearTimeout(t);
    clearInterval(t);
  }
  record.timers.clear();
  record.handlers = {};
}
```

### 改动 3 · `createLxApi` 注入 `userVariables`

在 `return {` 里、`utils: lxUtils,` 之后追加一行：

```js
    userVariables: Object.freeze({ ...record.userValues }),
```

`Object.freeze` 只防误改：脚本拿到的是一层浅拷贝，改它不会影响配置。

### 改动 4 · `handleScriptEvent` 忽略已销毁记录

函数第一行插入：

```js
  if (record.disposed) return;
```

### 改动 5 · `runScript` 接受变量并初始化字段

签名改为 `function runScript(code, meta, existingId, userValues)`，record 字面量里 `updateAlert: null,` 之后追加：

```js
    timers: new Set(),
    disposed: false,
    varSpecs: varSpecs.parseUserVariables(code),
    userValues: varSpecs.normalizeValues(
      varSpecs.parseUserVariables(code),
      userValues || {},
    ),
```

注意先 `const specs = varSpecs.parseUserVariables(code);` 再复用，别解析两次：

```js
function runScript(code, meta, existingId, userValues) {
  const id = existingId || safeId(meta.name);
  const specs = varSpecs.parseUserVariables(code);
  const record = {
    // …原有字段…
    timers: new Set(),
    disposed: false,
    varSpecs: specs,
    userValues: varSpecs.normalizeValues(specs, userValues || {}),
  };
```

### 改动 6 · `init` 与 `addSource` 传入已存变量

`init()` 里 `runScript(code, meta, entry.id)` 改为：

```js
      const record = runScript(code, meta, entry.id, entry.userVariables);
```

`addSource` 里 `const record = runScript(sourceCode, meta, id);` 改为保留旧值：

```js
  const oldEntry = config.sources.find((s) => s.id === id);
  const record = runScript(sourceCode, meta, id, oldEntry && oldEntry.userVariables);
```

`addSource` 的 entry 写入处同步持久化：

```js
  const entry = { id, filename, enabled: record.enabled, origin, userVariables: record.userValues };
```

覆盖导入时 `disposeRecord(old)` 必须在 `registry.delete(id)` 之前调用。

### 改动 7 · 新增 `setSourceVariables`

```js
async function setSourceVariables(id, values) {
  const rec = registry.get(id);
  if (!rec) throw new Error('音源不存在');
  const specs = rec.varSpecs || varSpecs.parseUserVariables(rec.code);
  const merged = varSpecs.mergeValues(specs, rec.userValues, values);
  const missing = varSpecs.missingRequired(specs, merged);
  if (missing.length) throw new Error(`必填变量未填写：${missing.join('、')}`);

  const entry = config.sources.find((s) => s.id === id);
  if (entry) entry.userVariables = merged;
  saveConfig();

  disposeRecord(rec);
  const next = runScript(rec.code, rec.meta, id, merged);
  next.filename = rec.filename;
  next.enabled = rec.enabled;
  registry.set(id, next);
  await waitInit(next);

  return getSourceSummary(next);
}
```

`registry.set(id, next)` 复用同一 key，Map 插入顺序不变，音源优先级不受影响。

### 改动 8 · `getSourceSummary` 补三个字段

```js
    userVariables: record.varSpecs || [],
    userVariableValues: mask.userVariableValues,
    userVariableSet: mask.userVariableSet,
```

函数开头先算：

```js
  const masked = varSpecs.maskValues(record.varSpecs || [], record.userValues || {});
```

`module.exports` 追加 `setSourceVariables,`；`__test` 追加 `disposeRecord,`。

### 改动 9 · 追加测试用例

在 `scripts/source-vars-check.js` 末尾 `process.exit` 之前插入：

```js
// —— A2：真实脚本热重载 ——
(async () => {
  const sm = require('../server/source-manager');
  await sm.init();

  const SCRIPT = `/**
 * @name 变量测试源
 * @userVariables [{"key":"token","type":"password","required":true},{"key":"limit","type":"number","default":10}]
 */
lx.send('inited', { status: true, sources: { kw: { name: '酷我', actions: ['musicUrl'], qualitys: ['128k'] } } });
lx.on('request', (req) => {
  if (req.action === 'musicUrl') {
    req.onSuccess({
      type: '128k',
      url: 'https://example.com/' + encodeURIComponent(lx.userVariables.token || 'none') + '/' + lx.userVariables.limit,
    });
  }
});`;

  const added = await sm.addSource({ code: SCRIPT });
  ok('A2 导入成功', added.inited === true, added.error || '');
  ok('A2 缺必填拒绝保存',
    await sm.setSourceVariables(added.id, { token: '', limit: 20 }).then(() => false, (e) => /必填/.test(e.message)));

  const saved = await sm.setSourceVariables(added.id, { token: 'tk1', limit: 25 });
  ok('A2 密码不回传', saved.userVariableValues.token === '' && saved.userVariableSet.includes('token'));
  ok('A2 number 生效', saved.userVariableValues.limit === 25);


  const url1 = await sm.resolveMusicUrl({
    sourcePlatform: 'kw',
    musicInfo: { songmid: '1', name: 'x', singer: 'y' },
    quality: '128k',
  });
  ok('A2 变量注入沙箱', String(url1.url).includes('tk1') && String(url1.url).endsWith('/25'), url1.url);

  const kept = await sm.setSourceVariables(added.id, { token: '', limit: 30 });
  const url2 = await sm.resolveMusicUrl({
    sourcePlatform: 'kw',
    musicInfo: { songmid: '1', name: 'x', singer: 'y' },
    quality: '128k',
  });
  ok('A2 空密码保留旧值', String(url2.url).includes('tk1') && String(url2.url).endsWith('/30'), url2.url);
  ok('A2 热重载后仍只有 1 个音源', sm.getSources().length === 1, `got ${sm.getSources().length}`);
  ok('A2 重载不叠加定时器', kept.id === added.id);

  sm.removeSource(added.id);

  console.log(`\n${fail ? '✗' : '✓'} source-vars：${pass} 通过 / ${fail} 失败\n`);
  process.exit(fail ? 1 : 0);
})();
```

并把原末尾的 `console.log(...)` + `process.exit(...)` 删掉（移到 IIFE 内）。

**Step 4 · 运行确认通过**

```
node scripts/source-vars-check.js
# 期望：✓ … 29 通过 / 0 失败
node scripts/check-syntax.js
# 期望：通过
```

**Step 5 · commit** `feat(source): 用户变量持久化、注入与热重载`

---

## A3 · 设置页变量表单

**Files:** `server/index.js`、`renderer/js/api.js`、`renderer/js/settings.js`、`renderer/styles.css`、`renderer/index.html`

### 服务端路由

`server/index.js` 在 `/api/sources/quality` 之后插入：

```js
app.post('/api/sources/variables', async (req, res) => {
  try {
    const { id, values } = req.body || {};
    const result = await sourceManager.setSourceVariables(id, values);
    platformAggregate.clearCache();
    res.json({ code: 0, data: result });
  } catch (e) {
    res.status(400).json({ code: 400, msg: e.message });
  }
});
```

### `api.js`

`setQuality` 之后追加：

```js
  setSourceVariables: (id, values) => post('/sources/variables', { id, values }, 30000),
```

### `settings.js` · `renderSources` 内插入表单

在 `if (s.description) card.appendChild(...)` 之后、`const actions = el('div', …)` 之前插入：

```js
      if (Array.isArray(s.userVariables) && s.userVariables.length) {
        card.appendChild(this.renderVars(s));
      }
```

### `settings.js` · 新增两个方法

```js
  renderVars(s) {
    const set = new Set(s.userVariableSet || []);
    const vals = s.userVariableValues || {};
    const box = el('div', { class: 'sourcevars' });
    box.appendChild(el('div', { class: 'sourcevars__title' }, '用户变量'));
    const inputs = {};

    s.userVariables.forEach((v) => {
      const field = el('label', { class: 'sourcevars__field' });
      field.appendChild(el('span', { class: 'sourcevars__label' }, v.label || v.key));
      let input;
      if (v.type === 'select') {
        input = el('select', { class: 'sourcevars__input' });
        v.options.forEach((o) => {
          const opt = el('option', { value: o.value }, o.label);
          input.appendChild(opt);
        });
        input.value = vals[v.key] ?? v.default;
      } else if (v.type === 'checkbox') {
        input = el('input', { type: 'checkbox', class: 'sourcevars__check' });
        input.checked = vals[v.key] === true;
      } else {
        input = el('input', {
          type: v.type === 'password' ? 'password' : (v.type === 'number' ? 'number' : 'text'),
          class: 'sourcevars__input',
          placeholder: v.type === 'password' && set.has(v.key) ? '已设置，留空则不修改' : (v.placeholder || ''),
        });
        if (v.type !== 'password') input.value = vals[v.key] ?? v.default ?? '';
      }
      inputs[v.key] = input;
      field.appendChild(input);
      if (v.description) field.appendChild(el('span', { class: 'sourcevars__hint' }, v.description));
      box.appendChild(field);
    });

    const save = el('button', { class: 'btn btn--small' }, '保存变量');
    save.addEventListener('click', () => this.onSaveVars(s, inputs));
    box.appendChild(el('div', { class: 'sourcevars__foot' }, [save]));
    return box;
  }

  async onSaveVars(s, inputs) {
    const values = {};
    s.userVariables.forEach((v) => {
      const input = inputs[v.key];
      if (!input) return;
      if (v.type === 'checkbox') values[v.key] = input.checked;
      else if (v.type === 'number') values[v.key] = Number(input.value);
      else values[v.key] = input.value;
    });
    try {
      const next = await api.setSourceVariables(s.id, values);
      const idx = this.sources.findIndex((x) => x.id === s.id);
      if (idx >= 0) this.sources[idx] = next;
      this.renderSources();
      this.onToast('变量已保存，音源已重新加载');
    } catch (e) {
      this.onToast('保存失败：' + e.message);
    }
  }
```

### `styles.css` 追加

```css
.sourcevars { margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--line); }
.sourcevars__title { font-size: 12px; color: var(--text-2); margin-bottom: 8px; }
.sourcevars__field { display: grid; gap: 4px; margin-bottom: 8px; }
.sourcevars__label { font-size: 12px; color: var(--text-2); }
.sourcevars__input {
  width: 100%; padding: 6px 10px; border-radius: 8px;
  background: var(--bg-2); border: 1px solid var(--line);
  color: var(--text-1); font-size: 13px;
}
.sourcevars__input:focus { outline: none; border-color: var(--accent); }
.sourcevars__check { width: 16px; height: 16px; accent-color: var(--accent); }
.sourcevars__hint { font-size: 11px; color: var(--text-3); }
.sourcevars__foot { display: flex; justify-content: flex-end; }
```

**Step 4 · 验证**

```
node scripts/check-syntax.js
# 期望：通过（settings.js / api.js / index.js 均可解析）
```

手动验证：导入带 `@userVariables` 的音源 → 卡片出现「用户变量」区 → 填密码保存 → 提示「已保存，音源已重新加载」→ 刷新页面密码框仍为空且提示「已设置」。

**Step 5 · commit** `feat(settings): 音源用户变量表单（密码只写不读）`

---

## A4 · `updateAlert` 校验与前端提醒

**Files:** `server/source-alert.js`（新建）、`scripts/source-alert-check.js`（新建）、`server/source-manager.js`、`renderer/js/app.js`、`renderer/js/settings.js`、`renderer/js/api.js`、`renderer/styles.css`

现状：`server/source-manager.js:573` 只有一行 `record.updateAlert = data;`，无校验、无「每次运行只一次」、无前端消费。

### `server/source-alert.js`

```js
'use strict';

const crypto = require('crypto');

const MAX_LOG = 1024;
const MAX_URL = 1024;

function normalizeUpdateAlert(data, alreadySet) {
  if (alreadySet) return null;
  if (!data || typeof data !== 'object') return null;

  const log = typeof data.log === 'string' ? data.log : '';
  if (!log.trim()) return null;
  if (log.length > MAX_LOG) return null;

  let updateUrl = '';
  if (typeof data.updateUrl === 'string' && data.updateUrl) {
    if (data.updateUrl.length > MAX_URL) return null;
    if (!/^https?:\/\//i.test(data.updateUrl)) return null;
    updateUrl = data.updateUrl;
  }
  return { log, updateUrl, receivedAt: Date.now() };
}

function alertKey(alert) {
  if (!alert || typeof alert.log !== 'string') return '';
  return crypto.createHash('md5').update(alert.log).digest('hex').slice(0, 16);
}

module.exports = { normalizeUpdateAlert, alertKey, MAX_LOG, MAX_URL };
```

关键：**`log` 超过 1024 是整条丢弃**（官方行为），不是截断。

### 测试 `scripts/source-alert-check.js`

```js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.GUMAN_USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'guman-alert-'));

const { normalizeUpdateAlert, alertKey } = require('../server/source-alert');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

const good = { log: '新版本 v2.0 已发布', updateUrl: 'https://example.com/s.js' };
const n1 = normalizeUpdateAlert(good, false);
ok('合法提醒通过', n1 && n1.log === good.log && n1.updateUrl === good.updateUrl);
ok('已有提醒时丢弃', normalizeUpdateAlert(good, true) === null);
ok('超长 log 整条丢弃', normalizeUpdateAlert({ log: 'x'.repeat(1025) }, false) === null);
ok('1024 边界保留', normalizeUpdateAlert({ log: 'x'.repeat(1024) }, false) !== null);
ok('空 log 丢弃', normalizeUpdateAlert({ log: '   ' }, false) === null);
ok('非字符串 log 丢弃', normalizeUpdateAlert({ log: 123 }, false) === null);
ok('无 updateUrl 可接受', normalizeUpdateAlert({ log: 'hi' }, false).updateUrl === '');
ok('非 http 协议丢弃', normalizeUpdateAlert({ log: 'hi', updateUrl: 'ftp://a/b' }, false) === null);
ok('超长 URL 丢弃', normalizeUpdateAlert({ log: 'hi', updateUrl: 'https://a/' + 'b'.repeat(1024) }, false) === null);
ok('非对象丢弃', normalizeUpdateAlert('hi', false) === null);
ok('相同 log 同 key', alertKey(n1) === alertKey(normalizeUpdateAlert(good, false)));
ok('不同 log 不同 key', alertKey(n1) !== alertKey(normalizeUpdateAlert({ log: 'other' }, false)));

console.log(`\n${fail ? '✗' : '✓'} source-alert：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
```

### `source-manager.js` 接线

顶部 require：`const sourceAlert = require('./source-alert');`

`handleScriptEvent` 的 `else if (name === 'updateAlert')` 分支替换为：

```js
  } else if (name === 'updateAlert') {
    const next = sourceAlert.normalizeUpdateAlert(data, !!record.updateAlert);
    if (next) {
      record.updateAlert = next;
      record.updateAlertAt = next.receivedAt;
      record.updateAlertKey = sourceAlert.alertKey(next);
    }
  }
```

`runScript` 的 record 追加 `updateAlertAt: null, updateAlertKey: '',`。

`getSourceSummary` 追加：

```js
    updateAlert: record.updateAlert,
    updateAlertAt: record.updateAlertAt || null,
    updateAlertKey: record.updateAlertKey || '',
```

（原有 `updateAlert: record.updateAlert,` 直接替换成上面三行。）

### 前端 · `app.js` 启动时提醒

`boot()` 里音源初始化之后追加：

```js
  try {
    const { list } = await api.sources();
    const ignored = JSON.parse(localStorage.getItem('guman.alertIgnored') || '[]');
    const fresh = (list || []).filter((s) => s.updateAlert && s.updateAlertKey && !ignored.includes(s.updateAlertKey));
    if (fresh.length) showUpdateAlerts(fresh);
  } catch { /* 音源不可用不影响启动 */ }
```

新增函数（放在 `boot` 之前）：

```js
function showUpdateAlerts(list) {
  const s = list[0];
  const a = s.updateAlert;
  const node = document.createElement('div');
  node.className = 'alertbar';
  node.innerHTML = `
    <div class="alertbar__body">
      <div class="alertbar__title">${s.name} 提示更新</div>
      <div class="alertbar__text"></div>
    </div>`;
  node.querySelector('.alertbar__text').textContent = a.log;

  const acts = document.createElement('div');
  acts.className = 'alertbar__acts';
  if (a.updateUrl) {
    const go = document.createElement('button');
    go.className = 'btn btn--small';
    go.textContent = '查看更新';
    go.addEventListener('click', () => window.open(a.updateUrl, '_blank', 'noopener'));
    acts.appendChild(go);
  }
  const ignore = document.createElement('button');
  ignore.className = 'btn btn--small btn--ghost';
  ignore.textContent = '忽略此版本';
  ignore.addEventListener('click', () => {
    const cur = JSON.parse(localStorage.getItem('guman.alertIgnored') || '[]');
    if (!cur.includes(s.updateAlertKey)) cur.push(s.updateAlertKey);
    localStorage.setItem('guman.alertIgnored', JSON.stringify(cur.slice(-50)));
    node.remove();
    if (list.length > 1) showUpdateAlerts(list.slice(1));
  });
  acts.appendChild(ignore);
  node.appendChild(acts);
  document.body.appendChild(node);
  setTimeout(() => node.classList.add('is-in'), 20);
}
```

注意用 `textContent` 写 `log`，不要用 `innerHTML`——音源脚本内容不可信。

### `settings.js` 卡片角标

在 `renderSources` 里 `if (s.error) meta.appendChild(...)` 之后插入：

```js
      if (s.updateAlert) {
        meta.appendChild(el('span', { class: 'sourcecard__alert' }, [icon('alert'), '有更新']));
      }
```

并在 `card.appendChild(actions)` 之后追加正文：

```js
      if (s.updateAlert) {
        const body = el('div', { class: 'sourcecard__alertbody' });
        body.appendChild(el('div', { class: 'sourcecard__alertlog', text: s.updateAlert.log }));
        if (s.updateAlert.updateUrl) {
          body.appendChild(el('button', {
            class: 'btn btn--small',
            onclick: () => window.open(s.updateAlert.updateUrl, '_blank', 'noopener'),
          }, '查看更新'));
        }
        card.appendChild(body);
      }
```

### `styles.css` 追加

```css
.alertbar {
  position: fixed; right: 20px; bottom: 92px; z-index: 60;
  width: min(360px, calc(100vw - 40px));
  display: grid; gap: 10px;
  padding: 14px 16px; border-radius: 14px;
  background: var(--bg-2); border: 1px solid var(--line);
  box-shadow: 0 18px 44px rgba(0, 0, 0, .38);
  opacity: 0; transform: translateY(10px);
  transition: opacity .24s ease, transform .24s ease;
}
.alertbar.is-in { opacity: 1; transform: none; }
.alertbar__title { font-size: 13px; font-weight: 600; margin-bottom: 6px; }
.alertbar__text { font-size: 12px; color: var(--text-2); line-height: 1.6; word-break: break-word; }
.alertbar__acts { display: flex; gap: 8px; justify-content: flex-end; }
.sourcecard__alert {
  display: inline-flex; align-items: center; gap: 4px;
  color: var(--accent); font-size: 11px;
}
.sourcecard__alertbody {
  margin-top: 10px; padding: 10px 12px; border-radius: 10px;
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  display: grid; gap: 8px;
}
.sourcecard__alertlog { font-size: 12px; line-height: 1.6; white-space: pre-wrap; }
```

**验证**

```
node scripts/source-alert-check.js
# 期望：✓ source-alert：12 通过 / 0 失败
node scripts/check-syntax.js
```

**commit** `feat(source): updateAlert 校验、一次生效与前端提醒`

---

## A5 · 音源排序 / 优先级

**Files:** `server/source-manager.js`、`server/index.js`、`renderer/js/api.js`、`renderer/js/settings.js`、`renderer/index.html`、`scripts/source-order-check.js`（新建）

**核心：** `resolveAction` 遍历 `registry.values()`，所以必须同时改 `config.sources` 顺序**并**按新顺序重建 Map。

### `source-manager.js`

```js
function reorderSources(ids) {
  if (!Array.isArray(ids)) throw new Error('排序参数必须是数组');
  const cur = Array.from(registry.keys());
  if (ids.length !== cur.length) throw new Error('排序数量与已加载音源不一致');
  if (new Set(ids).size !== ids.length) throw new Error('排序列表存在重复项');
  if (!ids.every((id) => registry.has(id))) throw new Error('排序列表包含未知音源');


  const byId = new Map(config.sources.map((s) => [s.id, s]));
  const ordered = ids.map((id) => byId.get(id)).filter(Boolean);
  // 配置文件里可能存在已删除但未清理的条目，保留在末尾以免丢数据
  for (const entry of config.sources) {
    if (!ids.includes(entry.id)) ordered.push(entry);
  }
  config.sources = ordered;
  saveConfig();

  const rebuilt = new Map();
  for (const id of ids) rebuilt.set(id, registry.get(id));
  registry.clear();
  for (const [id, rec] of rebuilt) registry.set(id, rec);

  return { order: Array.from(registry.keys()) };
}
```

导出 `reorderSources,`。

### 路由 + api

```js
app.post('/api/sources/reorder', async (req, res) => {
  try {
    const { ids } = req.body || {};
    const result = sourceManager.reorderSources(ids);
    platformAggregate.clearCache();
    res.json({ code: 0, data: result });
  } catch (e) {
    res.status(400).json({ code: 400, msg: e.message });
  }
});
```

```js
  reorderSources: (ids) => post('/sources/reorder', { ids }),
```

### 测试 `scripts/source-order-check.js`

```js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.GUMAN_USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'guman-order-'));

const sm = require('../server/source-manager');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

function script(name, tag) {
  return `/**
 * @name ${name}
 */
lx.send('inited', { status: true, sources: { kw: { name: '${name}', actions: ['musicUrl'], qualitys: ['128k'] } } });
lx.on('request', (req) => {
  if (req.action === 'musicUrl') req.onSuccess({ type: '128k', url: 'https://example.com/${tag}' });
});`;
}

(async () => {
  await sm.init();
  const a = await sm.addSource({ code: script('源甲', 'a') });
  const b = await sm.addSource({ code: script('源乙', 'b') });
  ok('两个音源就绪', a.inited && b.inited);

  const first = await sm.resolveMusicUrl({
    sourcePlatform: 'kw',
    musicInfo: { songmid: '1', name: 'x', singer: 'y' },
    quality: '128k',
  });
  ok('默认按导入顺序命中', String(first.url).endsWith('/a'), first.url);

  sm.reorderSources([b.id, a.id]);
  const after = await sm.resolveMusicUrl({
    sourcePlatform: 'kw',
    musicInfo: { songmid: '1', name: 'x', singer: 'y' },
    quality: '128k',
  });
  ok('排序后命中新顺序', String(after.url).endsWith('/b'), after.url);

  ok('持久化到配置', sm.getConfig().sources[0].id === b.id, JSON.stringify(sm.getConfig().sources.map((s) => s.id)));
  ok('数量不符被拒', (() => { try { sm.reorderSources([a.id]); return false; } catch { return true; } })());
  ok('重复项被拒', (() => { try { sm.reorderSources([a.id, a.id]); return false; } catch { return true; } })());
  ok('未知 id 被拒', (() => { try { sm.reorderSources([a.id, 'nope']); return false; } catch { return true; } })());
  ok('非数组被拒', (() => { try { sm.reorderSources('x'); return false; } catch { return true; } })());

  sm.removeSource(a.id);
  sm.removeSource(b.id);

  console.log(`\n${fail ? '✗' : '✓'} source-order：${pass} 通过 / ${fail} 失败\n`);
  process.exit(fail ? 1 : 0);
})();
```

### `settings.js` 上移 / 下移

`renderSources` 的 `const head = el('div', { class: 'sourcecard__head' });` 之后、`head.appendChild(el('div', { class: 'sourcecard__name' }, s.name));` 换成带序号与按钮的版本：

```js
      const idx = this.sources.findIndex((x) => x.id === s.id);
      const titleRow = el('div', { class: 'sourcecard__titlerow' });
      titleRow.appendChild(el('span', { class: 'sourcecard__rank' }, String(idx + 1)));
      titleRow.appendChild(el('div', { class: 'sourcecard__name' }, s.name));
      const movers = el('div', { class: 'sourcecard__movers' });
      movers.appendChild(el('button', {
        class: 'iconbtn iconbtn--xs', title: '上移', 'aria-label': '上移',
        disabled: idx === 0,
        onclick: () => this.moveSource(idx, -1),
      }, icon('chevron-up')));
      movers.appendChild(el('button', {
        class: 'iconbtn iconbtn--xs', title: '下移', 'aria-label': '下移',
        disabled: idx === this.sources.length - 1,
        onclick: () => this.moveSource(idx, 1),
      }, icon('chevron-down')));
      titleRow.appendChild(movers);
      head.appendChild(titleRow);
```

新增方法（乐观更新 + 失败回滚）：

```js
  async moveSource(index, delta) {
    const next = index + delta;
    if (next < 0 || next >= this.sources.length) return;
    const before = this.sources.slice();
    const arr = this.sources.slice();
    const [moved] = arr.splice(index, 1);
    arr.splice(next, 0, moved);
    this.sources = arr;
    this.renderSources();
    try {
      await api.reorderSources(arr.map((s) => s.id));
    } catch (e) {
      this.sources = before;
      this.renderSources();
      this.onToast('排序失败：' + e.message);
    }
  }
```

### 新图标 `i-chevron-up`

`renderer/index.html` 里 `i-chevron-down` 的 `<symbol>` 之前插入：

```html
    <symbol id="i-chevron-up" viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></symbol>
```

**验证**

```
node scripts/source-order-check.js
# 期望：✓ source-order：8 通过 / 0 失败
node scripts/check-syntax.js
```

**commit** `feat(source): 音源优先级排序（同步配置并重建 registry）`

---

## A6 · KRC / LRCX / YRC / QRC 解码器

**Files:** `renderer/js/lyrics-formats.js`（新建）、`scripts/lyrics-formats-check.js`（新建）

**统一行模型**（渲染层唯一契约）：

```js
{ time: 秒, duration: 秒, text: '整行文本', trans?: '译文', words: [{ t: 绝对秒, d: 时长秒, text: '字' }] }
```

`words` 为空数组表示该行没有逐字信息，渲染层退回整行高亮。

**LRCX 变换（照抄 bodian `lrcx`，酷我，可验证）**

```js
const tag = content.match(/\[kuwo:([0-7]+)(?:\]\[.*)?\]/);
const factors = tag ? parseInt(tag[1], 8) : 11;
const startFactor = Math.trunc(factors / 10);
const durationFactor = factors % 10;
```

`<l,r>` 里的 `l/r` 是「起始/结束」的加密值，除以因子还原成毫秒。

### 测试 `scripts/lyrics-formats-check.js`

```js
'use strict';

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

(async () => {
  // 被测文件是 ESM（浏览器与 node 共用一份），必须动态 import
  const f = await import('../renderer/js/lyrics-formats.js');

  // —— KRC：base64 → XOR 0x40 → 去 krc1 头 → deflate ——
  const krcBody = '[1000,500]<0,200,0>你<200,300,0>好';
  const krcPlain = 'krc1' + krcBody;
  const bytes = Buffer.from(krcPlain, 'utf8').map((b) => b ^ 0x40);
  const deflated = require('zlib').deflateSync(Buffer.from(bytes));
  const b64 = deflated.toString('base64');

  const decoded = await f.decodeKRC(b64);
  ok('KRC 解压成功', decoded === krcBody, JSON.stringify(decoded));
  ok('KRC 坏数据返回空', (await f.decodeKRC('!!!notbase64!!!')) === '');

  const krcLines = f.parseKRC(krcBody);
  ok('KRC 解析 1 行', krcLines.length === 1, `got ${krcLines.length}`);
  ok('KRC 行时间', krcLines[0].time === 1 && krcLines[0].duration === 0.5);
  ok('KRC 逐字 2 个', krcLines[0].words.length === 2);
  ok('KRC 字时间绝对化', krcLines[0].words[0].t === 1 && krcLines[0].words[1].t === 1.2);
  ok('KRC 字文本', krcLines[0].text === '你好', krcLines[0].text);
  ok('KRC 字时长', krcLines[0].words[1].d === 0.3);

  // —— LRCX ——
  const lrcx = '[00:01.00][kuwo:11]<200,400>留下[1000,500]<0,200>你好<200,300>呀';
  const lx = f.decodeLRCX(lrcx);
  ok('LRCX 去掉 kuwo 标记', !lx.includes('[kuwo:'));
  const lxLines = f.parseEnhancedLRC(lx);
  ok('LRCX 解析 1 行', lxLines.length === 1, `got ${lxLines.length}`);
  ok('LRCX 有逐字', lxLines[0].words.length > 0, String(lxLines[0].words.length));
  ok('LRCX 纯文本去掉尖括号', lxLines[0].text === '留下你好呀', lxLines[0].text);
  ok('LRCX 无标记时原样', f.decodeLRCX('无标记文本') === '无标记文本');

  // —— YRC / QRC 括号形式 ——
  const yrc = '[1000,500](0,200,0)你(200,300,0)好';
  const yl = f.parseYRC(yrc);
  ok('YRC 1 行', yl.length === 1);
  ok('YRC 字绝对时间', yl[0].words[0].t === 1 && yl[0].words[1].t === 1.2);
  ok('YRC 文本', yl[0].text === '你好');

  const qrc = '[1000,500](0,200)你(200,300)好';
  ok('QRC 也能解析', f.parseQRC(qrc)[0].words.length === 2);

  // —— 格式识别 ——
  ok('识别 LRCX', f.detectLyricFormat(lrcx) === 'lrcx');
  ok('识别 KRC 行头', f.detectLyricFormat(krcBody) === 'krc');
  ok('识别 YRC', f.detectLyricFormat(yrc) === 'yrc');
  ok('识别 TTML', f.detectLyricFormat('<?xml version="1.0"?><tt xmlns="http://www.w3.org/ns/ttml"></tt>') === 'ttml');
  ok('识别普通 LRC', f.detectLyricFormat('[00:01.00]普通') === 'lrc');
  ok('空文本为 unknown', f.detectLyricFormat('') === 'unknown');

  console.log(`\n${fail ? '✗' : '✓'} lyrics-formats：${pass} 通过 / ${fail} 失败\n`);
  process.exit(fail ? 1 : 0);
})();
```

`ok()` 必须在 `import` 之后可用，所以 `pass / fail / ok` 定义在 IIFE 之外，只把 `f` 与用例包进 IIFE。

### 实现 `renderer/js/lyrics-formats.js`（ESM）

```js
// 逐字歌词格式解码：KRC（酷狗）/ LRCX（酷我）/ YRC·QRC（QQ 音乐）
// 行模型统一为 { time, duration, text, words: [{ t, d, text }] }，t/d 单位为秒。

function toSec(ms) {
  return Math.max(0, Number(ms) || 0) / 1000;
}

// 酷我 LRCX：<l,r> 是加密后的起止毫秒，用 [kuwo:n] 里的两个因子还原
export function decodeLRCX(text) {
  if (typeof text !== 'string' || !text) return '';
  const tag = text.match(/\[kuwo:([0-7]+)(?:\]\[.*)?\]/);
  const factors = tag ? parseInt(tag[1], 8) : 11;
  const startFactor = Math.trunc(factors / 10);
  const durationFactor = factors % 10;
  if (!startFactor || !durationFactor) return text.replace(/\[kuwo:[^\]]*\]/g, '');
  return text
    .replace(/\[kuwo:[^\]]*\]/g, '')
    .replace(/<(-?\d+),(-?\d+)>/g, (_m, l, r) => {
      const a = Number(l);
      const b = Number(r);
      const start = Math.trunc(Math.abs((a + b) / (2 * startFactor)));
      const dur = Math.trunc(Math.abs((a - b) / (2 * durationFactor)));
      return `<${start},${dur}>`;
    });
}

// 解析 "[startMs,durMs]<offset,dur,0>字" 或 "(offset,dur,0)字" 形式的逐字行
export function parseWordLines(text, { wrap = 'angle' } = {}) {
  if (typeof text !== 'string' || !text) return [];
  const open = wrap === 'paren' ? '\\(' : '<';
  const close = wrap === 'paren' ? '\\)' : '>';
  const wordRe = new RegExp(`${open}(-?\\d+),(-?\\d+)(?:,-?\\d+)?${close}([^${wrap === 'paren' ? '()' : '<>'}]+)`, 'g');
  const lines = [];
  for (const raw of text.split('\n')) {
    const head = raw.match(/^\[(\d+),(\d+)\]/);
    if (!head) continue;
    const baseMs = Number(head[1]);
    const durMs = Number(head[2]);
    const rest = raw.slice(head[0].length);
    const words = [];
    let m;
    wordRe.lastIndex = 0;
    while ((m = wordRe.exec(rest))) {
      const offset = Number(m[1]);
      const d = Number(m[2]);
      const w = m[3];
      if (!w) continue;
      words.push({ t: toSec(baseMs + offset), d: toSec(d), text: w });
    }
    const plain = rest.replace(wordRe, '').trim();
    if (!plain && !words.length) continue;
    lines.push({
      time: toSec(baseMs),
      duration: durMs ? toSec(durMs) : Math.max(0.3, words.reduce((a, w) => a + w.d, 0)),
      text: words.length ? words.map((w) => w.text).join('') : plain,
      words,
    });
  }
  return lines.sort((a, b) => a.time - b.time);
}

// 增强型 LRC（逐字）
export function parseEnhancedLRC(text) {
  return parseWordLines(decodeLRCX(text), { wrap: 'angle' });
}

export function parseKRC(text) {
  return parseWordLines(text, { wrap: 'angle' });
}

export function parseYRC(text) {
  return parseWordLines(text, { wrap: 'paren' });
}

export function parseQRC(text) {
  return parseWordLines(text, { wrap: 'paren' });
}

// KRC 是 base64 包着的「XOR 0x40 + krc1 头 + deflate」
export async function decodeKRC(b64) {
  if (typeof b64 !== 'string' || !b64) return '';
  try {
    const bin = atob(b64.trim());
    const raw = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i) ^ 0x40;
    const view = raw.subarray(0, 4) && String.fromCharCode(...raw.subarray(0, 4)) === 'krc1'
      ? raw.subarray(4)
      : raw;
    const ds = new DecompressionStream('deflate');
    const buf = await new Response(new Blob([view]).stream().pipeThrough(ds)).arrayBuffer();
    return new TextDecoder('utf-8').decode(buf);
  } catch {
    return '';
  }
}

export function detectLyricFormat(text) {
  if (typeof text !== 'string' || !text.trim()) return 'unknown';
  if (/\[kuwo:/.test(text)) return 'lrcx';
  if (/<\?xml|xmlns=["'][^"']*ttml/i.test(text)) return 'ttml';
  if (/^\[\d+,\d+\]</m.test(text)) return 'krc';
  if (/^\[\d+,\d+\]\(/m.test(text)) return 'yrc';
  if (/^\s*\[\d{1,2}:\d{1,2}/m.test(text)) return 'lrc';
  return 'unknown';
}
```

**不新建 CommonJS 适配文件。** `renderer/js/lyrics-formats.js` 是唯一的实现，浏览器用 ESM import，门禁脚本用动态 `import()`，逻辑不写第二份。

**Step 4 · 运行确认通过**

```
node scripts/lyrics-formats-check.js
# 期望：✓ lyrics-formats：24 通过 / 0 失败
```

**Step 5 · commit** `feat(lyric): KRC/LRCX/YRC/QRC 解码器与统一行模型`

---

## A7 · 统一入口 `parseLyricAuto`

**Files:** `renderer/js/lyrics.js`、`renderer/js/player.js`

`parseLRC` 现在返回的行没有 `words`，渲染层因此无法区分「没有逐字」和「逐字为空」。先补齐字段，再加自动识别入口。

### `lyrics.js` 改动 1 · `parseLRC` 补 `words: []`

`lines.push({ time: min * 60 + sec + ms / 1000, text: content });`

改为：

```js
      lines.push({ time: min * 60 + sec + ms / 1000, text: content, words: [] });
```

### `lyrics.js` 改动 2 · 新增 `parseLyricAuto`

文件顶部 import，文件尾部导出：

```js
import {
  detectLyricFormat, decodeLRCX, parseEnhancedLRC,
  parseKRC, parseYRC, parseQRC,
} from './lyrics-formats.js';
```

```js
const PARSERS = { lrcx: parseEnhancedLRC, krc: parseKRC, yrc: parseYRC, qrc: parseQRC };

export function parseLyricAuto(text) {
  const format = detectLyricFormat(text);
  const parser = PARSERS[format];
  if (parser) {
    try {
      const lines = parser(text);
      if (lines.length) return { lines, format };
    } catch { /* 落回 LRC */ }
  }
  return { lines: parseLRC(decodeLRCX(text)), format: format === 'unknown' ? 'lrc' : format };
}
```

### `lyrics.js` · 追加测试用例

`scripts/lyrics-formats-check.js` 末尾（`process.exit` 之前）插入：

```js
  const L = await import('../renderer/js/lyrics.js');

  const plain = L.parseLRC('[00:01.00]第一行\n[00:03.50]第二行');
  ok('parseLRC 补 words', Array.isArray(plain[0].words) && plain[0].words.length === 0);
  ok('parseLRC 行时长', Math.abs(plain[0].duration - 2.5) < 0.001, String(plain[0].duration));

  const auto1 = L.parseLyricAuto('[00:01.00]普通歌词');
  ok('auto 识别 lrc', auto1.format === 'lrc' && auto1.lines.length === 1);

  const auto2 = L.parseLyricAuto(lrcx);
  ok('auto 识别 lrcx', auto2.format === 'lrcx' && auto2.lines[0].words.length > 0);

  const auto3 = L.parseLyricAuto(yrc);
  ok('auto 识别 yrc', auto3.format === 'yrc' && auto3.lines[0].words.length === 2);

  const auto4 = L.parseLyricAuto('完全不是歌词的一段话');
  ok('auto 对垃圾文本返回空且不抛', auto4.lines.length === 0);
```

### `player.js` · `_loadLyric` 用 `parseLyricAuto`

三处 `parseLRC(...)` 改成解构：

```js
        const { lines: parsed, format } = parseLyricAuto(r && r.data && r.data.lyric);
        lines = parsed;
        this.lyricFormat = format;
```

```js
            const { lines: parsed, format } = parseLyricAuto(raw);
            lines = parsed;
            this.lyricFormat = format;
```

```js
          const { lines: parsed, format } = parseLyricAuto(r.lrc && r.lrc.lyric);
          lines = parsed;
          this.lyricFormat = format;
```

import 行同步：`import { parseLRC, attachTranslation, activeLine } from './lyrics.js';` 改为

```js
import { attachTranslation, activeLine, parseLyricAuto } from './lyrics.js';
```

`_loadLyric` 开头补 `this.lyricFormat = 'lrc';`，`attachTranslation` 用到的 `lines` 变量名不变。

**验证**

```
node scripts/lyrics-formats-check.js
# 期望：✓ 32 通过 / 0 失败
node scripts/check-syntax.js
```

**commit** `feat(lyric): parseLyricAuto 统一识别入口`

---

## A8 · TTML 逐字歌词

**Files:** `server/ttml.js`（新建）、`renderer/js/lyrics-ttml.js`（新建）、`renderer/js/lyrics.js`、`renderer/js/store.js`、`renderer/js/settings.js`、`renderer/index.html`

**边界：** amll-ttml-db 的目录结构无法离线核实（jsdelivr 403），**禁止写死任何 URL**。用户必须自己填模板，模板里含 `{id}` 占位符。

### `server/ttml.js`

```js
'use strict';

const CACHE_TTL = 6 * 60 * 60 * 1000;
const MAX_BYTES = 2 * 1024 * 1024;
const cache = new Map();

function buildUrl(template, { id }) {
  if (typeof template !== 'string' || !template.trim()) throw new Error('TTML 模板为空');
  if (!/\{id\}/.test(template)) throw new Error('TTML 模板必须包含 {id}');
  const url = template.replace(/\{id\}/g, encodeURIComponent(String(id ?? '')));
  if (!/^https?:\/\//i.test(url)) throw new Error('TTML 模板必须是 http(s) 地址');
  return url;
}

async function fetchTtml(template, opts) {
  const url = buildUrl(template, opts);
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.body;

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const resp = await fetch(url, { signal: ctl.signal, redirect: 'follow' });
    if (!resp.ok) throw new Error(`TTML 请求失败：HTTP ${resp.status}`);
    const text = await resp.text();
    if (text.length > MAX_BYTES) throw new Error('TTML 超过 2MB 上限');
    if (!/<tt[\s>]/.test(text)) throw new Error('返回内容不是 TTML');
    cache.set(url, { at: Date.now(), body: text });
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return text;
  } finally {
    clearTimeout(timer);
  }
}

function clearCache() {
  cache.clear();
}

module.exports = { buildUrl, fetchTtml, clearCache, CACHE_TTL };
```

### 测试追加到 `scripts/lyrics-formats-check.js`

```js
  const ttml = await import('../server/ttml.js').catch(() => null);
  ok('ttml 模块可加载', !!ttml);
  ok('模板缺 {id} 被拒', (() => { try { ttml.buildUrl('https://a/b.ttml', { id: '1' }); return false; } catch { return true; } })());
  ok('非 http 被拒', (() => { try { ttml.buildUrl('file:///{id}', { id: '1' }); return false; } catch { return true; } })());
  ok('{id} 被编码', ttml.buildUrl('https://a/{id}.ttml', { id: 'a/b' }) === 'https://a/a%2Fb.ttml');
  ok('空模板被拒', (() => { try { ttml.buildUrl('', { id: '1' }); return false; } catch { return true; } })());
```

`server/ttml.js` 是 CommonJS，`import()` 也能加载（node 返回 `{ default: exports }`），断言要写 `ttml.default.buildUrl`。测试统一取 `const t = ttml.default || ttml;`。

### 路由 `server/index.js`

在 `/api/sources/action` 之后插入：

```js
// TTML 逐字歌词：模板由用户提供（含 {id}），后端只负责取回与缓存
app.get('/api/lyric/ttml', async (req, res) => {
  const { id, template } = req.query;
  try {
    const tpl = template || sourceManager.getConfig().ttmlTemplate || '';
    const text = await ttml.fetchTtml(tpl, { id });
    res.type('application/xml').send(text);
  } catch (e) {
    res.status(400).json({ code: 400, msg: e.message });
  }
});
```

顶部 require：`const ttml = require('./ttml');`

### `store.js` 加两个设置项

`DEFAULTS` 里 `karaokeLyric` 之后追加：

```js
  ttmlEnabled: false,
  ttmlTemplate: '',
```

### 渲染层 `renderer/js/lyrics-ttml.js`

```js
// TTML 解析：<p begin end> 为行，内部 <span begin end> 为逐字
function parseClock(v) {
  if (v == null) return NaN;
  const s = String(v).trim();
  if (!s) return NaN;
  const colon = s.split(':');
  if (colon.length === 3) {
    return (+colon[0]) * 3600 + (+colon[1]) * 60 + parseFloat(colon[2]);
  }
  if (colon.length === 2) return (+colon[0]) * 60 + parseFloat(colon[1]);
  const m = s.match(/^([\d.]+)\s*(h|ms|s|m)?$/i);
  if (!m) return NaN;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return NaN;
  const unit = (m[2] || 's').toLowerCase();
  if (unit === 'h') return n * 3600;
  if (unit === 'm') return n * 60;
  if (unit === 'ms') return n / 1000;
  return n;
}

export function parseTTML(xml) {
  if (typeof xml !== 'string' || !xml.trim()) return [];
  if (typeof DOMParser === 'undefined') return [];
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) return [];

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
        const w = (sp.textContent || '').trim();
        if (!w) continue;
        const ws = parseClock(sp.getAttribute('begin'));
        const we = parseClock(sp.getAttribute('end'));
        const t = Number.isFinite(ws) ? ws : start;
        const d = Number.isFinite(we) && we > t ? we - t : 0.1;
        words.push({ t, d, text: w });
        text += w;
      }
    }
    if (!text) text = (p.textContent || '').trim();
    if (!text) continue;
    const duration = Number.isFinite(end) && end > start
      ? end - start
      : Math.max(0.3, words.reduce((a, w) => a + w.d, 0) || 3);
    lines.push({ time: start, duration, text, words });
  }
  return lines.sort((a, b) => a.time - b.time);
}
```

**DOMParser 在 node 里不存在**，所以 node 用例会自动返回 `[]`，不报错、不引入 jsdom。

### `lyrics.js` 接入

```js
import { parseTTML } from './lyrics-ttml.js';
```

`parseLyricAuto` 的 `PARSERS` 加 `ttml: parseTTML`：

```js
const PARSERS = { lrcx: parseEnhancedLRC, krc: parseKRC, yrc: parseYRC, qrc: parseQRC, ttml: parseTTML };
```

`player._loadLyric` 里，**仅在** `store.get('ttmlEnabled')` 且模板非空且拿到音源id时，先试 TTML，失败再走原链路（不阻塞常规歌词）。

### 设置页两个控件

`settings.js` 歌词区块追加（`lyricBgSelect` 附近，保持既有 `fxRow` 风格）：

```js
    this.ttmlToggle = el('input', { type: 'checkbox' });
    this.ttmlToggle.checked = !!store.get('ttmlEnabled');
    this.ttmlToggle.addEventListener('change', () => {
      store.set({ ttmlEnabled: this.ttmlToggle.checked });
      this.onToast(this.ttmlToggle.checked ? '已启用 TTML 逐字歌词' : '已关闭 TTML 逐字歌词');
    });
    this.ttmlInput = el('input', {
      type: 'text', class: 'input', placeholder: 'https://…/{id}.ttml（自备）',
    });
    this.ttmlInput.value = store.get('ttmlTemplate') || '';
    this.ttmlInput.addEventListener('change', () => {
      store.set({ ttmlTemplate: this.ttmlInput.value.trim() });
      this.onToast('TTML 模板已保存');
    });
```

**验证**

```
node scripts/lyrics-formats-check.js
# 期望：✓ 37 通过 / 0 失败
node scripts/check-syntax.js
```

**commit** `feat(lyric): TTML 逐字歌词（模板自备 + 6h 缓存 + 失败降级）`

---

## A9 · 逐字流光

**Files:** `renderer/js/app.js`、`renderer/js/ambient.js`、`renderer/styles.css`

现状：`app.js:3137` 的 `updateLyric` 只能按「字符数均分」猜进度（`frac * n - i`），对 KRC/YRC/TTML 的真实字时长是错的。有 `words` 时改用真实时间。

### `app.js` · `renderLyrics` 挂 `__words`

`lyrics.forEach((l) => {` 循环内，`const main = ...` 之后、karaoke 分支之前插入：

```js
    d.__words = Array.isArray(l.words) ? l.words : [];
```

karaoke 拆 span 时，若 `l.words` 存在就按真实字切分，否则退回按字符：

```js
    if (karaoke) {
      const units = l.words.length ? l.words.map((w) => w.text) : main.split('');
      units.forEach((ch) => {
        d.appendChild(el('span', { class: 'lyric-word', text: ch }));
      });
    } else {
```

### `app.js` · `updateLyric` 真实时长优先

把现有整段 `if (store.get('karaokeLyric') && idx >= 0) { ... }` 替换为：

```js
  if (store.get('karaokeLyric') && idx >= 0) {
    const line = lines[idx];
    const node = lyricEls[idx];
    const words = node?.querySelectorAll('.lyric-word') || [];
    const timed = node && Array.isArray(node.__words) && node.__words.length === words.length;

    if (timed) {
      node.__words.forEach((w, i) => {
        const t = w.d > 0 ? Math.max(0, Math.min(1, (cur - w.t) / w.d)) : (cur >= w.t ? 1 : 0);
        words[i].style.setProperty('--p', t.toFixed(3));
        words[i].classList.toggle('is-sung', t >= 0.999);
        words[i].classList.toggle('is-singing', t > 0 && t < 0.999);
      });
    } else {
      const frac = Math.max(0, Math.min(1, (cur - line.time) / Math.max(0.1, (line.duration || 3))));
      const n = words.length;
      words.forEach((w, i) => {
        const t = Math.max(0, Math.min(1, frac * n - i));
        w.style.setProperty('--p', t.toFixed(3));
        w.classList.toggle('is-sung', t >= 0.5);
        w.classList.remove('is-singing');
      });
    }
    const frac = Math.max(0, Math.min(1, (cur - line.time) / Math.max(0.1, (line.duration || 3))));
    document.documentElement.style.setProperty('--lyric-p', frac.toFixed(3));
  }
```

原实现用 `w.style.opacity` 控制亮度，新版改成 `--p` 变量 + CSS，避免两套机制打架。

### `styles.css` · 流光

把现有 `.lyric-word` 规则（1244–1265 区间的歌词增强段）替换为：

```css
.lyric-word {
  --p: 0;
  display: inline-block;
  white-space: pre;
  color: transparent;
  background-image: linear-gradient(
    100deg,
    var(--accent) 0%,
    color-mix(in srgb, var(--accent) 70%, #fff) 50%,
    var(--accent) 100%
  );
  background-size: 220% 100%;
  background-position: calc(100% - var(--p) * 100%) 0;
  -webkit-background-clip: text;
  background-clip: text;
  opacity: calc(0.46 + 0.54 * var(--p));
  transition: opacity .12s linear;
}
.lyric-word.is-sung { opacity: 1; }
.lyric-line.is-karaoke .lyric-word { will-change: opacity, background-position; }
.lyric-line.is-karaoke:not(.has-timed-words) .lyric-word {
  background-image: none;
  color: inherit;
}
```

`renderLyrics` 里给行加 `has-timed-words`：

```js
      class: 'lyric-line' + (karaoke ? ' is-karaoke' : '') + (karaoke && l.words && l.words.length ? ' has-timed-words' : '') + (dragSeek ? ' is-grabbable' : ''),
```

### `ambient.js` · 写 `--lyric-p`

签名扩成三个参数，保持向后兼容：

```js
export function startAmbient(el, energyGetterFn, wordProgressGetter) {
  stopAmbient();
  target = el;
  energyGetter = typeof energyGetterFn === 'function' ? energyGetterFn : () => 0;
  progressGetter = typeof wordProgressGetter === 'function' ? wordProgressGetter : null;
  const tick = () => {
    raf = requestAnimationFrame(tick);
    if (!target) return;
    let e = 0;
    try { e = energyGetter() || 0; } catch (_) { e = 0; }
    target.style.setProperty('--amb', (Math.max(0, Math.min(1, e))).toFixed(3));
    if (progressGetter) {
      let p = 0;
      try { p = progressGetter() || 0; } catch (_) { p = 0; }
      target.style.setProperty('--lyric-p', (Math.max(0, Math.min(1, p))).toFixed(3));
    }
  };
  raf = requestAnimationFrame(tick);
}
```

模块顶部加 `let progressGetter = null;`；`stopAmbient` 里补 `progressGetter = null;` 与 `target.style.removeProperty('--lyric-p')`。

**验证**

```
node scripts/check-syntax.js
node scripts/lyrics-formats-check.js
# 期望：37 通过 / 0 失败（A9 不改解析逻辑，计数不变）
```

手动验证：放一首带 KRC/YRC 歌词的歌 → 打开逐字歌词 → 文字逐字点亮且已唱部分保留高亮。

**commit** `feat(lyric): 逐字歌词按真实字时长流光高亮`

---

## A10 · 门禁注册与文档

**Files:** `scripts/check-all.js`、`README.md`、`README_EN.md`

### `check-all.js`

在 `['source-search-check.js', []],` 之后插入四行：

```js
  ['source-vars-check.js', []],
  ['source-alert-check.js', []],
  ['source-order-check.js', []],
  ['lyrics-formats-check.js', []],
```

### 文档要点（中英各一段，措辞一致）

- **用户变量**：明确写「孤男扩展，非洛雪官方 API」，脚本用 `@userVariables` 声明，支持 text/password/number/select/checkbox，密码只写不读。
- **更新提醒**：`updateAlert` 的 `log` 超 1024 字符整条丢弃；每次运行只生效一次；可「忽略此版本」。
- **音源优先级**：设置页上下移动，按顺序命中；改变顺序会重建 registry 并清空平台缓存。
- **逐字歌词**：支持 KRC / LRCX / YRC / QRC；TTML 需自备含 `{id}` 的模板，默认关闭。

### 已知不支持（必须写明）

- TTML 未内置任何公共歌词库地址。
- qmc / tm2 / kwm 解密不在本计划范围（见 B 线）。
- `vm` 沙箱不是安全边界。

**验证**

```
node scripts/check-all.js
# 期望：18/18 通过
```

**commit** `chore(ci): 注册音源与歌词门禁，补双语文档`

---

## Self-Review 检查表

- [ ] A1–A10 每项都有文件路径与 commit message
- [ ] 全文无 `TBD` / `TODO` / 「类似 Task N」
- [ ] `updateAlert` 断言是「超长整条丢弃」，不是截断
- [ ] 没有任何一处声称 `userVariables` 兼容洛雪官方
- [ ] 排序任务同时改配置与重建 registry
- [ ] TTML 无写死 URL
- [ ] 新文件都在 `check-syntax.js` 自动扫描范围内
- [ ] 测试计数与实际断言数一致

---

---
