'use strict';
// B2 门禁：双 deck 交叉淡变接线（node 里没有 Audio，只做源码结构断言）
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const player = read('renderer/js/player.js');
const store = read('renderer/js/store.js');
const settings = read('renderer/js/settings.js');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

// 取一个类方法的完整函数体（花括号配平）
function bodyOf(src, name) {
  const m = new RegExp(`\\n  (?:async )?${name}\\(`).exec(src);
  if (!m) return '';
  const at = m.index;
  const open = src.indexOf('{', at);
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (!depth) return src.slice(open, i + 1); }
  }
  return '';
}
const count = (s, needle) => s.split(needle).length - 1;

const initDeck = bodyOf(player, '_initDeck');
const wireDeck = bodyOf(player, '_wireDeck');
const ensureCtx = bodyOf(player, '_ensureCtx');
const activate = bodyOf(player, '_activateDeck');
const release = bodyOf(player, '_releaseDeck');
const runFade = bodyOf(player, '_runFade');
const abort = bodyOf(player, '_abortCrossfade');
const playTrack = bodyOf(player, 'playTrack');
const onEnded = bodyOf(player, '_onEnded');
const gapless = bodyOf(player, '_tryGapless');
const fadeIn = bodyOf(player, '_fadeIn');
const fadeOut = bodyOf(player, '_fadeOut');
const nextFn = bodyOf(player, 'next');
const prevFn = bodyOf(player, 'prev');
const toggleFn = bodyOf(player, 'toggle');
const seekFn = bodyOf(player, 'seek');

// ---------- 双 deck 结构 ----------
ok('引入 crossfade.js 纯函数', /from '\.\/crossfade\.js'/.test(player));
ok('构造时建 A/B 两个 deck', /this\._initDeck\('A'\);[\s\S]{0,80}this\._initDeck\('B'\);/.test(player));
ok('this.audio 初始指向 deck A', /this\.audio = this\.decks\.A\.el/.test(player));
ok('_initDeck 建 Audio 元素', /new Audio\(\)/.test(initDeck));
ok('createMediaElementSource 只在 _initDeck 内', count(player, 'createMediaElementSource') === 1 && /createMediaElementSource/.test(initDeck));
ok('每个 deck 独立 gain 并汇入 bus', /createGain\(\)/.test(initDeck) && /\.gain\.connect\(this\.bus\)/.test(initDeck));
ok('_ensureCtx 为两个 deck 补节点', count(ensureCtx, "this._initDeck(") === 2);
ok('效果链起点改成 bus', /let node = this\.bus;/.test(ensureCtx) && !/let node = this\.source;/.test(ensureCtx));
ok('this.audio 在 _activateDeck 切换', /this\.audio = deck\.el/.test(activate) && /this\.deck = deck\.name/.test(activate));

// ---------- 事件守卫 ----------
const guards = count(wireDeck, 'if (!active()) return;');
ok('非活跃 deck 事件被丢弃（≥5 处）', guards >= 5, `实际 ${guards}`);
ok('ended 也带守卫', /addEventListener\('ended'[\s\S]{0,160}if \(!active\(\)\) return;/.test(wireDeck));
ok('守卫走 active() 闭包', /const active = \(\) => this\.decks\[this\.deck\] === deck/.test(wireDeck));

// ---------- 淡变曲线 ----------
ok('_runFade 用两条 setValueCurveAtTime', count(runFade, 'setValueCurveAtTime') === 2);
ok('_runFade 用 curveTable 生成曲线', /curveTable\(curve, points\)/.test(runFade));
ok('_runFade 有线性兜底', /linearRampToValueAtTime/.test(runFade));
ok('_runFade 注册结束定时器', /setTimeout\([\s\S]{0,120}_finishFade/.test(runFade));
ok('_finishFade 校验 prev/next 身份', /xf\.prev !== prev \|\| xf\.next !== next/.test(bodyOf(player, '_finishFade')));
ok('_abortCrossfade 清理定时器并收尾', /clearTimeout\(xf\.timer\)/.test(abort) && /_completeFade\(xf\.prev, xf\.next\)/.test(abort));
ok('_releaseDeck 清 src 并 load() 释放缓冲', /removeAttribute\('src'\)/.test(release) && /\.load\(\)/.test(release));

// ---------- 触发点 ----------
ok('timeupdate 里检查淡变窗口', /this\._maybeCrossfade\(\)/.test(wireDeck));
ok('_maybeCrossfade 用 fadeWindow + shouldStartFade', /fadeWindow\(/.test(bodyOf(player, '_maybeCrossfade')) && /shouldStartFade\(/.test(bodyOf(player, '_maybeCrossfade')));
ok('手动 playTrack 先 abort 淡变', /this\._abortCrossfade\(\);/.test(playTrack));
ok('手动 playTrack 作废待起淡变', /this\._xfGen\+\+/.test(playTrack));
ok('_startCrossfade 校验代次', /gen !== this\._xfGen/.test(bodyOf(player, '_startCrossfade')));
ok('next/prev/toggle/seek 均先 abort', [nextFn, prevFn, toggleFn, seekFn].every((b) => /this\._abortCrossfade\(\);/.test(b)));
ok('_onEnded 先试无缝衔接', /await this\._tryGapless\(\)/.test(onEnded));
ok('无缝衔接从备用 deck 接管', /_activateDeck\(next\)/.test(gapless) && /_releaseDeck\(prev\)/.test(gapless));

// ---------- 不得改动原有的开播淡入 / 睡眠淡出 ----------
ok('_fadeIn 仍是指数淡入', /exponentialRampToValueAtTime/.test(fadeIn) && /_fadeIn\(ms = 280\)/.test(player));
ok('_fadeOut 仍是 3000ms 睡眠淡出', /exponentialRampToValueAtTime/.test(fadeOut) && /_fadeOut\(ms = 3000\)/.test(player));

// ---------- 设置项 ----------
ok('store 默认 crossfadeSec = 0', /crossfadeSec: 0,/.test(store));
ok('store 默认 crossfadeCurve = equalPower', /crossfadeCurve: 'equalPower'/.test(store));
ok('store 默认 gaplessAlign = true', /gaplessAlign: true/.test(store));
ok('设置页有淡变时长滑杆', /key: 'crossfadeSec'/.test(settings) || /aria-label': '交叉淡变时长'/.test(settings));
ok('设置页有曲线下拉', /crossfadeCurve/.test(settings) && /equalPower/.test(settings));
ok('设置页有无缝衔接开关', /gaplessAlign/.test(settings));
ok('滑杆样式已补', /\.xf-slider input\[type="range"\]/.test(read('renderer/styles.css')));

console.log(`\n${fail ? '✗' : '✓'} B2 交叉淡变接线：${pass}/${pass + fail} 通过\n`);
if (fail) process.exitCode = 1;
