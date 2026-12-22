const crypto = require('crypto');
const APP_ID = 100497308;
const REDIRECT_URI = 'https://y.qq.com/';
const SCOPE = 'get_user_info';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const BASE = 'https://graph.qq.com/connect/api/v1';
function uuid(){ return crypto.randomUUID().replace(/-/g,''); }
function h(u){ return { 'Content-Type':'application/json','User-Agent':DESKTOP_UA,'Referer':'https://graph.qq.com/connect/','x-connect-uuid':u,'x-connect-locale':'2052' }; }
async function create(u){ const r = await fetch(`${BASE}/qrcode/create`, { method:'POST', headers:h(u), body: JSON.stringify({ appid:APP_ID, redirect_uri:REDIRECT_URI, scope:SCOPE, response_type:'code', state:'state' }), signal: AbortSignal.timeout(15000) }); return r.json(); }
async function poll(body, u){ const r = await fetch(`${BASE}/qrcode/poll`, { method:'POST', headers:h(u), body: JSON.stringify(body), signal: AbortSignal.timeout(15000) }); const j = await r.json(); return { code:j.code, message:j.message, status:j.data&&j.data.status }; }
(async()=>{
  // SAME uuid (control)
  const u1 = uuid(); const c1 = await create(u1);
  console.log('same-uuid poll ->', JSON.stringify(await poll({ qr_token:c1.data.qrToken, __context__:c1.__context__ }, u1)));
  // FRESH uuid on poll (production behavior)
  const u2 = uuid(); const c2 = await create(u2);
  console.log('fresh-uuid poll ->', JSON.stringify(await poll({ qr_token:c2.data.qrToken, __context__:c2.__context__ }, uuid())));
})().catch(e=>{ console.error('ERR', e); process.exit(1); });
