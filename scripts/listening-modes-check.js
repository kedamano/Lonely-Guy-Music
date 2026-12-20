'use strict';
// B6 门禁：听歌模式纯函数（模式解析 / 参数增量 / 节拍脉冲 / 减少动态）
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const target = pathToFileURL(path.join(ROOT, 'renderer/js/listening-modes.js')).href;

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

(async () => {
  const lm = await import(target);
  const {
    MODES, MODE_KEYS, resolveMode, modeParams, pulseAt, motionAllowed, nextMode, clamp01,
    BASS_RANGE, WIDTH_RANGE,
  } = lm;

  // ---------- 模式表 ----------
  ok('导出 5 个模式', MODE_KEYS.length === 5, MODE_KEYS.join(','));
  ok('含关闭模式', !!MODES.off && MODES.off.pulse === 0);
  ['relax', 'focus', 'drive', 'pulse'].forEach((k) => {
    const m = resolveMode(k);
    ok(`resolveMode(${k}) 命中自身`, m === MODES[k]);
    ok(`${k} 带线性图标`, typeof m.icon === 'string' && m.icon.startsWith('i-'));
  });
  ok('未知模式回落 off', resolveMode('nope') === MODES.off);
  ok('undefined 回落 off', resolveMode(undefined) === MODES.off);

  // ---------- 参数增量 ----------
  const base = { bass: 2, width: 1.1 };
  const off = modeParams('off', 0.5, base);
  ok('off 保留用户低音', off.bass === 2);
  ok('off 保留用户宽度', off.width === 1.1);
  ok('off 无脉冲无光晕', off.pulse === 0 && off.glow === 0);

  const snapshot = JSON.stringify(base);
  modeParams('pulse', 0.9, base);
  ok('不修改传入 base', JSON.stringify(base) === snapshot);

  const hot = modeParams('pulse', 1, { bass: 0, width: 1 });
  const cold = modeParams('relax', 1, { bass: 0, width: 1 });
  ok('律动抬低音', hot.bass > 0, String(hot.bass));
  ok('舒缓收窄声场', cold.width < 1, String(cold.width));
  ok('专注削低音', modeParams('focus', 1, { bass: 0, width: 1 }).bass < 0);
  ok('驾驶带脉冲', modeParams('drive', 1, {}).pulse > 0);

  let inRange = true;
  ['off', 'relax', 'focus', 'drive', 'pulse'].forEach((k) => {
    for (const e of [0, 0.4, 1, 5]) {
      for (const b of [{ bass: -20, width: -3 }, { bass: 20, width: 9 }, {}]) {
        const p = modeParams(k, e, b);
        if (!(p.bass >= BASS_RANGE[0] && p.bass <= BASS_RANGE[1])) inRange = false;
        if (!(p.width >= WIDTH_RANGE[0] && p.width <= WIDTH_RANGE[1])) inRange = false;
        if (!(p.pulse >= 0 && p.pulse <= 1)) inRange = false;
        if (!(p.glow >= 0 && p.glow <= 1)) inRange = false;
      }
    }
  });
  ok('所有组合都在安全区间', inRange);

  const nanA = modeParams('pulse', NaN, { bass: 1 });
  const zeroA = modeParams('pulse', 0, { bass: 1 });
  ok('energy=NaN 当 0 处理', JSON.stringify(nanA) === JSON.stringify(zeroA));
  ok('base 缺失时用中性值', modeParams('pulse', 0, undefined).width >= 1);

  // ---------- 节拍脉冲 ----------
  const beat = { bpm: 120, anchor: 0 };
  ok('bpm=0 无脉冲', pulseAt(1, { bpm: 0, anchor: 0 }, 1) === 0);
  ok('bpm 缺失无脉冲', pulseAt(1, undefined, 1) === 0);
  ok('bpm=NaN 无脉冲', pulseAt(1, { bpm: NaN }, 1) === 0);

  const onBeat = pulseAt(0, beat, 1);
  ok('拍点脉冲最强', onBeat > 0.9, String(onBeat));
  ok('拍间衰减', pulseAt(0.25, beat, 1) < onBeat);
  ok('下个拍点重新最强', Math.abs(pulseAt(1, beat, 1) - onBeat) < 1e-9);
  ok('负时间不抛错且有界', pulseAt(-3, beat, 1) >= 0 && pulseAt(-3, beat, 1) <= 1);
  ok('非有限时间不抛错', Number.isFinite(pulseAt(Infinity, beat, 1)));

  const loud = pulseAt(0, beat, 1);
  const quiet = pulseAt(0, beat, 0);
  ok('能量越高脉冲越强', loud > quiet, `${quiet} -> ${loud}`);

  // ---------- 减少动态 ----------
  ok('注入 reducedMotion 时脉冲归零', pulseAt(0, beat, 1, { reducedMotion: true }) === 0);
  ok('anim=off 时脉冲归零', pulseAt(0, beat, 1, { anim: 'off' }) === 0);
  ok('静态光晕不受动效开关影响', modeParams('relax', 1, {}).glow > 0);

  ok('motionAllowed 默认允许', motionAllowed({}) === true);
  ok('motionAllowed 识别 off', motionAllowed({ anim: 'off' }) === false);
  ok('motionAllowed 识别 reduce', motionAllowed({ reduce: true }) === false);

  // ---------- 轮换 ----------
  ok('nextMode 前进', nextMode('off') === 'relax');
  ok('nextMode 回环', nextMode(MODE_KEYS[MODE_KEYS.length - 1]) === 'off');
  ok('nextMode 容错未知 key', nextMode('nope') === MODE_KEYS[0]);

  ok('clamp01 夹紧', clamp01(-1) === 0 && clamp01(2) === 1 && clamp01(NaN) === 0);

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
