'use strict';
/**
 * 打包运行时依赖门禁（node-only）。
 *
 * 历史问题：v2.0.0 安装包启动后主进程直接崩掉、窗口永远不出现。
 * 原因是 server/qq-account.js 顶层 require('playwright')，而 playwright 是
 * devDependency —— electron-builder 只装 dependencies 出包，模块解析失败，
 * require('./server') 抛出，main.js 的启动流程中断。
 *
 * 这里静态扫描「会进入安装包」的 JS（main/preload/server/renderer/assets），
 * 任何非内置模块都必须出现在 dependencies 里；devDependency 出现即失败。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PKG = require('../package.json');
const DEPS = new Set(Object.keys(PKG.dependencies || {}));
const DEV_DEPS = new Set(Object.keys(PKG.devDependencies || {}));

// Node 内置模块（不含 node: 前缀的写法也算）
const BUILTINS = new Set([
  'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants',
  'crypto', 'dgram', 'diagnostics_channel', 'dns', 'domain', 'events', 'fs', 'http',
  'http2', 'https', 'inspector', 'module', 'net', 'os', 'path', 'perf_hooks', 'process',
  'punycode', 'querystring', 'readline', 'repl', 'stream', 'string_decoder', 'timers',
  'tls', 'trace_events', 'tty', 'url', 'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib',
]);

// 只有这些目录/文件会进安装包（与 electron-builder.config.js 的 files 一致）
const PACKED_DIRS = ['server', 'renderer', 'assets'];
const PACKED_FILES = ['main.js', 'main-log.js', 'preload.js'];

let passed = 0;
let failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓', name); }
  else { failed++; console.error('  ✗', name, extra != null ? ' → ' + extra : ''); }
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      walk(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out;
}

/**
 * 允许的可选依赖：只在 try/catch 里懒加载，缺失时降级而不是崩进程。
 * 新增条目必须同时满足：lazy（try/catch 内）+ 有降级路径，否则门禁不该放行。
 */
const OPTIONAL_DEPS = new Set(['playwright']);

const files = PACKED_FILES.map((f) => path.join(ROOT, f));
for (const dir of PACKED_DIRS) {
  const full = path.join(ROOT, dir);
  if (fs.existsSync(full)) walk(full, files);
}

console.log('\n[1] 打包文件的第三方 require 都在 dependencies 里');
const offenders = [];
const optionalHits = [];
for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const spec = m[1];
    if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:')) continue;
    const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
    if (BUILTINS.has(name) || name === 'electron' || DEPS.has(name)) continue;
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    offenders.push({ name, rel, isDev: DEV_DEPS.has(name) });
    // 是否被 try { ... require(...) ... } catch 包住（可选依赖的懒加载）
    const idx = m.index;
    const tryAt = src.lastIndexOf('try {', idx);
    const lazy = tryAt >= 0 && idx - tryAt < 400 && /catch/.test(src.slice(idx, idx + 400));
    if (lazy && OPTIONAL_DEPS.has(name)) {
      optionalHits.push({ name, rel });
      offenders.pop();
    }
  }
}
ok('没有缺失/仅 dev 的运行时依赖', offenders.length === 0,
  offenders.map((o) => `${o.name}(${o.isDev ? 'devDependency' : '未声明'}) ← ${o.rel}`).join('; '));
ok('可选的 dev 依赖均为 try/catch 懒加载', optionalHits.length > 0,
  '期望 qq-account 懒加载 playwright');

console.log('\n[2] 已知易漏依赖显式声明');
for (const name of ['express', 'electron-updater', 'opencc-js', 'cors', 'qrcode', 'NeteaseCloudMusicApi']) {
  ok(`${name} 在 dependencies`, DEPS.has(name));
}

console.log('\n[3] QQ 登录不依赖 Playwright（改用 Electron BrowserWindow）');
const qqSrc = fs.readFileSync(path.join(ROOT, 'server/qq-account.js'), 'utf8');
ok('顶层不直接 require playwright', !/^\s*(const|let|var)\s*\{[^}]*\}\s*=\s*require\(\s*['"]playwright['"]\s*\)/m.test(qqSrc));
ok('Playwright 仅在函数内懒加载并兜住异常', /function loadPlaywright\(\)[\s\S]{0,260}catch/.test(qqSrc));
ok('Electron 环境下用 BrowserWindow 承载登录页', /BrowserWindow/.test(qqSrc) && /persist:guman-qq-login/.test(qqSrc));

console.log('\n[4] 主进程启动失败会提示而不是静默退出');
const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
ok('后端 require 包在 try/catch 里', /try\s*\{\s*hostServer\s*=\s*require\(\s*['"]\.\/server['"]\s*\)/.test(mainSrc));
ok('启动失败会弹窗并带日志目录', /showErrorBox\([\s\S]{0,400}logsDir\(\)/.test(mainSrc));

console.log(`\n${failed ? '✗' : '✓'} runtime-deps-check: ${passed} passed, ${failed} failed\n`);
if (failed) process.exitCode = 1;
