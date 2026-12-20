'use strict';
// B6 门禁：听歌模式接线（图标 / 迷你窗徽标 / 设置胶囊 / 可视化脉冲）
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const html = read('renderer/index.html');
const css = read('renderer/styles.css');
const app = read('renderer/js/app.js');
const player = read('renderer/js/player.js');
const settings = read('renderer/js/settings.js');
const store = read('renderer/js/store.js');
const visualizer = read('renderer/js/visualizer.js');
const i18n = read('renderer/js/i18n.js');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); }
}

// ---------- 图标 ----------
const symbols = ['moon', 'focus', 'road', 'heartbeat'];
symbols.forEach((id) => {
  ok(`sprite 含 i-${id}`, new RegExp(`<symbol id="i-${id}" viewBox="0 0 24 24">`).test(html));
});
ok('sprite 图标不带内联描边（沿用全局 svg 规则）', !/<symbol id="i-(moon|focus|road|heartbeat)"[^>]*>\s*<g[^>]*stroke/.test(html));

// ---------- 迷你窗徽标 ----------
ok('播放条有 #pbMode 按钮', /<button class="iconbtn" id="pbMode"/.test(html));
ok('#pbMode 默认隐藏', /id="pbMode"[^>]*hidden/.test(html));
ok('常规播放条隐藏 #pbMode', /\.pb__right > #pbMode \{ display: none; \}/.test(css));
ok('迷你窗按需显示 #pbMode', /body\.mini \.pb__right > #pbMode:not\(\[hidden\]\) \{ display: inline-flex; \}/.test(css));
ok('迷你窗白名单不再只放行 btnMini2', /body\.mini \.pb__right > :not\(#btnMini2\):not\(#pbMode\)/.test(css)
  || !/body\.mini \.pb__right > :not\(#btnMini2\) \{ display: none; \}/.test(css));

// ---------- 设置页胶囊 ----------
ok('设置页引入 MODES', /import \{ MODES \} from '\.\/listening-modes\.js'/.test(settings));
ok('设置页按 MODES 生成胶囊', /Object\.entries\(MODES\)\.forEach/.test(settings) && /class: 'fx-mode'/.test(settings));
ok('胶囊点击写入 store 并广播', /store\.set\(\{ listeningMode: key \}\)/.test(settings)
  && /key: 'listeningMode', value: key/.test(settings));
ok('胶囊有选中态', /\.fx-mode\.is-active/.test(css) && /classList\.toggle\('is-active'/.test(settings));
ok('胶囊有图标位样式', /\.fx-mode__ico/.test(css));

// ---------- 运行时 ----------
ok('store 默认 listeningMode = off', /listeningMode: 'off'/.test(store));
ok('player.applyFx 叠加 modeParams', /modeParams\(store\.get\('listeningMode'\)/.test(player));
ok('applyFx 接收能量参数', /applyFx\(energy = 0\)/.test(player));
ok('可视化器接受 getPulse/getGlow', /opts\.getPulse/.test(visualizer) && /opts\.getGlow/.test(visualizer));
ok('可视化器不新建 AnalyserNode', !/createAnalyser/.test(visualizer));
ok('只有 player 建一个 AnalyserNode', (app.match(/createAnalyser/g) || []).length === 0);
ok('脉冲走节拍缓存', /readTrackBeat\(player\.current\)/.test(app) && /pulseAt\(/.test(app));
ok('脉冲遵守减少动态', /currentMotion\(\)/.test(app));
ok('trackchange 传入 getPulse/getGlow', /getPulse: listeningPulse/.test(app) && /getGlow: listeningGlow/.test(app));
ok('applySetting 处理 listeningMode', /case 'listeningMode':/.test(app));
ok('迷你徽标点击轮换模式', /\$\('pbMode'\)\.onclick/.test(app) && /nextMode\(store\.get\('listeningMode'\)\)/.test(app));

// ---------- 文案 ----------
['聽歌模式', 'Listening mode', '舒緩', 'Pulse'].forEach((w) => {
  ok(`i18n 含「${w}」`, i18n.includes(w));
});

console.log(`\n${fail ? '✗' : '✓'} B6 听歌模式接线：${pass}/${pass + fail} 通过\n`);
if (fail) process.exitCode = 1;

