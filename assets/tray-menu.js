'use strict';
// 托盘菜单模板：纯函数，不碰 Electron 运行时状态，方便单测结构（顺序/图标/勾选/禁用）。
// main.js 负责注入真实 click 回调与 nativeImage，这里只描述「长什么样」。

// 曲目名过长会撑爆菜单宽度，按显示宽度截断（中文/全角按 2 列计）
const TRACK_MAX_WIDTH = 64;

function clipText(input, maxWidth) {
  const s = String(input || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const limit = maxWidth || TRACK_MAX_WIDTH;
  let width = 0;
  let out = '';
  for (const ch of s) {
    const w = /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1;
    if (width + w > limit) return `${out.trimEnd()}…`;
    width += w;
    out += ch;
  }
  return out;
}

/**
 * @param {object} state  { visible, playing, mini, track: { name, artist } }
 * @param {(name: string) => any} iconFor 字形名 → nativeImage（返回 null 时不挂图标）
 * @param {object} actions { toggleWindow, toggle, next, prev, toggleMini, quit }
 */
function buildTrayTemplate(state, iconFor, actions) {
  const icon = (name) => {
    const img = iconFor(name);
    return img || undefined;
  };
  const name = state.track && state.track.name ? clipText(state.track.name) : '未在播放';
  const artist = state.track && state.track.artist ? ` · ${clipText(state.track.artist, 24)}` : '';

  return [
    // 纯展示行：禁用态避免「点了没反应」的困惑
    { label: `${name}${artist}`, icon: icon('note'), enabled: false },
    { type: 'separator' },
    {
      label: state.visible ? '隐藏主窗口' : '显示主窗口',
      icon: icon(state.visible ? 'eyeOff' : 'eye'),
      click: actions.toggleWindow,
    },
    { type: 'separator' },
    {
      label: state.playing ? '暂停' : '播放',
      icon: icon(state.playing ? 'pause' : 'play'),
      accelerator: 'Space',
      click: actions.toggle,
    },
    { label: '下一首', icon: icon('next'), click: actions.next },
    { label: '上一首', icon: icon('prev'), click: actions.prev },
    { type: 'separator' },
    {
      type: 'checkbox',
      label: '迷你模式',
      icon: icon('mini'),
      checked: !!state.mini,
      click: actions.toggleMini,
    },
    { type: 'separator' },
    { label: '退出', icon: icon('quit'), click: actions.quit },
  ];
}

module.exports = { buildTrayTemplate, clipText, TRACK_MAX_WIDTH };
