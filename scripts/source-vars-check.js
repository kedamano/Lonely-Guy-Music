'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.GUMAN_USER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'guman-vars-'));

const sv = require('../server/source-vars');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

const DOC = `/**
 * @name 测试源
 * @userVariables [{"key":"token","label":"令牌","type":"password","required":true},{"key":"mode","type":"select","options":["a",{"value":"b","label":"B 模式"}],"default":"zzz"},{"key":"limit","type":"number","default":"40"},{"key":"raw","type":"checkbox"}]
 */`;

const specs = sv.parseUserVariables(DOC);
ok('解析出 4 项', specs.length === 4, `got ${specs.length}`);
ok('password 必填', specs[0].key === 'token' && specs[0].type === 'password' && specs[0].required === true);
ok('select 选项归一', specs[1].options.length === 2 && specs[1].options[0].value === 'a' && specs[1].options[1].label === 'B 模式');
ok('非法默认值回落首项', specs[1].default === 'a', `got ${specs[1].default}`);
ok('number 默认转数字', specs[2].default === 40, `got ${JSON.stringify(specs[2].default)}`);
ok('checkbox 默认 false', specs[3].default === false);

const bad = sv.parseUserVariables('/* @userVariables [{"key":"1bad"},{"key":"ok"}] */');
ok('非法 key 被丢弃', bad.length === 1 && bad[0].key === 'ok');
ok('无选项 select 整项丢弃', sv.parseUserVariables('/* @userVariables [{"key":"x","type":"select"}] */').length === 0);
ok('非数组返回空', sv.parseUserVariables('/* @userVariables {"key":"x"} */').length === 0);
ok('无标记返回空', sv.parseUserVariables('// nothing').length === 0);
ok('坏 JSON 返回空', sv.parseUserVariables('/* @userVariables [{"key": */').length === 0);

const values = sv.normalizeValues(specs, { token: 'abc', mode: 'b', limit: '64', raw: 'true' });
ok('值归一', values.limit === 64 && values.raw === true && values.mode === 'b');
ok('未知 key 不进入', !('evil' in sv.normalizeValues(specs, { evil: 1 })));
ok('超长值被切成 500', sv.normalizeValues(specs, { token: 'x'.repeat(900) }).token.length === 500);
ok('非法 select 回落默认', sv.normalizeValues(specs, { mode: 'nope' }).mode === 'a');

ok('缺失必填被报出', sv.missingRequired(specs, { token: '' }).includes('token'));
ok('已填必填不报', sv.missingRequired(specs, { token: 'abc' }).length === 0);

const merged = sv.mergeValues(specs, { token: 'old' }, { token: '', mode: 'b' });
ok('password 留空保留旧值', merged.token === 'old');
ok('其它字段正常写入', merged.mode === 'b');

const masked = sv.maskValues(specs, { token: 'secret' });
ok('密码不外泄', masked.values.token === '' && masked.set.includes('token'));

// —— 真实脚本集成：导入、必填校验、变量注入、热重载 ——
(async () => {
  const sm = require('../server/source-manager');
  await sm.init();

  const SCRIPT = `/**
 * @name 变量测试源
 * @userVariables [{"key":"token","type":"password","required":true},{"key":"limit","type":"number","default":10}]
 */
lx.send('inited', { status: true, sources: { kw: { name: '酷我', actions: ['musicUrl'], qualitys: ['128k'] } } });
lx.on('request', (req) => {
  if (req.action === 'musicUrl') {
    return 'https://example.com/' + encodeURIComponent(lx.userVariables.token || 'none') + '/' + lx.userVariables.limit;
  }
});`;

  sm.__test.setProbeAudio(() => ({ ok: true, format: 'mp3', totalBytes: 3000000 }));

  const added = await sm.addSource({ code: SCRIPT });
  ok('A2 导入成功', added.inited === true, added.error || '');
  ok('A2 缺必填拒绝保存',
    await sm.setSourceVariables(added.id, { token: '', limit: 20 }).then(() => false, (e) => /必填/.test(e.message)));

  const saved = await sm.setSourceVariables(added.id, { token: 'tk1', limit: 25 });
  ok('A2 密码不回传', saved.userVariableValues.token === '' && saved.userVariableSet.includes('token'));
  ok('A2 number 生效', saved.userVariableValues.limit === 25);

  const url1 = await sm.resolveMusicUrl({
    sourcePlatform: 'kw',
    musicInfo: { songmid: '1', name: 'x', singer: 'y' },
    quality: '128k',
  });
  ok('A2 变量注入沙箱', String(url1.url).includes('tk1') && String(url1.url).endsWith('/25'), url1.url);

  const kept = await sm.setSourceVariables(added.id, { token: '', limit: 30 });
  const url2 = await sm.resolveMusicUrl({
    sourcePlatform: 'kw',
    musicInfo: { songmid: '1', name: 'x', singer: 'y' },
    quality: '128k',
  });
  ok('A2 空密码保留旧值', String(url2.url).includes('tk1') && String(url2.url).endsWith('/30'), url2.url);
  ok('A2 热重载后仍只有 1 个音源', sm.getSources().length === 1, `got ${sm.getSources().length}`);
  ok('A2 重载复用同一 id', kept.id === added.id);
  ok('A2 配置里持久化变量', (sm.getConfig().sources[0].userVariables || {}).token === 'tk1');

  sm.removeSource(added.id);

  console.log(`\n${fail ? '✗' : '✓'} source-vars：${pass} 通过 / ${fail} 失败\n`);
  process.exit(fail ? 1 : 0);
})();
