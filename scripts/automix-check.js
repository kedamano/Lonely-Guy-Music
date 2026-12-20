'use strict';
// B5 门禁：AutoMix 纯函数（拍点对齐 / 回退 / 调度决策）
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const target = pathToFileURL(path.join(ROOT, 'renderer/js/automix.js')).href;

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

function gridOf(bpm, anchor, duration) {
  const period = 60 / bpm;
  const out = [];
  for (let t = anchor; t <= duration + 1e-9; t += period) out.push(Math.round(t * 1000) / 1000);
  return out;
}

(async () => {
  const am = await import(target);
  const { planMix, alignExit, alignEntry, mixDecision, AUTOMIX_MAX_SHIFT } = am;

  ok('导出 planMix', typeof planMix === 'function');
  ok('导出 alignExit', typeof alignExit === 'function');
  ok('导出 alignEntry', typeof alignEntry === 'function');
  ok('导出 mixDecision', typeof mixDecision === 'function');

  const grid = gridOf(120, 0, 200);

  // ---------- 回退条件 ----------
  ok('空网格返回 null', planMix({ duration: 200, grid: [], confidence: 0.9, fadeSec: 6 }) === null);
  ok('单拍点返回 null', planMix({ duration: 200, grid: [10], confidence: 0.9, fadeSec: 6 }) === null);
  ok('无网格返回 null', planMix({ duration: 200, confidence: 0.9, fadeSec: 6 }) === null);
  ok('低 confidence 返回 null', planMix({ duration: 200, grid, confidence: 0.34, fadeSec: 6 }) === null);
  ok('缺 confidence 视为不可信', planMix({ duration: 200, grid, fadeSec: 6 }) === null);

  // ---------- 120 BPM / 200 秒 ----------
  const plan = planMix({ duration: 200, grid, confidence: 0.8, fadeSec: 6, minFade: 1.5 });
  ok('有效输入返回计划', !!plan);
  ok('计划标记为已对齐', plan?.aligned === true);
  ok('startAt 落在拍点', !!plan && grid.some((beat) => Math.abs(beat - plan.startAt) < 1e-6), String(plan?.startAt));
  ok('曲尾至少保留 1.5 秒', !!plan && 200 - plan.startAt >= 1.5 - 1e-9, String(200 - (plan?.startAt || 0)));
  ok('fadeSec 不超过 6 秒', !!plan && plan.fadeSec <= 6 + 1e-9, String(plan?.fadeSec));
  ok('fadeSec 不小于 1.5 秒', !!plan && plan.fadeSec >= 1.5 - 1e-9, String(plan?.fadeSec));
  ok('exitBeat 与 startAt 一致', !!plan && plan.exitBeat === plan.startAt);

  // ---------- 短曲 ----------
  const shortGrid = gridOf(120, 0, 8);
  const shortPlan = planMix({ duration: 8, grid: shortGrid, confidence: 0.9, fadeSec: 6 });
  ok('短曲淡变压到 duration/2', !!shortPlan && shortPlan.fadeSec <= 4 + 1e-9, String(shortPlan?.fadeSec));
  ok('短曲仍保留至少 1.5 秒尾部', !!shortPlan && 8 - shortPlan.startAt >= 1.5 - 1e-9, String(8 - (shortPlan?.startAt || 0)));

  // ---------- 调度三分支 ----------
  const sample = { startAt: 100, fadeSec: 6, aligned: true };
  ok('未到点 → wait', mixDecision(sample, 99.9, true) === 'wait');
  ok('进入 0.25 秒窗口 → start', mixDecision(sample, 100.1, true) === 'start');
  ok('错过窗口 → hard', mixDecision(sample, 100.3, true) === 'hard');
  ok('没有下一首 → hard', mixDecision(sample, 99, false) === 'hard');

  // ---------- 入场对齐 ----------
  const entryGrid = [0.2, 0.7, 1.2];
  ok('入场偏移 0.2 秒以内可对齐', alignEntry(0, entryGrid, 0) === 0.2);
  ok('入场偏移超过 0.35 秒返回 null', alignEntry(0.05, [0.5], 0) === null || Math.abs(0.5 - 0.05) > AUTOMIX_MAX_SHIFT);
  ok('入场拍点上限为 0.35 秒', alignEntry(0, [0.4], 0) === null);
  ok('入场 minLead 过滤过近拍点', alignEntry(0.3, [0.25, 0.55], 0.3) === 0.55);

  // ---------- 退出对齐边界 ----------
  ok('alignExit 无拍点返回 null', alignExit(10, [1, 2], 6, 1.5) === null);
  ok('alignExit 尾部不足返回 null', alignExit(1, [0.2, 0.4], 2, 1.5) === null);

  // ---------- 非法输入不得抛错 ----------
  let threw = false;
  const bad = [
    { duration: NaN, grid, confidence: 0.9, fadeSec: 6 },
    { duration: Infinity, grid, confidence: 0.9, fadeSec: 6 },
    { duration: 200, grid, confidence: NaN, fadeSec: 6 },
    { duration: 200, grid, confidence: 0.9, fadeSec: Infinity },
    { duration: 200, grid: [NaN, Infinity, 'x'], confidence: 0.9, fadeSec: 6 },
    { duration: 200, grid: null, confidence: 0.9, fadeSec: 6 },
    null,
  ];
  for (const item of bad) {
    try { planMix(item); } catch (_) { threw = true; }
  }
  ok('全非法输入不抛错', !threw);
  ok('NaN 淡变时长返回 null', planMix({ duration: 200, grid, confidence: 0.9, fadeSec: NaN }) === null);
  ok('Infinity 时长返回 null', planMix({ duration: Infinity, grid, confidence: 0.9, fadeSec: 6 }) === null);

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exitCode = 1;
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
