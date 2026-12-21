// 日语罗马音注音：把含假名的歌词行转写成罗马字，供歌词页做注音显示。
//
// 采用标准 Hepburn 转写，覆盖：
//   - 五十音清音 / 浊音 / 半浊音
//   - 小写拗音（ゃ ゅ ょ）与小写っ（促音）
//   - ん（拨音，按后续音节决定 n / ng）
//   - ー（长音，仅片假名，转写为长元音）
//   - ゔ（ヴ）等特殊假名
// 汉字与非假名字符原样保留（不参与转写），转写结果只针对假名部分，
// 这样即使一行是「漢字+かきくけこ」混排，注音也只标注假名读音。
//
// 纯函数、无依赖，浏览器与 Node 门禁脚本共用同一份实现。

// 清音基础表：key 为单个假名（含小写拗音组合），value 为罗马字。
// 小写假名在表里以组合形式出现（如 きゃ），先匹配组合再匹配单字。
const KANA_ROMAJI = {
  // —— 清音 ——
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
  や: 'ya', ゆ: 'yu', よ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', を: 'wo', ん: 'n',
  // —— 浊音 ——
  が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
  // —— 半浊音 ——
  ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  // —— 小写拗音 ——
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo',
  しゃ: 'sha', しゅ: 'shu', しょ: 'sho',
  ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho',
  にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo',
  ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo',
  みゃ: 'mya', みゅ: 'myu', みょ: 'myo',
  りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo',
  ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  びゃ: 'bya', びゅ: 'byu', びょ: 'byo',
  ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
  // —— 片假名（与平假名同音，单独列出以便统一匹配） ——
  ア: 'a', イ: 'i', ウ: 'u', エ: 'e', オ: 'o',
  カ: 'ka', キ: 'ki', ク: 'ku', ケ: 'ke', コ: 'ko',
  サ: 'sa', シ: 'shi', ス: 'su', セ: 'se', ソ: 'so',
  タ: 'ta', チ: 'chi', ツ: 'tsu', テ: 'te', ト: 'to',
  ナ: 'na', ニ: 'ni', ヌ: 'nu', ネ: 'ne', ノ: 'no',
  ハ: 'ha', ヒ: 'hi', フ: 'fu', ヘ: 'he', ホ: 'ho',
  マ: 'ma', ミ: 'mi', ム: 'mu', メ: 'me', モ: 'mo',
  ヤ: 'ya', ユ: 'yu', ヨ: 'yo',
  ラ: 'ra', リ: 'ri', ル: 'ru', レ: 're', ロ: 'ro',
  ワ: 'wa', ヲ: 'wo', ン: 'n',
  ガ: 'ga', ギ: 'gi', グ: 'gu', ゲ: 'ge', ゴ: 'go',
  ザ: 'za', ジ: 'ji', ズ: 'zu', ゼ: 'ze', ゾ: 'zo',
  ダ: 'da', ヂ: 'ji', ヅ: 'zu', デ: 'de', ド: 'do',
  バ: 'ba', ビ: 'bi', ブ: 'bu', ベ: 'be', ボ: 'bo',
  パ: 'pa', ピ: 'pi', プ: 'pu', ペ: 'pe', ポ: 'po',
  キャ: 'kya', キュ: 'kyu', キョ: 'kyo',
  シャ: 'sha', シュ: 'shu', ショ: 'sho',
  チャ: 'cha', チュ: 'chu', チョ: 'cho',
  ニャ: 'nya', ニュ: 'nyu', ニョ: 'nyo',
  ヒャ: 'hya', ヒュ: 'hyu', ヒョ: 'hyo',
  ミャ: 'mya', ミュ: 'myu', ミョ: 'myo',
  リャ: 'rya', リュ: 'ryu', リョ: 'ryo',
  ギャ: 'gya', ギュ: 'gyu', ギョ: 'gyo',
  ビャ: 'bya', ビュ: 'byu', ビョ: 'byo',
  ピャ: 'pya', ピュ: 'pyu', ピョ: 'pyo',
  ヴ: 'vu',
};

// 小写拗音字符：匹配时优先尝试「前一个假名 + 小写拗音」的组合。
const SMALL_YOON = new Set(['ゃ', 'ゅ', 'ょ']);
// 长音符号（片假名）
const LONG_VOWEL = 'ー';

function isKana(ch) {
  const code = ch.codePointAt(0);
  // 平假名 U+3040–309F，片假名 U+30A0–30FF，长音/小写等也在此范围
  return code >= 0x3040 && code <= 0x30ff;
}

/**
 * 把一行文本里的假名转写成罗马字，非假名字符原样保留。
 * 返回转写后的字符串；不含假名时原样返回（由调用方判断是否需要注音）。
 */
export function toRomaji(text) {
  if (typeof text !== 'string' || !text) return '';
  const chars = Array.from(text);
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (!isKana(ch)) { out += ch; continue; }
    // 小写拗音：与前一个已输出的假名组合成拗音
    if (SMALL_YOON.has(ch)) {
      // 回看上一个字符是否是假名且可组成拗音
      const prev = chars[i - 1];
      const combo = prev + ch;
      if (prev && isKana(prev) && KANA_ROMAJI[combo]) {
        // 替换掉上一次输出的单个假名，改成组合音
        out = out.slice(0, -1) + KANA_ROMAJI[combo];
        continue;
      }
      // 无法组合时按单字兜底（极少见）
      out += KANA_ROMAJI[ch] || '';
      continue;
    }
    if (ch === LONG_VOWEL) {
      // 长音：重复前一个元音，没有前音则省略
      const last = out.slice(-1);
      if ('aeiou'.includes(last)) out += last;
      continue;
    }
    // ん：根据后续音节决定 n 或 ng
    if (ch === 'ん' || ch === 'ン') {
      const next = chars[i + 1];
      const nextRomaji = next && KANA_ROMAJI[next];
      // 后续是 b/m/p 时用 ng，其余用 n
      if (nextRomaji && /^(ba|bi|bu|be|bo|pa|pi|pu|pe|po|m)/.test(nextRomaji)) out += 'ng';
      else out += 'n';
      continue;
    }
    // っ / ッ（促音）：重复下一个辅音
    if (ch === 'っ' || ch === 'ッ') {
      const next = chars[i + 1];
      const nextRomaji = next && KANA_ROMAJI[next];
      if (nextRomaji) {
        // 促音只补一个辅音，下一个音节本身会输出完整音节（ka→kka，shi→sshi 近似）
        // 若这里重复两次，再加上下个音节的首辅音会多出一个（がっこう 会变成 gakkkou）
        out += nextRomaji[0];
        continue;
      }
      out += 'tsu';
      continue;
    }
    out += KANA_ROMAJI[ch] || ch;
  }
  return out;
}

/**
 * 判断一行是否含假名（需要注音）。
 */
export function hasKana(text) {
  if (typeof text !== 'string' || !text) return false;
  return Array.from(text).some((ch) => isKana(ch));
}

/**
 * 给歌词行批量附加罗马音注音。
 * 只对含假名的行生成 line.roman；汉字/非日文行保持 undefined，渲染层据此跳过。
 * 返回处理后的 lines（与输入同一引用，便于链式调用）。
 */
export function attachRomanization(lines) {
  if (!Array.isArray(lines)) return lines;
  for (const line of lines) {
    if (!line || typeof line.text !== 'string' || line.roman) continue;
    if (hasKana(line.text)) {
      line.roman = toRomaji(line.text);
    }
  }
  return lines;
}
