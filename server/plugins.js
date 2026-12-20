'use strict';
/**
 * 本地插件宿主。
 *
 * 每个插件运行在独立的 vm 上下文里，只注入四项业务能力与宿主托管的定时器。
 * vm 不是安全沙箱：它不能阻止恶意代码耗尽 CPU / 内存，也不能作为运行不可信
 * 代码的保证。这里的目标是限制误用面，并保证单个插件的同步异常不会拖垮主进程。
 */

const vm = require('vm');

const MAX_CODE_BYTES = 256 * 1024;
const MAX_NOTIFY_CHARS = 200;
const MAX_ERROR_CHARS = 400;
const MAX_VAR_BYTES = 16 * 1024;
const MAX_TIMER_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 1000;
const ID_RE = /^[a-z0-9_-]{1,32}$/;
const VAR_KEY_RE = /^[A-Za-z0-9_.-]{1,64}$/;

function text(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function errorText(error) {
  if (error instanceof Error) return text(error.message || error.name, MAX_ERROR_CHARS);
  return text(error, MAX_ERROR_CHARS);
}

function normalizeLyric(payload) {
  if (typeof payload === 'string') return payload.slice(0, 256 * 1024);
  if (payload && typeof payload.text === 'string') return payload.text.slice(0, 256 * 1024);
  if (Array.isArray(payload)) {
    return payload
      .map((line) => (line && typeof line.text === 'string' ? line.text : ''))
      .filter(Boolean)
      .join('\n')
      .slice(0, 256 * 1024);
  }
  return '';
}

function normalizeTrack(payload) {
  const source = payload && payload.track ? payload.track : payload;
  if (!source || typeof source !== 'object') return Object.freeze({});
  const duration = Number(source.duration);
  return Object.freeze({
    id: text(source.id, 128),
    platform: text(source.platform, 32),
    title: text(source.name || source.title, 256),
    artist: text(source.artist, 256),
    album: text(source.album, 256),
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
  });
}

/**
 * 创建插件宿主。测试可注入 setVar / notify / timeoutMs。
 *
 * @param {{ setVar?: (key: string, value: unknown) => void, notify?: (item: object) => void, timeoutMs?: number }} [options]
 */
function createPluginHost(options = {}) {
  const plugins = new Map();
  const variables = new Map();
  const pendingNotifications = [];
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;

  function clearTimers(record) {
    for (const timer of record.timers) {
      clearTimeout(timer);
      clearInterval(timer);
    }
    record.timers.clear();
  }

  function disableRecord(record, error) {
    if (!record || record.disabled) return;
    record.disabled = true;
    record.error = errorText(error) || '插件回调执行失败';
    record.callbacks.clear();
    record.lyric = '';
    record.track = Object.freeze({});
    record.context = null;
    clearTimers(record);
  }

  function invoke(record, callback, payload) {
    if (!record || record.disabled || typeof callback !== 'function') return;
    try {
      const result = callback(payload);
      if (result && typeof result.then === 'function') {
        result.catch((error) => disableRecord(record, error));
      }
    } catch (error) {
      disableRecord(record, error);
    }
  }

  function addTimer(record, kind, callback, delay, args) {
    if (record.disabled) return null;
    if (typeof callback !== 'function') throw new TypeError('timer callback must be a function');
    const ms = Math.max(0, Math.min(MAX_TIMER_MS, Number(delay) || 0));
    let timer = null;
    const run = () => {
      // timeout 是一次性的；interval 必须留在集合里，卸载时才能清掉。
      if (kind === 'timeout') record.timers.delete(timer);
      if (record.disabled) {
        if (kind === 'interval') {
          clearInterval(timer);
          record.timers.delete(timer);
        }
        return;
      }
      try {
        callback(...args);
      } catch (error) {
        disableRecord(record, error);
      }
    };
    timer = kind === 'interval' ? setInterval(run, ms) : setTimeout(run, ms);
    record.timers.add(timer);
    return timer;
  }

  function clearTimer(record, timer) {
    if (!record || timer == null) return;
    record.timers.delete(timer);
    clearTimeout(timer);
    clearInterval(timer);
  }

  function validateMeta(meta) {
    if (!meta || typeof meta !== 'object') return { ok: false, reason: 'invalid-meta' };
    const id = text(meta.id, 64);
    if (!ID_RE.test(id)) return { ok: false, reason: 'invalid-id' };
    const name = text(meta.name, 80);
    if (!name || name.length > 40) return { ok: false, reason: 'invalid-name' };
    return {
      ok: true,
      meta: {
        id,
        name,
        description: text(meta.description, 160),
        author: text(meta.author, 60),
      },
    };
  }

  /**
   * 加载插件。enabled 必须由调用方显式传入 true，避免仅凭请求体缺省就启用。
   */
  function loadPlugin(meta, code, loadOptions = {}) {
    if (loadOptions.enabled !== true) return { ok: false, reason: 'disabled' };

    const checked = validateMeta(meta);
    if (!checked.ok) return checked;
    if (typeof code !== 'string') return { ok: false, reason: 'invalid-code' };
    if (Buffer.byteLength(code, 'utf8') > MAX_CODE_BYTES) return { ok: false, reason: 'code-too-large' };
    if (plugins.has(checked.meta.id)) return { ok: false, reason: 'duplicate-id' };

    const record = {
      ...checked.meta,
      loadedAt: Date.now(),
      disabled: false,
      error: '',
      context: null,
      callbacks: new Set(),
      timers: new Set(),
      lyric: '',
      track: Object.freeze({}),
    };
    plugins.set(record.id, record);

    const api = {
      onTrackChange(callback) {
        if (record.disabled) throw new Error('plugin is disabled');
        if (typeof callback !== 'function') throw new TypeError('onTrackChange expects a function');
        record.callbacks.add(callback);
      },
      getLyric() {
        return record.lyric;
      },
      notify(value) {
        if (record.disabled) return;
        const message = text(value, MAX_NOTIFY_CHARS);
        if (!message) return;
        const item = { pluginId: record.id, pluginName: record.name, text: message };
        pendingNotifications.push(item);
        if (typeof options.notify === 'function') options.notify(item);
      },
      setVar(key, value) {
        const name = text(key, 96);
        if (!VAR_KEY_RE.test(name)) throw new TypeError('invalid variable key');
        let serialized;
        try {
          serialized = JSON.stringify(value);
        } catch (_) {
          throw new TypeError('variable value must be JSON serializable');
        }
        if (serialized == null) serialized = 'null';
        if (Buffer.byteLength(serialized, 'utf8') > MAX_VAR_BYTES) {
          throw new RangeError('variable value is too large');
        }
        const storageKey = `plugin:${record.id}:${name}`;
        variables.set(storageKey, JSON.parse(serialized));
        if (typeof options.setVar === 'function') options.setVar(storageKey, JSON.parse(serialized));
      },
      setTimeout(callback, delay, ...args) {
        return addTimer(record, 'timeout', callback, delay, args);
      },
      clearTimeout(timer) {
        clearTimer(record, timer);
      },
      setInterval(callback, delay, ...args) {
        return addTimer(record, 'interval', callback, delay, args);
      },
      clearInterval(timer) {
        clearTimer(record, timer);
      },
    };

    try {
      const sandbox = Object.create(null);
      for (const [key, value] of Object.entries(api)) {
        Object.defineProperty(sandbox, key, {
          value,
          enumerable: true,
          writable: false,
          configurable: false,
        });
      }
      const context = vm.createContext(sandbox, { name: `plugin:${record.id}` });
      record.context = context;
      const script = new vm.Script(code, { filename: `plugin-${record.id}.js`, displayErrors: true });
      script.runInContext(context, { timeout: timeoutMs });
      return { ok: true, id: record.id };
    } catch (error) {
      plugins.delete(record.id);
      record.disabled = true;
      record.context = null;
      clearTimers(record);
      return {
        ok: false,
        reason: error && error.name === 'SyntaxError' ? 'compile-error' : 'runtime-error',
        message: errorText(error),
      };
    }
  }

  function unloadPlugin(id) {
    const record = plugins.get(String(id || ''));
    if (!record) return false;
    record.disabled = true;
    record.callbacks.clear();
    record.lyric = '';
    record.track = Object.freeze({});
    record.context = null;
    clearTimers(record);
    plugins.delete(record.id);
    for (const key of variables.keys()) {
      if (key.startsWith(`plugin:${record.id}:`)) variables.delete(key);
    }
    return true;
  }

  function listPlugins() {
    return Array.from(plugins.values(), (record) => ({
      id: record.id,
      name: record.name,
      description: record.description,
      author: record.author,
      loadedAt: record.loadedAt,
      enabled: !record.disabled,
      error: record.error,
    }));
  }

  function dispatch(event, payload) {
    if (event !== 'trackChange' && event !== 'lyric') return;
    for (const record of plugins.values()) {
      if (record.disabled) continue;
      if (event === 'trackChange') {
        record.track = normalizeTrack(payload);
        for (const callback of Array.from(record.callbacks)) invoke(record, callback, record.track);
      } else {
        record.lyric = normalizeLyric(payload);
      }
    }
  }

  function drainNotifications() {
    return pendingNotifications.splice(0);
  }

  return {
    loadPlugin,
    unloadPlugin,
    listPlugins,
    dispatch,
    drainNotifications,
  };
}

module.exports = {
  createPluginHost,
  MAX_CODE_BYTES,
  MAX_NOTIFY_CHARS,
};
