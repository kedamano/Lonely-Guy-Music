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

  // —— 网易云 yrc：词标签是绝对毫秒，与 QQ 音乐的行内相对偏移形状相同 ——
  const yrcAbs = '[1000,500](1000,200,0)你(1200,300,0)好';
  const ya = f.parseYRC(yrcAbs);
  ok('YRC 绝对词时间', ya[0].words[0].t === 1 && ya[0].words[1].t === 1.2, JSON.stringify(ya[0].words));

  // —— A2：[mm:ss.xx]<mm:ss.xx>字，词标签是绝对时间且不带时长 ——
  const a2 = '[00:01.00]<00:01.00>你<00:01.20>好\n[00:03.00]<00:03.00>世<00:03.50>界';
  const al = f.parseA2LRC(a2);
  ok('A2 解析 2 行', al.length === 2, `got ${al.length}`);
  ok('A2 时间与逐字', al[0].time === 1 && al[0].words.length === 2 && al[0].words[0].t === 1);
  ok('A2 词时长按下词推导', Math.abs(al[0].words[0].d - 0.2) < 0.001, String(al[0].words[0].d));
  ok('A2 行尾词用下一行兜底', Math.abs(al[0].words[1].d - 1.8) < 0.001, String(al[0].words[1].d));
  ok('A2 行时长', Math.abs(al[0].duration - 2) < 0.001, String(al[0].duration));
  ok('识别 A2', f.detectLyricFormat(a2) === 'a2', f.detectLyricFormat(a2));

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
  const auto1 = await L.parseLyricAuto('[00:01.00]普通歌词');
  ok('auto 识别 lrc', auto1.format === 'lrc' && auto1.lines.length === 1);
  const auto2 = await L.parseLyricAuto(lrcx);
  ok('auto 识别 lrcx', auto2.format === 'lrcx' && auto2.lines[0].words.length > 0);
  const auto3 = await L.parseLyricAuto(yrc);
  ok('auto 识别 yrc', auto3.format === 'yrc' && auto3.lines[0].words.length === 2);
  const auto4 = await L.parseLyricAuto('完全不是歌词的一段话');
  ok('auto 对垃圾文本返回空且不抛', auto4.lines.length === 0);
  const autoA2 = await L.parseLyricAuto(a2);
  ok('auto 识别 A2', autoA2.format === 'a2' && autoA2.lines.length === 2, autoA2.format);

  // —— KRC base64 自动解码：线上载荷是 base64，detectLyricFormat 认不出，auto 入口应自动解压 ——
  const autoKrc = await L.parseLyricAuto(b64);
  ok('auto 识别 KRC base64', autoKrc.format === 'krc' && autoKrc.lines.length === 1, autoKrc.format);
  ok('auto KRC 逐字', autoKrc.lines[0].words.length === 2);

  // —— [译文] 拆分：下载落盘的歌词把译文拼在原文后，auto 入口应拆出并归并 ——
  const withTrans = await L.parseLyricAuto('[00:01.00]第一行\n[00:03.00]第二行\n[译文]\n[00:01.00]行一\n[00:03.00]行二');
  ok('auto 拆分译文并归并', withTrans.lines.length === 2 && withTrans.lines[0].trans === '行一', JSON.stringify(withTrans.lines[0]));
  ok('auto 第二行译文', withTrans.lines[1].trans === '行二');

  // —— [language:xx] 多语言分节：KRC 载荷里同时放原文与译文段 ——
  const langBody = '[language:zh]\n[1000,500]<0,200,0>你<200,300,0>好\n[language:en]\n[00:01.00]Hello\n[00:01.50]World';
  const langBytes = Buffer.from('krc1' + langBody, 'utf8').map((b) => b ^ 0x40);
  const langB64 = zlib.deflateSync(Buffer.from(langBytes)).toString('base64');
  const langParsed = await L.parseLyricAuto(langB64);
  ok('language 分节识别原文', langParsed.format === 'krc' && langParsed.lines.length === 1, langParsed.format);
  ok('language 分节归并译文', langParsed.lines[0].trans === 'Hello World', JSON.stringify(langParsed.lines[0]));

  // —— 罗马音注音：日语假名行应生成 line.roman ——
  const R = await import('../renderer/js/lyrics-roman.js');
  ok('罗马音 かきくけこ', R.toRomaji('かきくけこ') === 'kakikukeko', R.toRomaji('かきくけこ'));
  ok('罗马音 ん 后续 p 用 ng', R.toRomaji('さんぽ') === 'sangpo', R.toRomaji('さんぽ'));
  ok('罗马音 促音', R.toRomaji('がっこう') === 'gakkou', R.toRomaji('がっこう'));
  ok('罗马音 汉字原样保留', R.toRomaji('你好か') === '你好ka', R.toRomaji('你好か'));
  ok('罗马音 无假名不生成', R.hasKana('你好世界') === false);
  const romanLines = L.parseLRC('[00:01.00]かきくけこ');
  R.attachRomanization(romanLines);
  ok('attachRomanization 附加 roman', romanLines[0].roman === 'kakikukeko', romanLines[0].roman);

  console.log(`\n${fail ? '✗' : '✓'} lyrics-formats：${pass} 通过 / ${fail} 失败\n`);
  process.exitCode = fail ? 1 : 0;
})();
