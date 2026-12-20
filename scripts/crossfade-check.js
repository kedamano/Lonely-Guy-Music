'use strict';
// B1 门禁：等功率曲线、时长归一、窗口与进度
const path = require('path');
const { pathToFileURL } = require('url');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

(async () => {
  const mod = await import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'js', 'crossfade.js')).href);
  const cf = mod;

  ok('导出 3 条曲线', cf.CURVES.length === 3 && cf.CURVES.includes('equalPower') && cf.CURVES.includes('sCurve'));
  ok('常量下限 0.25', cf.MIN_FADE === 0.25);
  ok('常量上限 12', cf.MAX_FADE === 12);

  for (const curve of cf.CURVES) {
    const a = cf.curveGains(0, curve);
    const b = cf.curveGains(1, curve);
    ok(`${curve} 起点全出`, near(a.out, 1) && near(a.in, 0));
    ok(`${curve} 终点全入`, near(b.out, 0) && near(b.in, 1));

    let mono = true;
    let power = true;
    let prev = 1;
    for (let i = 0; i <= 100; i++) {
      const g = cf.curveGains(i / 100, curve);
      if (g.out > prev + 1e-6) mono = false;
      prev = g.out;
      if (!near(g.out * g.out + g.in * g.in, 1, 1e-5)) power = false;
    }
    ok(`${curve} out 单调不增`, mono);
    ok(`${curve} 功率守恒`, power);
    const mid = cf.curveGains(0.5, curve);
    ok(`${curve} 中点为 √½`, near(mid.out, Math.SQRT1_2, 1e-6) && near(mid.in, Math.SQRT1_2, 1e-6));
  }

  ok('NaN 归 0', near(cf.curveGains(NaN, 'equalPower').out, 1));
  ok('Infinity 夹到终点', near(cf.curveGains(Infinity, 'equalPower').in, 1));
  ok('-Infinity 归 0', near(cf.curveGains(-Infinity, 'equalPower').out, 1));
  ok('负数夹到起点', near(cf.curveGains(-3, 'linear').out, 1));
  ok('未知曲线回落 equalPower', near(cf.curveGains(0.5, 'nope').out, Math.SQRT1_2));

  ok('normalizeFade 夹上限', cf.normalizeFade(99, 60) === cf.MAX_FADE);
  ok('normalizeFade 夹下限', cf.normalizeFade(0.01, 60) === cf.MIN_FADE);
  ok('normalizeFade 不超过半曲', cf.normalizeFade(6, 8) === 4);
  ok('normalizeFade 非有限归 0', cf.normalizeFade(NaN, 60) === 0);
  ok('normalizeFade 时长为 0 归 0', cf.normalizeFade(6, 0) === 0);
  ok('normalizeFade 负数归 0', cf.normalizeFade(-4, 60) === 0);

  const win = cf.fadeWindow(200, 6);
  ok('窗口区间正确', win.start === 194 && win.end === 200 && win.length === 6);
  ok('零长窗口全 0', (() => { const w = cf.fadeWindow(0, 0); return w.start === 0 && w.end === 0 && w.length === 0; })());
  ok('窗口进度 0', cf.fadeProgress(194, win) === 0);
  ok('窗口进度 0.5', near(cf.fadeProgress(197, win), 0.5));
  ok('窗口进度封顶 1', cf.fadeProgress(999, win) === 1);
  ok('窗口前进度为 0', cf.fadeProgress(10, win) === 0);
  ok('零长窗口进度为 1', cf.fadeProgress(10, cf.fadeWindow(0, 0)) === 1);
  ok('NaN 进度为 0', cf.fadeProgress(NaN, win) === 0);

  ok('提前一个单位启动', cf.shouldStartFade(193.6, win, 1) === true);
  ok('未到提前量不启动', cf.shouldStartFade(192, win, 1) === false);
  ok('零长窗口不启动', cf.shouldStartFade(999, cf.fadeWindow(0, 0), 1) === false);
  ok('负 lead 归一为 0', cf.shouldStartFade(193, win, -5) === false);

  const table = cf.curveTable('equalPower', 5);
  ok('曲线表长度 = points×2', table.length === 10);
  ok('曲线表 out 端点 1', near(table[0], 1));
  ok('曲线表 in 端点 1', near(table[9], 1));
  ok('曲线表是 Float32Array', table instanceof Float32Array);
  ok('两点下限', cf.curveTable('linear', 0).length === 4);
  ok('非法 points 按 2 处理', cf.curveTable('linear', 'x').length === 4);

  console.log(`\n${fail ? '✗' : '✓'} crossfade：${pass} 通过 / ${fail} 失败\n`);
  process.exit(fail ? 1 : 0);
})();
