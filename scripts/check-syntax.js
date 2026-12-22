'use strict';
/**
 * 跨平台语法检查（CI 门禁用）。
 * 原来 ci.yml 里是 bash 的 for 循环，只能在 bash shell 下跑；这里改成 Node，
 * Windows / macOS / Linux 的 runner 与本地 npm run 行为完全一致。
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const ROOT = path.join(__dirname, '..');
const files = new Set();

for (const rel of ['main.js', 'main-log.js', 'preload.js', 'assets/icon.js', 'electron-builder.config.js']) {
  if (fs.existsSync(path.join(ROOT, rel))) files.add(rel);
}

function walk(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return;
  for (const name of fs.readdirSync(abs)) {
    const child = path.join(rel, name).replace(/\\/g, '/');
    const st = fs.statSync(path.join(ROOT, child));
    if (st.isDirectory()) {
      if (name === 'shots' || name === 'node_modules') continue;
      walk(child);
    } else if (name.endsWith('.js')) {
      files.add(child);
    }
  }
}
['server', 'renderer/js', 'scripts'].forEach(walk);

const failed = [];
for (const rel of [...files].sort()) {
  try {
    // renderer 下的源码是浏览器加载的 ESM；Node 对 .js 默认按 CommonJS 解析，
    // 会漏掉「仅在 ESM 下报错」的语法错误（如可选链出现在赋值左值 `a?.b = 1`，
    // CommonJS 解析器放过、浏览器直接 SyntaxError 整文件加载失败）。
    // 故复制成 .mjs 再 --check，与 Chromium 的解析规则对齐。
    if (rel.startsWith('renderer/')) {
      const tmp = path.join(require('os').tmpdir(), `gm-syntax-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
      fs.copyFileSync(path.join(ROOT, rel), tmp);
      try {
        cp.execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' });
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    } else {
      cp.execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'pipe' });
    }
  } catch (e) {
    failed.push({ rel, msg: String(e.stderr || e.message).trim().split('\n')[0] });
  }
}

if (failed.length) {
  failed.forEach((f) => console.error(`  ✗ ${f.rel} → ${f.msg}`));
  console.error(`\n✗ 语法检查：${files.size - failed.length}/${files.size} 通过，${failed.length} 个文件有语法错误\n`);
  process.exitCode = 1;
} else {
  console.log(`✓ 语法检查：${files.size} 个 JS 文件全部通过`);
}
