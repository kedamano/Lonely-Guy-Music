'use strict';
// B3 门禁：能量包络、起音强度、拍点检测、BPM 估计与拍点网格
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
  const beat = await import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'js', 'beat.js')).href);

  const zeros = new Float32Array(80000);
  const zeroEnv = beat.energyEnvelope(zeros, 8000, 0.02);
  ok('空输入返回空包络', beat.energyEnvelope([], 8000, 0.02).length === 0);
  ok('非法采样率返回空包络', beat.energyEnvelope(zeros, 0, 0.02).length === 0);
  ok('全零包络全 0', zeroEnv.length > 0 && zeroEnv.every((v) => v === 0));
  ok('包络为 Float32Array', zeroEnv instanceof Float32Array);

  const constant = new Float32Array(80000).fill(0.5);
  const constEnv = beat.energyEnvelope(constant, 8000, 0.02);
  ok('常数信号 RMS = 0.5', constEnv.length > 0 && near(constEnv[10], 0.5, 1e-5));
  const constOnsets = beat.onsetStrength(constEnv);
  ok('常数信号差分全 0', constOnsets.length === constEnv.length && constOnsets.every((v) => v === 0));
  ok('首帧起音强度为 0', constOnsets[0] === 0);
  ok('空包络起音为空', beat.onsetStrength(new Float32Array(0)).length === 0);

  const sampleRate = 8000;
  const duration = 10;
  const clickSignal = new Float32Array(sampleRate * duration);
  for (let t = 0; t < duration; t += 0.5) {
    const start = Math.round(t * sampleRate);
    const end = Math.min(clickSignal.length, start + Math.round(0.03 * sampleRate));
    for (let i = start; i < end; i++) clickSignal[i] = Math.sin((i - start) * 0.9) * 0.9;
  }
  const hop = 0.01;
  const clickEnv = beat.energyEnvelope(clickSignal, sampleRate, hop, 0.03);
  const clickStrength = beat.onsetStrength(clickEnv);
  const onsets = beat.detectOnsets(clickStrength, hop);
  const bpmResult = beat.estimateBpm(onsets, duration);
  ok('120 BPM 合成信号检测到拍点', onsets.length >= 16, `实际 ${onsets.length}`);
  ok('120 BPM 误差在 118..122', bpmResult.bpm >= 118 && bpmResult.bpm <= 122, `实际 ${bpmResult.bpm}`);
  ok('拍点结果升序', onsets.every((v, i) => i === 0 || v >= onsets[i - 1]));
  ok('全零信号无拍点', beat.detectOnsets(beat.onsetStrength(zeroEnv), hop).length === 0);

  const fastOnsets = [];
  for (let t = 0; t < 10; t += 0.2) fastOnsets.push(t);
  const fast = beat.estimateBpm(fastOnsets, 10);
  ok('300 BPM 折叠到 150 附近', fast.bpm >= 148 && fast.bpm <= 152, `实际 ${fast.bpm}`);
  ok('合理拍点 confidence 为 1', near(bpmResult.confidence, 1));
  ok('少于 4 个拍点 BPM 为 0', beat.estimateBpm([0, 1, 2], 3).bpm === 0);
  ok('少于 4 个拍点 confidence 为 0', beat.estimateBpm([0, 1, 2], 3).confidence === 0);
  ok('NaN 拍点不抛错', beat.estimateBpm([0, NaN, 1, Infinity, 2, 3], 4).bpm >= 0);

  const grid = beat.beatGrid(0.25, 120, 4);
  ok('拍点网格从 anchor 起', grid.length === 8 && near(grid[0], 0.25) && near(grid[1], 0.75));
  ok('非法 BPM 返回空网格', beat.beatGrid(0, 0, 10).length === 0);
  ok('纳秒输入不抛错', Array.isArray(beat.beatGrid(NaN, Infinity, Infinity)));
  ok('最近拍点取最近值', near(beat.nearestBeat(0.7, grid), 0.75));
  ok('空网格最近拍点为 null', beat.nearestBeat(1, []) === null);
  ok('nan 最近拍点为 null', beat.nearestBeat(NaN, grid) === null);

  console.log(`\n${fail ? '✗' : '✓'} beat：${pass} 通过 / ${fail} 失败\n`);
  process.exit(fail ? 1 : 0);
})();
