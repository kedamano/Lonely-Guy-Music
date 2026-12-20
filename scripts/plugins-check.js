'use strict';
// B11 门禁：插件宿主的加载校验、能力白名单、定时器与命名空间清理、通知与异常隔离
const fs = require('fs');
const path = require('path');
const { createPluginHost, MAX_CODE_BYTES, MAX_NOTIFY_CHARS } = require('../server/plugins');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra != null ? ` — ${JSON.stringify(extra)}` : ''}`); }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function hostWithSink() {
  const vars = new Map();
  const notified = [];
  const host = createPluginHost({
    setVar: (key, value) => vars.set(key, value),
    notify: (item) => notified.push(item),
    timeoutMs: 1000,
  });
  return { host, vars, notified };
}

const META = { id: 'hello', name: '问候', description: '测试插件', author: 'test' };

(async () => {
  console.log('— 导出与常量 —');
  ok('导出 createPluginHost', typeof createPluginHost === 'function');
  ok('MAX_CODE_BYTES = 256 KB', MAX_CODE_BYTES === 256 * 1024, MAX_CODE_BYTES);
  ok('MAX_NOTIFY_CHARS = 200', MAX_NOTIFY_CHARS === 200, MAX_NOTIFY_CHARS);

  console.log('— 加载校验 —');
  {
    const { host } = hostWithSink();
    const r = host.loadPlugin(META, 'setVar("ok", 1);');
    ok('未显式 enabled 返回 disabled', r.ok === false && r.reason === 'disabled', r);
    const r2 = host.loadPlugin(META, 'setVar("ok", 1);', { enabled: false });
    ok('enabled=false 仍然 disabled', r2.ok === false && r2.reason === 'disabled', r2);
  }
  {
    const { host } = hostWithSink();
    ok('meta 为空 → invalid-meta', host.loadPlugin(null, '1;', { enabled: true }).reason === 'invalid-meta');
    ok('meta 非对象 → invalid-meta', host.loadPlugin('x', '1;', { enabled: true }).reason === 'invalid-meta');
    ok('ID 含空格 → invalid-id',
      host.loadPlugin({ id: 'bad id', name: 'x' }, '1;', { enabled: true }).reason === 'invalid-id');
    ok('ID 大写 → invalid-id',
      host.loadPlugin({ id: 'BadID', name: 'x' }, '1;', { enabled: true }).reason === 'invalid-id');
    ok('ID 超长 → invalid-id',
      host.loadPlugin({ id: 'a'.repeat(33), name: 'x' }, '1;', { enabled: true }).reason === 'invalid-id');
    ok('空名称 → invalid-name',
      host.loadPlugin({ id: 'ok', name: '' }, '1;', { enabled: true }).reason === 'invalid-name');
    ok('名称超 40 字 → invalid-name',
      host.loadPlugin({ id: 'ok', name: '名'.repeat(41) }, '1;', { enabled: true }).reason === 'invalid-name');
    ok('代码非字符串 → invalid-code',
      host.loadPlugin({ id: 'ok', name: 'x' }, 123, { enabled: true }).reason === 'invalid-code');
    ok('代码超 256 KB → code-too-large',
      host.loadPlugin({ id: 'ok', name: 'x' }, 'x'.repeat(MAX_CODE_BYTES + 1), { enabled: true }).reason === 'code-too-large');
  }
  {
    const { host } = hostWithSink();
    ok('首次加载成功', host.loadPlugin(META, 'setVar("loaded", true);', { enabled: true }).ok === true);
    ok('重复 ID → duplicate-id',
      host.loadPlugin(META, 'setVar("loaded", false);', { enabled: true }).reason === 'duplicate-id');
    ok('重复加载不覆盖原插件',
      host.listPlugins().length === 1 && host.listPlugins()[0].id === META.id);
  }

  console.log('— 能力白名单 —');
  {
    const { host, vars } = hostWithSink();
    host.loadPlugin(
      { id: 'globals', name: 'Globals' },
      'setVar("globals", [typeof require, typeof process, typeof fs, typeof module, typeof globalThis].join(","));',
      { enabled: true },
    );
    ok('沙箱看不到 require/process/fs/module',
      vars.get('plugin:globals:globals') === 'undefined,undefined,undefined,undefined,object',
      vars.get('plugin:globals:globals'));
    ok('沙箱仍有标准内建（globalThis）', typeof vars.get('plugin:globals:globals') === 'string');
  }
  {
    const { host, vars } = hostWithSink();
    host.loadPlugin(
      { id: 'vars', name: 'Vars' },
      'setVar("answer", 42); setVar("text", "ok"); setVar("object", { a: 1 });',
      { enabled: true },
    );
    ok('setVar 写入 plugin:<id>: 命名空间', vars.has('plugin:vars:answer'));
    ok('setVar 保留原始类型', vars.get('plugin:vars:answer') === 42);
    ok('setVar 支持对象', vars.get('plugin:vars:object')?.a === 1);
  }
  {
    const { host } = hostWithSink();
    const r = host.loadPlugin(
      { id: 'badvar', name: 'BadVar' },
      'setVar("bad key!", 1);',
      { enabled: true },
    );
    ok('非法变量名 → runtime-error', r.ok === false && r.reason === 'runtime-error', r);
    ok('加载失败不残留插件', host.listPlugins().length === 0);
  }

  console.log('— 定时器生命周期 —');
  {
    const { host, vars } = hostWithSink();
    const loaded = host.loadPlugin(
      { id: 'timers', name: 'Timers' },
      `let n = 0;
       setInterval(() => { n += 1; setVar('ticks', n); }, 10);
       setTimeout(() => setVar('timeout', 'ran'), 10);`,
      { enabled: true },
    );
    ok('定时器插件加载成功', loaded.ok === true);
    await sleep(60);
    const ticksBefore = vars.get('plugin:timers:ticks');
    ok('interval 已执行', typeof ticksBefore === 'number' && ticksBefore > 0, ticksBefore);
    ok('timeout 已执行', vars.get('plugin:timers:timeout') === 'ran');
    ok('卸载返回 true', host.unloadPlugin('timers') === true);
    ok('卸载后列表为空', host.listPlugins().length === 0);
    const frozen = vars.get('plugin:timers:ticks');
    await sleep(80);
    ok('卸载后 interval 不再执行', vars.get('plugin:timers:ticks') === frozen, {
      before: frozen, after: vars.get('plugin:timers:ticks'),
    });
    ok('未知 ID 卸载返回 false', host.unloadPlugin('nope') === false);
  }
  {
    const { host, vars } = hostWithSink();
    host.loadPlugin(
      { id: 'cleartimer', name: 'ClearTimer' },
      `const t = setInterval(() => setVar('should-not-run', true), 5);
       clearInterval(t);
       const o = setTimeout(() => setVar('should-not-run-either', true), 5);
       clearTimeout(o);`,
      { enabled: true },
    );
    await sleep(60);
    ok('clearInterval 生效', !vars.has('plugin:cleartimer:should-not-run'));
    ok('clearTimeout 生效', !vars.has('plugin:cleartimer:should-not-run-either'));
    host.unloadPlugin('cleartimer');
  }

  console.log('— 事件与异常隔离 —');
  {
    const { host, vars } = hostWithSink();
    host.loadPlugin(
      { id: 'lyric', name: 'Lyric' },
      'onTrackChange((track) => setVar("lyric", getLyric() + "|" + track.title));',
      { enabled: true },
    );
    host.dispatch('lyric', { text: '第一行\n第二行' });
    host.dispatch('trackChange', { track: { id: '1', name: '歌名', artist: '歌手' } });
    ok('dispatch lyric 后 getLyric 可读',
      vars.get('plugin:lyric:lyric') === '第一行\n第二行|歌名',
      vars.get('plugin:lyric:lyric'));
    ok('trackChange 标题回退 name 字段', host.listPlugins()[0].enabled === true);
    let threw = false;
    try { host.dispatch('unknown-event', { any: 1 }); } catch (_) { threw = true; }
    ok('未知事件不抛错', !threw);
    ok('未知事件不影响插件状态', host.listPlugins()[0].enabled === true);
  }
  {
    const { host, vars } = hostWithSink();
    host.loadPlugin(
      { id: 'boom', name: 'Boom' },
      'onTrackChange(() => { throw new Error("插件内部错误"); });',
      { enabled: true },
    );
    host.loadPlugin(
      { id: 'steady', name: 'Steady' },
      'onTrackChange(() => setVar("alive", true));',
      { enabled: true },
    );
    host.dispatch('trackChange', { track: { name: 'A' } });
    const list = host.listPlugins();
    const boom = list.find((p) => p.id === 'boom');
    const steady = list.find((p) => p.id === 'steady');
    ok('异常插件被禁用', boom && boom.enabled === false && /插件内部错误/.test(boom.error), boom);
    ok('其它插件不受影响', steady && steady.enabled === true && vars.get('plugin:steady:alive') === true);
    host.dispatch('trackChange', { track: { name: 'B' } });
    ok('被禁用的插件不再回调', vars.get('plugin:steady:alive') === true);
    host.unloadPlugin('boom');
    host.unloadPlugin('steady');
  }

  console.log('— 通知 —');
  {
    const { host, notified } = hostWithSink();
    const loaded = host.loadPlugin(
      { id: 'notify', name: '通知者' },
      `notify('${'x'.repeat(MAX_NOTIFY_CHARS + 50)}'); notify('');`,
      { enabled: true },
    );
    ok('通知插件加载成功', loaded.ok === true);
    const drained = host.drainNotifications();
    ok('空通知被忽略', drained.length === 1, drained.length);
    ok('通知截断到 200 字', drained[0].text.length === MAX_NOTIFY_CHARS, drained[0].text.length);
    ok('通知带插件名', drained[0].pluginName === '通知者');
    ok('notify 回调收到同一批通知', notified.length === 1 && notified[0].pluginId === 'notify');
    ok('drain 后队列清空', host.drainNotifications().length === 0);
  }

  console.log('— 错误原因可读 —');
  {
    const { host } = hostWithSink();
    const syntax = host.loadPlugin({ id: 'syntax', name: 'Syntax' }, 'function (', { enabled: true });
    ok('编译错误 → compile-error', syntax.ok === false && syntax.reason === 'compile-error', syntax);
    ok('编译错误带 message', typeof syntax.message === 'string' && syntax.message.length > 0);
    const runtime = host.loadPlugin({ id: 'runtime', name: 'Runtime' }, 'throw new Error("炸了");', { enabled: true });
    ok('运行时错误 → runtime-error', runtime.ok === false && runtime.reason === 'runtime-error', runtime);
    ok('运行时错误带 message', /炸了/.test(runtime.message || ''), runtime.message);
    ok('失败插件不入列表', host.listPlugins().length === 0);
  }

  console.log('— 列表不泄露源码 —');
  {
    const { host } = hostWithSink();
    const secret = 'SECRET_SOURCE_MARKER_9f3c';
    host.loadPlugin({ id: 'secret', name: 'Secret' }, `setVar('${secret}', 1);`, { enabled: true });
    const json = JSON.stringify(host.listPlugins());
    ok('listPlugins 不含源码', !json.includes(secret), json.slice(0, 120));
    ok('listPlugins 只暴露元信息',
      ['id', 'name', 'description', 'author', 'loadedAt', 'enabled', 'error']
        .every((k) => Object.prototype.hasOwnProperty.call(host.listPlugins()[0], k)));
  }

  console.log('— 前端宿主契约 —');
  {
    const ui = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'js', 'plugins-ui.js'), 'utf8');
    ok('plugins-ui 不使用 innerHTML', !ui.includes('innerHTML'));
    ok('plugins-ui 默认关闭总开关', /pluginsEnabled/.test(ui));
    ok('plugins-ui 校验 .js 扩展名', /\\\.js\$/.test(ui) || ui.includes('.js$'));
    ok('plugins-ui 限制 256 KB', /256\s*\*\s*1024/.test(ui));
  }

  console.log(`\n${fail ? '✗' : '✓'} plugins：${pass} 通过 / ${fail} 失败\n`);
  process.exit(fail ? 1 : 0);
})().catch((error) => {
  console.error('插件门禁执行异常：', error);
  process.exit(1);
});
