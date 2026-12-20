'use strict';
/**
 * FFmpeg faststart 重排回归。
 *
 * 不依赖真实 FFmpeg：用注入的 spawn 假实现断言命令行参数、超时、
 * ENOENT/EACCES、路径穿越拒绝与 .part 清理。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const ffmpeg = require('../server/ffmpeg');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`);
  }
}
function eq(name, actual, expected) {
  ok(name, actual === expected, `actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
}

function fakeChild({ stdout = '', stderr = '', code = 0, hang = false, error = null, onSpawn = null } = {}) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.kill = () => { child.killed = true; };
  process.nextTick(() => {
    if (onSpawn) onSpawn();
    if (error) {
      child.emit('error', error);
      return;
    }
    if (hang) return;
    if (stdout) child.stdout.emit('data', Buffer.from(stdout));
    if (stderr) child.stderr.emit('data', Buffer.from(stderr));
    child.emit('close', code);
  });
  return child;
}

function makeSpawn(behavior, calls) {
  return (bin, args, opts) => {
    calls.push({ bin, args, opts });
    return fakeChild(typeof behavior === 'function' ? behavior(bin, args) : behavior);
  };
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'guman-ffmpeg-'));
const DATA = path.join(TMP, 'data');
const INPUT = path.join(DATA, 'in.mp4');
const OUTPUT = path.join(DATA, 'out.mp4');
const PART = `${OUTPUT}.part`;
const BIN = path.join(TMP, 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');

async function main() {
  delete process.env.GUMAN_FFMPEG;

  // ---------- 二进制解析 ----------
  eq('未配置时返回空路径', ffmpeg.resolveBin(''), '');
  eq('相对路径被忽略', ffmpeg.resolveBin('ffmpeg'), '');
  process.env.GUMAN_FFMPEG = BIN;
  eq('环境变量优先于入参', ffmpeg.resolveBin(path.join(TMP, 'other.exe')), path.normalize(BIN));
  process.env.GUMAN_FFMPEG = 'relative/ffmpeg.exe';
  eq('环境变量相对路径被忽略', ffmpeg.resolveBin(''), '');
  delete process.env.GUMAN_FFMPEG;
  eq('入参绝对路径生效', ffmpeg.resolveBin(BIN), path.normalize(BIN));

  // ---------- probe ----------
  let calls = [];
  let info = await ffmpeg.probe(BIN, {
    spawn: makeSpawn({ stdout: 'ffmpeg version 7.1-full Copyright (c) 2000-2024\n' }, calls),
  });
  ok('probe 使用 -version', calls.length === 1 && calls[0].args.length === 1 && calls[0].args[0] === '-version');
  eq('probe 解析版本号', info.version, '7.1-full');
  ok('probe 可用', info.available === true && info.path === path.normalize(BIN));

  calls = [];
  info = await ffmpeg.probe(BIN, {
    spawn: makeSpawn({ error: Object.assign(new Error('missing'), { code: 'ENOENT' }) }, calls),
  });
  ok('ENOENT 归为不可用', info.available === false && info.reason === 'not-found');

  info = await ffmpeg.probe(BIN, {
    spawn: makeSpawn({ error: Object.assign(new Error('denied'), { code: 'EACCES' }) }, calls),
  });
  ok('EACCES 归为不可用', info.available === false && info.reason === 'permission-denied');

  const hangingProbe = fakeChild({ hang: true });
  info = await ffmpeg.probe(BIN, { spawn: () => hangingProbe, timeoutMs: 30 });
  ok('probe 超时返回 timeout', info.available === false && info.reason === 'timeout');
  ok('probe 超时会 kill 子进程', hangingProbe.killed === true);

  info = await ffmpeg.probe(BIN, { spawn: makeSpawn({ code: 1, stderr: 'boom' }, calls) });
  ok('probe 非零退出归为不可用', info.available === false && info.reason === 'exit-1');

  info = await ffmpeg.probe('', { spawn: () => { throw new Error('should not spawn'); } });
  ok('未配置不启动子进程', info.available === false && info.path === '');

  // ---------- remux 短路 ----------
  calls = [];
  let result = await ffmpeg.remuxFaststart(INPUT, OUTPUT, {
    enabled: false, binPath: BIN, dataDir: DATA, spawn: makeSpawn({}, calls),
  });
  ok('关闭时返回 disabled', result.ok === false && result.reason === 'disabled');
  eq('关闭时不启动子进程', calls.length, 0);

  result = await ffmpeg.remuxFaststart(INPUT, OUTPUT, { dataDir: DATA, spawn: makeSpawn({}, calls) });
  ok('未配置返回 not-configured', result.ok === false && result.reason === 'not-configured');
  eq('未配置不启动子进程', calls.length, 0);

  // ---------- remux 路径边界 ----------
  const outside = path.resolve(path.join(TMP, '..', '..', '..', 'evil.mp4'));
  result = await ffmpeg.remuxFaststart(outside, OUTPUT, { binPath: BIN, dataDir: DATA, spawn: makeSpawn({}, calls) });
  ok('相对/越界输入被拒绝', result.ok === false && result.reason === 'invalid-input');

  result = await ffmpeg.remuxFaststart(INPUT, outside, { binPath: BIN, dataDir: DATA, spawn: makeSpawn({}, calls) });
  ok('越界输出被拒绝', result.ok === false && result.reason === 'invalid-output');

  result = await ffmpeg.remuxFaststart(INPUT, INPUT, { binPath: BIN, dataDir: DATA, spawn: makeSpawn({}, calls) });
  ok('输入输出相同被拒绝', result.ok === false && result.reason === 'same-path');
  eq('路径校验失败不启动子进程', calls.length, 0);

  // ---------- remux 成功 ----------
  calls = [];
  result = await ffmpeg.remuxFaststart(INPUT, OUTPUT, {
    binPath: BIN,
    dataDir: DATA,
    spawn: makeSpawn({ code: 0, onSpawn: () => fs.writeFileSync(PART, 'remuxed') }, calls),
  });
  ok('成功返回绝对输出路径', result.ok === true && result.output === path.resolve(OUTPUT));
  eq('成功写出目标文件', fs.readFileSync(OUTPUT, 'utf8'), 'remuxed');
  ok('成功后 .part 已清理', !fs.existsSync(PART));

  const args = calls[0].args;
  ok('固定使用 -c copy', args.includes('-c') && args[args.indexOf('-c') + 1] === 'copy');
  ok('固定使用 +faststart', args.includes('-movflags') && args[args.indexOf('-movflags') + 1] === '+faststart');
  ok('不出现任何转码参数', !args.some((a) => /^-c:[av]$/.test(a) || /^-codec(:|$)/.test(a)));
  ok('不出现裁剪/滤镜参数', !args.some((a) => ['-vn', '-an', '-filter', '-filter_complex', '-r', '-b:a'].includes(a)));
  ok('输出先写 .part', args[args.length - 1] === PART);
  ok('输入路径进入命令行', args[args.indexOf('-i') + 1] === path.resolve(INPUT));

  // ---------- remux 失败清理 ----------
  result = await ffmpeg.remuxFaststart(INPUT, OUTPUT, {
    binPath: BIN,
    dataDir: DATA,
    spawn: makeSpawn({ code: 2, onSpawn: () => fs.writeFileSync(PART, 'broken') }, calls),
  });
  ok('非零退出返回 exit-2', result.ok === false && result.reason === 'exit-2' && result.code === 2);
  ok('失败删除 .part', !fs.existsSync(PART));

  const hangingRemux = fakeChild({ hang: true });
  result = await ffmpeg.remuxFaststart(INPUT, OUTPUT, {
    binPath: BIN, dataDir: DATA, spawn: () => hangingRemux, timeoutMs: 30,
  });
  ok('重排超时返回 timeout', result.ok === false && result.reason === 'timeout');
  ok('重排超时会 kill 子进程', hangingRemux.killed === true);
  ok('超时后 .part 已清理', !fs.existsSync(PART));

  result = await ffmpeg.remuxFaststart(INPUT, OUTPUT, {
    binPath: BIN, dataDir: DATA, spawn: () => { throw new Error('spawn exploded'); },
  });
  ok('spawn 抛错返回 spawn-error', result.ok === false && result.reason === 'spawn-error');

  console.log(`\n${fail ? '✗' : '✓'} ffmpeg-check：${pass} 通过 / ${fail} 失败\n`);
  if (fail) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  });
