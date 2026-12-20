'use strict';
/**
 * TTML 取回层回归：模板校验 / 缓存 / 失败路径。
 * 用本地 http 服务当上游，不访问任何外网。
 */

const http = require('http');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}
function rejects(fn) {
  try { fn(); return false; } catch (_) { return true; }
}

(async () => {
  const ttml = require('../server/ttml');

  ok('空模板被拒', rejects(() => ttml.buildUrl('', { id: '1' })));
  ok('模板缺 {id} 被拒', rejects(() => ttml.buildUrl('https://a/b.ttml', { id: '1' })));
  ok('非 http 被拒', rejects(() => ttml.buildUrl('file:///{id}', { id: '1' })));
  ok('{id} 被编码', ttml.buildUrl('https://a/{id}.ttml', { id: 'a/b' }) === 'https://a/a%2Fb.ttml');

  let hits = 0;
  const good = '<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="00:01.00" end="00:03.00"><span begin="00:01.00" end="00:01.50">你</span><span begin="00:01.50" end="00:02.20">好</span></p></div></body></tt>';
  const server = http.createServer((req, res) => {
    hits++;
    if (req.url.startsWith('/missing')) { res.writeHead(404); res.end('nope'); return; }
    if (req.url.startsWith('/notttml')) { res.writeHead(200); res.end('<html>no</html>'); return; }
    res.writeHead(200, { 'content-type': 'application/xml' });
    res.end(good);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    ttml.clearCache();
    const a = await ttml.fetchTtml(`${base}/{id}.ttml`, { id: '42' });
    ok('取回 TTML 正文', a === good);
    const b = await ttml.fetchTtml(`${base}/{id}.ttml`, { id: '42' });
    ok('命中 6h 缓存', b === good && hits === 1, `hits=${hits}`);

    const before = hits;
    let e1 = '';
    try { await ttml.fetchTtml(`${base}/missing-{id}.ttml`, { id: '1' }); } catch (e) { e1 = e.message; }
    ok('404 报错', /HTTP 404/.test(e1), e1);

    let e2 = '';
    try { await ttml.fetchTtml(`${base}/notttml-{id}.ttml`, { id: '1' }); } catch (e) { e2 = e.message; }
    ok('非 TTML 内容被拒', /不是 TTML/.test(e2), e2);

    // 失败不能进缓存：再打一次同一个坏地址，上游必须被再次请求
    await ttml.fetchTtml(`${base}/missing-{id}.ttml`, { id: '1' }).catch(() => {});
    ok('失败不写缓存', hits === before + 3, `hits=${hits}`);
  } finally {
    server.close();
  }

  console.log(`\n${fail ? '✗' : '✓'} ttml：${pass} 通过 / ${fail} 失败\n`);
  process.exitCode = fail ? 1 : 0;
})();
