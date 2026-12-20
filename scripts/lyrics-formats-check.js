'use strict';
/**
 * 逐字歌词解码回归：KRC（酷狗）/ LRCX（酷我）/ YRC·QRC（QQ 音乐）。
 *
 * 被测文件是 ESM（浏览器与 node 共用同一份实现），必须用动态 import()。
 * KRC 的样例在测试里现场构造：明文 krc1 头 + 正文 → XOR 0x40 → deflate → base64，
 * 与线上脚本拿到的数据形状一致，不依赖任何外部网络。
 */

const zlib = require('zlib');

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
}

(async () => {
  const f = await import('../renderer/js/lyrics-formats.js');

  // —— KRC：base64 → XOR 0x40 → 去 krc1 头 → deflate ——
  const krcBody = '[1000,500]<0,200,0>你<200,300,0>好';
  const bytes = Buffer.from('krc1' + krcBody, 'utf8').map((b) => b ^ 0x40);
  const b64 = zlib.deflateSync(Buffer.from(bytes)).toString('base64');

  const decoded = await f.decodeKRC(b64);
  ok('KRC 解压成功', decoded === krcBody, JSON.stringify(decoded));
  ok('KRC 坏数据返回空', (await f.decodeKRC('!!!notbase64!!!')) === '');
  ok('KRC 空串返回空', (await f.decodeKRC('')) === '');

  const krcLines = f.parseKRC(krcBody);
  ok('KRC 解析 1 行', krcLines.length === 1, `got ${krcLines.length}`);
  ok('KRC 行时间', krcLines[0].time === 1 && krcLines[0].duration === 0.5);
  ok('KRC 逐字 2 个', krcLines[0].words.length === 2, String(krcLines[0].words.length));
  ok('KRC 字时间绝对化', krcLines[0].words[0].t === 1 && krcLines[0].words[1].t === 1.2);
  ok('KRC 字文本', krcLines[0].text === '你好', krcLines[0].text);
  ok('KRC 字时长', krcLines[0].words[1].d === 0.3);

  // —— LRCX：酷我 <l,r> 是打散后的起止边界，按 [kuwo:n] 的十进制位取缩放因子 ——
  // 因子语义属于「按公开实现推断」，这里只回归我们自己的变换是否自洽，
  // 不代表已用真实酷我样本核对过。
  const lrcx = '[00:01.00][kuwo:11]<200,400>留下[1000,500]<0,200>你好<200,300>呀';
  const lx = f.decodeLRCX(lrcx);
  ok('LRCX 去掉 kuwo 标记', !lx.includes('[kuwo:'), lx);
  ok('LRCX 还原起始毫秒', lx.includes('<300,100>'), lx);
  const lxLines = f.parseEnhancedLRC(lrcx);
  ok('LRCX 解析 1 行', lxLines.length === 1, `got ${lxLines.length}`);
  ok('LRCX 有逐字', lxLines[0].words.length > 0, String(lxLines[0].words.length));
  ok('LRCX 纯文本去掉尖括号', lxLines[0].text === '留下你好呀', lxLines[0].text);
  ok('LRCX 字节拍', lxLines[0].words[0].t === 0.3 && lxLines[0].words[0].d === 0.1);
  ok('LRCX 无标记时原样', f.decodeLRCX('无标记文本') === '无标记文本');

  // —— YRC / QRC：QQ 音乐的括号形式 ——
  const yrc = '[1000,500](0,200,0)你(200,300,0)好';
  const yl = f.parseYRC(yrc);
  ok('YRC 1 行', yl.length === 1);
  ok('YRC 字绝对时间', yl[0].words[0].t === 1 && yl[0].words[1].t === 1.2);
  ok('YRC 文本', yl[0].text === '你好');

  const qrc = '[1000,500](0,200)你(200,300)好';
  ok('QRC 也能解析', f.parseQRC(qrc)[0].words.length === 2);

  // —— 格式识别 ——
  ok('识别 LRCX', f.detectLyricFormat(lrcx) === 'lrcx');
  ok('识别 KRC 行头', f.detectLyricFormat(krcBody) === 'krc');
  ok('识别 YRC', f.detectLyricFormat(yrc) === 'yrc');
  ok('识别 TTML', f.detectLyricFormat('<?xml version="1.0"?><tt xmlns="http://www.w3.org/ns/ttml"></tt>') === 'ttml');
  ok('识别普通 LRC', f.detectLyricFormat('[00:01.00]普通') === 'lrc');
  ok('空文本为 unknown', f.detectLyricFormat('') === 'unknown');

  // —— 统一入口：普通 LRC 也要带 words 字段，autodetect 不得抛 ——
  const L = await import('../renderer/js/lyrics.js');
  const plain = L.parseLRC('[00:01.00]第一行\n[00:03.50]第二行');
  ok('parseLRC 补 words', Array.isArray(plain[0].words) && plain[0].words.length === 0);
  ok('parseLRC 行时长', Math.abs(plain[0].duration - 2.5) < 0.001, String(plain[0].duration));
  const auto1 = L.parseLyricAuto('[00:01.00]普通歌词');
  ok('auto 识别 lrc', auto1.format === 'lrc' && auto1.lines.length === 1);
  const auto2 = L.parseLyricAuto(lrcx);
  ok('auto 识别 lrcx', auto2.format === 'lrcx' && auto2.lines[0].words.length > 0);
  const auto3 = L.parseLyricAuto(yrc);
  ok('auto 识别 yrc', auto3.format === 'yrc' && auto3.lines[0].words.length === 2);
  const auto4 = L.parseLyricAuto('完全不是歌词的一段话');
  ok('auto 对垃圾文本返回空且不抛', auto4.lines.length === 0);

  console.log(`\n${fail ? '✗' : '✓'} lyrics-formats：${pass} 通过 / ${fail} 失败\n`);
  process.exitCode = fail ? 1 : 0;
})();
