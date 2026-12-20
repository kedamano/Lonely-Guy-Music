'use strict';
/**
 * 可选 FFmpeg faststart 重排。
 *
 * 只做一件事：把 moov 在文件尾部、拖动进度要整段回读的 MP4 重排为
 * `+faststart`。参数固定 `-c copy -movflags +faststart`，不转码、
 * 不裁剪、不做音频增强；FFmpeg 由用户自备，未配置时静默不可用。
 *
 * 路径边界：只接受绝对路径，且必须落在用户数据目录或系统临时目录内。
 * 输出先写 `<output>.part`，成功后再改名，失败清理半成品。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PROBE_TIMEOUT_MS = 10 * 1000;
const REMUX_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_CAPTURE = 16 * 1024;
const SPAWN_OPTS = { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true };

/**
 * 二进制优先级：GUMAN_FFMPEG → 调用方传入。
 * 两者都必须是绝对路径；相对路径（含 PATH 查找）一律忽略，
 * 避免工作目录里的同名文件被意外执行。
 */
function resolveBin(binPath) {
  const env = String(process.env.GUMAN_FFMPEG || '').trim();
  if (env && path.isAbsolute(env)) return path.normalize(env);
  const given = String(binPath == null ? '' : binPath).trim();
  return given && path.isAbsolute(given) ? path.normalize(given) : '';
}

function spawnSafe(spawnFn, bin, args) {
  try {
    return spawnFn(bin, args, SPAWN_OPTS);
  } catch (_) {
    return null;
  }
}

/**
 * 探测 FFmpeg 是否可用。
 *
 * @param {string} binPath 设置页填写的绝对路径
 * @param {{ spawn?: Function, timeoutMs?: number }} [opts] 测试注入
 * @returns {Promise<{ available: boolean, version: string, path: string, reason?: string }>}
 */
function probe(binPath, opts = {}) {
  const bin = resolveBin(binPath);
  if (!bin) return Promise.resolve({ available: false, version: '', path: '' });

  const spawnFn = typeof opts.spawn === 'function' ? opts.spawn : spawn;
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : PROBE_TIMEOUT_MS;

  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    let stderr = '';
    let child = null;
    let timer = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ available: false, version: '', path: bin, ...result });
    };

    child = spawnSafe(spawnFn, bin, ['-version']);
    if (!child || !child.stdout || typeof child.stdout.on !== 'function') {
      finish({ reason: 'spawn-error' });
      return;
    }

    child.stdout.on('data', (chunk) => {
      if (settled || stdout.length >= MAX_CAPTURE) return;
      stdout += String(chunk).slice(0, MAX_CAPTURE - stdout.length);
    });
    if (child.stderr && typeof child.stderr.on === 'function') {
      child.stderr.on('data', (chunk) => {
        if (settled || stderr.length >= MAX_CAPTURE) return;
        stderr += String(chunk).slice(0, MAX_CAPTURE - stderr.length);
      });
    }
    if (typeof child.on === 'function') {
      child.on('error', (err) => {
        const code = err && err.code;
        finish({
          reason: code === 'ENOENT' ? 'not-found' : code === 'EACCES' ? 'permission-denied' : 'spawn-error',
        });
      });
      child.on('close', (code) => {
        if (settled) return;
        if (code !== 0) {
          finish({ reason: `exit-${code == null ? 'unknown' : code}` });
          return;
        }
        const text = stdout.trim() || stderr.trim();
        const matched = text.match(/^ffmpeg version\s+(\S+)/im);
        const version = matched ? matched[1] : (text.split(/\r?\n/)[0] || '').trim();
        finish({ available: true, version });
      });
    }

    timer = setTimeout(() => {
      try {
        if (child && typeof child.kill === 'function') child.kill();
      } catch (_) { /* 进程可能已退出 */ }
      finish({ reason: 'timeout' });
    }, timeoutMs);
  });
}

