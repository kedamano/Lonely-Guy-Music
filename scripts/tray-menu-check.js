'use strict';
/**
 * 托盘菜单结构回归：锁住「文案/图标/勾选/可用性」随状态联动，纯 Node 可跑。
 *
 * 背景：托盘菜单是纯手工拼的 template，最容易在下一次改文案时悄悄退化成
 * emoji（Windows 会渲染成彩色表情或豆腐块）、漏掉图标（菜单文字整列错位），
 * 或把「未在播放」占位行做成可点的空操作。这里把这几条契约固化下来。
 */
const { buildTrayTemplate, clipText, TRACK_MAX_WIDTH } = require('../assets/tray-menu');
const { NAMES } = require('../assets/tray-icons');
const results = [];
const check = (ok, label, detail = '') => {
  results.push({ ok, label });
  console.log(`${ok ? '✅' : '❌'} ${label}${detail ? ' — ' + detail : ''}`);
};
const usedIcons = [];
const iconFor = (name) => { usedIcons.push(name); return { name }; };
const noop = () => {};
const actions = {
  toggleWindow: noop, toggle: noop, next: noop, prev: noop, toggleMini: noop, quit: noop,
};
const idle = buildTrayTemplate(
  { visible: true, playing: false, mini: false, track: { name: '', artist: '' } },
  iconFor, actions,
);
const playing = buildTrayTemplate(
  { visible: false, playing: true, mini: true, track: { name: '起风了', artist: '买辣椒也用券' } },
  iconFor, actions,
);
const labels = (tpl) => tpl.filter((i) => i.type !== 'separator').map((i) => i.label);

// 1) 结构顺序稳定：曲目行 → 显隐 → 播放三连 → 迷你 → 退出
check(JSON.stringify(labels(idle)) === JSON.stringify(['未在播放', '隐藏主窗口', '播放', '下一首', '上一首', '迷你模式', '退出']),
  '未播放态：文案与顺序正确', labels(idle).join(' | '));
check(JSON.stringify(labels(playing)) === JSON.stringify(['起风了 · 买辣椒也用券', '显示主窗口', '暂停', '下一首', '上一首', '迷你模式', '退出']),
  '播放态：曲目行与显隐/播放文案联动', labels(playing).join(' | '));

// 2) 除曲目行外，每个可点项都必须有图标；曲目行必须是禁用纯展示行
const clickable = (tpl) => tpl.filter((i) => typeof i.click === 'function');
check(clickable(idle).length === 6, '可点项数量为 6（显隐/播放/上下首/迷你/退出）', String(clickable(idle).length));
check(clickable(idle).every((i) => i.icon), '每个可点项都挂了图标（否则菜单文字整列错位）');
const trackRow = idle[0];
check(trackRow.enabled === false && !trackRow.click, '曲目行是纯展示行（禁用、无 click）', `enabled=${trackRow.enabled}`);

// 3) 不再出现 emoji / 几何字符前缀
const EMOJI = /[\u2190-\u21ff\u25a0-\u25ff\u2600-\u27bf\u2b00-\u2bff\u{1f300}-\u{1faff}]/u;
const allLabels = [...labels(idle), ...labels(playing)];
check(allLabels.every((l) => !EMOJI.test(l)), '文案不含 emoji / 几何字符', allLabels.find((l) => EMOJI.test(l)) || 'none');

// 4) 播放/暂停与显隐图标是关键状态提示，两边不能同图标
const iconOf = (tpl, label) => tpl.find((i) => i.label === label)?.icon?.name;
check(iconOf(idle, '播放') === 'play' && iconOf(playing, '暂停') === 'pause', '播放/暂停图标随状态切换',
  `${iconOf(idle, '播放')} / ${iconOf(playing, '暂停')}`);
check(iconOf(idle, '隐藏主窗口') === 'eyeOff' && iconOf(playing, '显示主窗口') === 'eye', '显隐图标随窗口状态切换',
  `${iconOf(idle, '隐藏主窗口')} / ${iconOf(playing, '显示主窗口')}`);

// 5) 迷你模式是 checkbox，勾选态跟随 state
const miniIdle = idle.find((i) => i.label === '迷你模式');
const miniOn = playing.find((i) => i.label === '迷你模式');
check(miniIdle.type === 'checkbox' && miniIdle.checked === false && miniOn.checked === true,
  '迷你模式：checkbox 勾选态跟随状态', `${miniIdle.checked} / ${miniOn.checked}`);

// 6) 用到的字形必须都在图标表里（拼错名字会静默回落成音符）
const unknown = [...new Set(usedIcons)].filter((n) => !NAMES.includes(n));
check(unknown.length === 0, '用到的字形全部存在于 tray-icons', unknown.join(',') || 'ok');

// 7) 长曲名按显示宽度截断，中文占 2 列
const longCn = clipText('孤'.repeat(80));
const longEn = clipText('a'.repeat(200));
check(longCn.endsWith('…') && longCn.length <= TRACK_MAX_WIDTH / 2 + 1, '超长中文曲名被截断', `${longCn.length} 字`);
check(longEn.endsWith('…') && longEn.length <= TRACK_MAX_WIDTH + 1, '超长英文曲名被截断', `${longEn.length} 字符`);
check(clipText('  起风了  ') === '起风了', '曲名首尾空白与换行被规整', JSON.stringify(clipText('  起风了  ')));
check(clipText('最近播放') === '最近播放', '正常长度曲名不被截断');

const failed = results.filter((r) => !r.ok);
console.log(`\n${failed.length ? '✗' : '✓'} 托盘菜单结构：${results.length - failed.length}/${results.length} 通过`);
if (failed.length) process.exitCode = 1;