function allowedRoots(opts) {
  const dataDir = String(opts.dataDir || process.env.GUMAN_USER_DATA || path.join(__dirname, '../userData'));
  const roots = [path.resolve(dataDir), path.resolve(os.tmpdir())];
  return roots.filter((root, i) => roots.indexOf(root) === i);
}

function isInside(target, roots) {
  return roots.some((root) => {
    const rel = path.relative(root, target);
    if (!rel) return true;
    if (path.isAbsolute(rel)) return false;
    return rel !== '..' && !rel.startsWith(`..${path.sep}`);
  });
}

function removeQuietly(file) {
  try {
    fs.rmSync(file, { force: true });
  } catch (_) { /* 清理失败不覆盖真实错误 */ }
}

/**
 * 把 MP4 重排为 faststart。
 *
 * @param {string} input 绝对路径
 * @param {string} output 绝对路径
 * @param {{ enabled?: boolean, binPath?: string, dataDir?: string, spawn?: Function, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: true, output: string } | { ok: false, reason: string, code?: number }>}
 */
function remuxFaststart(input, output, opts = {}) {
  return new Promise((resolve) => {
    if (opts.enabled === false) {
      resolve({ ok: false, reason: 'disabled' });
      return;
    }
    const bin = resolveBin(opts.binPath);
    if (!bin) {
      resolve({ ok: false, reason: 'not-configured' });
      return;
    }

    const roots = allowedRoots(opts);
    const inputPath = typeof input === 'string' && path.isAbsolute(input) ? path.resolve(input) : '';
    const outputPath = typeof output === 'string' && path.isAbsolute(output) ? path.resolve(output) : '';
    if (!inputPath || !isInside(inputPath, roots)) {
      resolve({ ok: false, reason: 'invalid-input' });
      return;
    }
    if (!outputPath || !isInside(outputPath, roots)) {
      resolve({ ok: false, reason: 'invalid-output' });
      return;
    }
    if (inputPath === outputPath) {
      resolve({ ok: false, reason: 'same-path' });
      return;
    }

    const partPath = `${outputPath}.part`;
    try {
      fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    } catch (_) { /* 由 spawn 报出可读错误 */ }
    removeQuietly(partPath);

    const spawnFn = typeof opts.spawn === 'function' ? opts.spawn : spawn;
    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : REMUX_TIMEOUT_MS;
    const args = [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', inputPath,
      '-c', 'copy',
      '-movflags', '+faststart',
      partPath,
    ];

    const child = spawnSafe(spawnFn, bin, args);
    if (!child || typeof child.on !== 'function') {
      removeQuietly(partPath);
      resolve({ ok: false, reason: 'spawn-error' });
      return;
    }

    let settled = false;
    let timer = null;

    const fail = (reason, code) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      removeQuietly(partPath);
      resolve(code == null ? { ok: false, reason } : { ok: false, reason, code });
    };

    child.on('error', (err) => {
      const code = err && err.code;
      fail(code === 'ENOENT' ? 'not-found' : code === 'EACCES' ? 'permission-denied' : 'spawn-error');
    });
    child.on('close', (code) => {
      if (settled) {
        removeQuietly(partPath);
        return;
      }
      if (code !== 0) {
        fail(`exit-${code == null ? 'unknown' : code}`, code);
        return;
      }
      try {
        fs.renameSync(partPath, outputPath);
      } catch (err) {
        // Windows 的 rename 不覆盖既有文件：先删旧目标再重试一次。
        if (err && (err.code === 'EEXIST' || err.code === 'EPERM')) {
          removeQuietly(outputPath);
          try {
            fs.renameSync(partPath, outputPath);
          } catch (_) {
            fail('rename-failed');
            return;
          }
        } else {
          fail('rename-failed');
          return;
        }
      }
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ ok: true, output: outputPath });
    });

    timer = setTimeout(() => {
      try {
        if (typeof child.kill === 'function') child.kill();
      } catch (_) { /* 进程可能已退出 */ }
      fail('timeout');
    }, timeoutMs);
  });
}

module.exports = { probe, remuxFaststart, resolveBin };
