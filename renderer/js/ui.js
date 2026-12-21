// UI 辅助：DOM 构建、图标、封面、时间格式化、歌单/曲目渲染、空态与轻提示
import { store } from './store.js';
import { tr, tpl } from './i18n.js';

/* ---------------- DOM ---------------- */
// 布尔属性：只有为 true 时才写属性；若写入 disabled="false"，HTML 语义上按钮依然被禁用
const BOOLEAN_ATTRS = new Set(['disabled', 'checked', 'selected', 'readonly', 'required', 'multiple',
  'autofocus', 'hidden', 'open', 'default', 'reversed', 'loop', 'muted', 'controls', 'autoplay', 'novalidate']);
export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v === false && BOOLEAN_ATTRS.has(k)) continue; // 布尔属性不写 false
    else node.setAttribute(k, v);
  }
  (Array.isArray(children) ? children : [children]).forEach((c) => {
    if (c == null || c === false) return;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  });
  return node;
}

/* ---------------- 图标 ---------------- */
const SVG_NS = 'http://www.w3.org/2000/svg';
export function icon(name, cls = 'ico') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.appendChild(use);
  return svg;
}
export function setIcon(node, name) {
  if (!node) return;
  // 只替换直接子级图标，保留徽标、文字等其他子元素
  node.querySelectorAll(':scope > svg').forEach((s) => s.remove());
  node.insertBefore(icon(name), node.firstChild);
}
export function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((node) => {
    if (!node.querySelector(':scope > svg')) setIcon(node, node.dataset.icon);
  });
}

/* ---------------- 格式化 ---------------- */
export function fmtTime(sec) {
  if (!sec || isNaN(sec) || !isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
export function fmtMs(ms) { return fmtTime((ms || 0) / 1000); }

function hash(str) {
  let h = 2166136261;
  for (const c of String(str)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function gradientFor(seed) {
  const h = hash(seed);
  // 兜底封面限定在青蓝→紫蓝色域：同一个 seed 稳定复现，
  // 又不会因为随机到黄绿红而和整体冷色玻璃风格打架。
  const h1 = 202 + (h % 72);
  const h2 = 202 + ((h >>> 8) % 72);
  return `radial-gradient(110% 110% at 18% 12%, hsla(${h2} 76% 68% / .18), transparent 52%), `
    + `linear-gradient(135deg, hsl(${h1} 46% 24%), hsl(${h2} 52% 13%))`;
}
export function trackKey(t) {
  if (!t) return '';
  return t.source === 'local' ? String(t.url || t.id) : String(t.id);
}

// 借鉴 Coda 的 AnimationCache：同一条目（歌单/曲目）在本次会话里只播一次入场，
// 之后再渲染直接呈现。否则在「我的」各 tab 间来回切换时，整批卡片会一遍遍重放
// 淡入 + 上浮，看着像内容在闪。列表重排仍是新节点，动画照常触发。
const ANIMATED = new Set();
export function markAnimated(key) {
  if (!key) return false;
  const seen = ANIMATED.has(key);
  if (!seen) ANIMATED.add(key);
  return seen;
}

// 多平台搜索结果在曲目行上标注来源，避免全部显示成「网易云」
export const PLATFORM_LABELS = { all: '聚合', wy: '网易云', tx: 'QQ 音乐', kg: '酷狗', kw: '酷我', mg: '咪咕', qs: '汽水' };

/* ---------------- 封面 ---------------- */
// 封面统一走同源代理：绕过防盗链/混合内容，与音频同一通道
// size：给网易云封面按显示尺寸要缩略图（原图常见 1000px+，一屏 30 张时浪费带宽和解码）
export function proxyUrl(url, size = 0) {
  if (!url) return '';
  if (url.startsWith('/') || url.startsWith('blob:') || url.startsWith('data:')) return url;
  let src = url;
  if (size && /(^|\.)126\.net\//i.test(src) && !/[?&]param=/i.test(src)) {
    src += (src.includes('?') ? '&' : '?') + `param=${size}y${size}`;
  }
  return '/api/proxy?url=' + encodeURIComponent(src);
}

export function setCover(node, seed, picUrl, fallbackIcon = 'music') {
  if (!node) return;
  node.innerHTML = '';
  node.classList.remove('is-fallback');

  const applyFallback = () => {
    node.style.backgroundImage = gradientFor(seed || node.id || 'guman');
    node.classList.add('is-fallback');
    node.innerHTML = '';
    node.appendChild(el('div', { class: 'cover-fallback' }, [icon(fallbackIcon)]));
  };

  if (picUrl) {
    // 先用渐变占位，避免图片加载期间的空白
    node.style.backgroundImage = gradientFor(seed || node.id || 'guman');
    node.classList.add('is-fallback');
    node.appendChild(el('div', { class: 'cover-fallback' }, [icon(fallbackIcon)]));
    // 图片本身直接可见：早先用「不可见探针 + background-image」两步走，
    // 同一张图要解码两次；现在加载完只是淡入，省掉一次解码和一次重绘。
    const img = el('img', {
      class: 'cover-img',
      alt: '',
      decoding: 'async',
      loading: 'lazy',
      draggable: 'false',
    });
    img.addEventListener('load', () => {
      node.classList.remove('is-fallback');
      node.style.backgroundImage = 'none';
      const fb = node.querySelector('.cover-fallback');
      if (fb) fb.remove();
      img.classList.add('is-ready');
    });
    img.addEventListener('error', () => { img.remove(); applyFallback(); });
    node.appendChild(img);
    img.src = proxyUrl(picUrl, 320);
  } else {
    applyFallback();
  }
  node.appendChild(el('div', { class: 'cover-noise' }));
}

// 歌单卡片封面
export function cover(seed, picUrl, className = '') {
  const c = el('div', { class: ('pl-card__cover ' + className).trim() });
  setCover(c, seed, picUrl);
  return c;
}

/* ---------------- Toast ---------------- */
let toastTimer = null;
export function toast(msg, ms = 2300, type = '') {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = tr(msg);
  t.classList.toggle('is-error', type === 'error');
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.classList.remove('show');
    t.classList.remove('is-error');
  }, ms);
}

/* ---------------- 空态 ---------------- */
export function emptyState({ iconName = 'music', title = '这里还是空的', desc = '', actions = [] } = {}) {
  return el('div', { class: 'empty' }, [
    el('div', { class: 'empty__ico' }, [icon(iconName)]),
    title ? el('div', { class: 'empty__title', text: title }) : null,
    desc ? el('p', { class: 'empty__desc', text: desc }) : null,
    actions.length ? el('div', { class: 'empty__actions' }, actions) : null,
  ]);
}

/* ---------------- 歌单网格 ---------------- */
export function playCountText(n) {
  if (n == null) return '';
  if (n >= 1e8) return (n / 1e8).toFixed(1) + '亿';
  if (n >= 1e4) return (n / 1e4).toFixed(1) + '万';
  return String(n);
}

/**
 * @param {object} opts 可选
 *   opts.menuFor(pl) → 菜单项数组；返回空数组表示该卡片没有更多操作（不渲染按钮）。
 *   用于「我的云端歌单」的删除/重命名，普通歌单网格不受影响。
 *   opts.shelf → true 时渲染成横向货架（借鉴 Coda 的 Shelf），否则纵向网格。
 */
export function renderPlaylistGrid(container, playlists, onOpen, opts = {}) {
  const target = opts.shelf ? shelf() : container;
  const track = opts.shelf ? target.querySelector('.shelf__track') : container;
  track.innerHTML = '';
  if (!playlists.length) {
    (opts.shelf ? container : track).appendChild(emptyState({ iconName: 'hall', title: '没有找到歌单', desc: '换个分类或关键词试试。' }));
    return;
  }
  // 先离屏拼装再一次性插入：几十上百张卡片不会逐张触发样式与布局
  const frag = document.createDocumentFragment();
  playlists.forEach((pl, i) => {
    const seen = markAnimated(`pl:${pl.id || pl.name}`);
    const animateIn = !seen && i < 12;
    const card = el('div', {
      class: 'pl-card' + (animateIn ? ' reveal' : ''),
      role: 'button',
      tabindex: '0',
      dataset: { idx: String(i) },
      'aria-label': `打开歌单 ${pl.name}`,
    });
    // 只让首屏前 12 张卡片错峰入场；其余直接呈现，避免一次切换挂上百个动画
    if (animateIn) card.style.setProperty('--reveal-delay', Math.min(i, 6) * 14 + 'ms');
    card.appendChild(cover(pl.id || pl.name, pl.picUrl));
    // Coda 的 PlayCountBadge：封面角落的胶囊，播放量直接压在封面上，扫一眼就看到热度
    if (pl.playCount != null) {
      card.querySelector('.pl-card__cover').appendChild(el('div', {
        class: 'pl-card__count',
      }, [icon('play'), el('span', { text: playCountText(pl.playCount) })]));
    }
    const playBtn = el('button', { class: 'pl-card__play', 'data-act': 'open', title: '打开歌单', 'aria-label': '打开歌单' }, [icon('play')]);
    card.querySelector('.pl-card__cover').appendChild(playBtn);
    if (opts.menuFor && (opts.menuFor(pl) || []).length) {
      card.appendChild(el('button', {
        class: 'pl-card__more', 'data-act': 'menu',
        title: '更多操作', 'aria-label': `更多操作：${pl.name}`,
      }, [icon('more')]));
    }
    card.appendChild(el('div', { class: 'pl-card__name', text: pl.name }));
    card.appendChild(el('div', {
      class: 'pl-card__meta',
      text: [pl.playCount != null ? playCountText(pl.playCount) : '', pl.creator?.nickname || ''].filter(Boolean).join(' · '),
    }));
    frag.appendChild(card);
  });
  track.appendChild(frag);
  bindGridDelegation(track, playlists, onOpen, opts);
  if (opts.shelf) container.appendChild(target);
}

/* 歌单网格也用委托：卡片数量动辄几十上百，逐张绑 click/keydown 纯属浪费 */
function bindGridDelegation(container, playlists, onOpen, opts = {}) {
  let st = container.__gridDelegate;
  if (st) { st.playlists = playlists; st.onOpen = onOpen; st.opts = opts; return st; }
  st = { playlists, onOpen, opts };
  container.__gridDelegate = st;

  const cardOf = (e) => {
    const card = e.target.closest ? e.target.closest('.pl-card') : null;
    return card && container.contains(card) ? card : null;
  };
  const popMenu = (card, x, y) => {
    const pl = st.playlists[Number(card.dataset.idx)];
    if (!pl || !st.opts.menuFor) return;
    const items = st.opts.menuFor(pl);
    if (items && items.length) openMenu(x, y, items);
  };
  const open = (e) => {
    const card = cardOf(e);
    if (!card) return false;
    const pl = st.playlists[Number(card.dataset.idx)];
    if (!pl) return false;
    const act = e.target.closest('[data-act]');
    if (act) e.stopPropagation();
    // 「更多操作」不能顺带打开歌单：单独拦截
    if (act && act.dataset.act === 'menu') {
      const r = act.getBoundingClientRect();
      popMenu(card, r.right, r.bottom + 6);
      return true;
    }
    st.onOpen(pl);
    return true;
  };

  container.addEventListener('click', (e) => { open(e); });
  container.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (open(e)) e.preventDefault();
  });
  // 卡片右键与按钮等效，照顾桌面用户肌肉记忆
  container.addEventListener('contextmenu', (e) => {
    const card = cardOf(e);
    if (!card || !st.opts.menuFor) return;
    const pl = st.playlists[Number(card.dataset.idx)];
    const items = pl ? st.opts.menuFor(pl) : null;
    if (!items || !items.length) return;
    e.preventDefault();
    popMenu(card, e.clientX, e.clientY);
  });
  return st;
}

/* ---------------- 右键菜单 ---------------- */
// 桌面用户最强的肌肉记忆：曲目行 / 卡片上右键出菜单。菜单挂在 body 上，
// 这样不受列表 overflow 裁剪；点击外部、Esc、滚动、窗口失焦都立即收起。
let menuEl = null;
export function closeMenu() {
  if (menuEl) { menuEl.remove(); menuEl = null; }
}
export function openMenu(x, y, items = []) {
  closeMenu();
  const m = el('div', { class: 'menu open', role: 'menu' });
  items.forEach((it) => {
    if (it.sep) { m.appendChild(el('div', { class: 'menu__sep' })); return; }
    if (it.label) { m.appendChild(el('div', { class: 'menu__label', text: it.label })); return; }
    const b = el('button', {
      class: 'menu__item' + (it.danger ? ' menu__item--danger' : '') + (it.on ? ' is-on' : ''),
      role: 'menuitem',
      onclick: () => { closeMenu(); it.run?.(); },
    }, [it.iconName ? icon(it.iconName) : null, it.text]);
    m.appendChild(b);
  });
  document.body.appendChild(m);
  menuEl = m;
  // 防止溢出视口（先量尺寸再定位）
  const r = m.getBoundingClientRect();
  const px = Math.max(8, Math.min(x, window.innerWidth - r.width - 10));
  const py = Math.max(8, Math.min(y, window.innerHeight - r.height - 10));
  m.style.left = px + 'px';
  m.style.top = py + 'px';
  setTimeout(() => {
    const dismiss = (e) => { if (!m.contains(e.target)) { closeMenu(); window.removeEventListener('pointerdown', dismiss, true); } };
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); }, { once: true });
    window.addEventListener('blur', closeMenu, { once: true });
    document.getElementById('view')?.addEventListener('scroll', closeMenu, { once: true, passive: true });
  }, 0);
  return m;
}

/* ---------------- 弹窗 ---------------- */
// 替代 window.prompt/confirm：桌面端原生弹窗与应用风格割裂，且无法承载二维码等内容。
// 打开新弹窗会先关闭旧的（同一时刻只保留一个）。
let modalEl = null;
let modalCleanup = null;
export function closeModal() {
  if (!modalEl) return;
  const el2 = modalEl;
  modalEl = null;
  const done = modalCleanup; modalCleanup = null;
  el2.remove();
  done?.();
}
export function isModalOpen() { return !!modalEl; }

export function openModal({ title = '', desc = '', body = null, actions = [], onClose = null, dismissible = true } = {}) {
  closeModal();
  let settled = false;
  const finish = () => { if (settled) return; settled = true; onClose?.(); };
  const card = el('div', { class: 'modal__card', role: 'dialog', 'aria-modal': 'true', 'aria-label': title || '对话框' }, [
    title ? el('div', { class: 'modal__head' }, [
      el('div', { class: 'modal__title', text: title }),
      dismissible ? el('button', { class: 'iconbtn', title: '关闭', 'aria-label': '关闭', onclick: closeModal }, [icon('close')]) : null,
    ]) : null,
    desc ? el('p', { class: 'modal__desc', text: desc }) : null,
    body,
    actions.length ? el('div', { class: 'modal__foot' }, actions) : null,
  ]);
  const root = el('div', { class: 'modal open' }, [
    el('div', { class: 'modal__backdrop', onclick: () => (dismissible ? closeModal() : null) }),
    card,
  ]);
  const onKey = (e) => {
    if (e.key !== 'Escape' || !dismissible) return;
    e.stopPropagation();
    closeModal();
  };
  document.addEventListener('keydown', onKey, true);
  modalCleanup = () => { document.removeEventListener('keydown', onKey, true); finish(); };
  document.body.appendChild(root);
  modalEl = root;
  return card;
}

/** 输入框弹窗 → Promise<string|null>（null 表示取消） */
export function promptText({
  title = '输入', label = '', desc = '', value = '', placeholder = '',
  okText = '确定', multiline = false,
} = {}) {
  return new Promise((resolve) => {
    const input = el(multiline ? 'textarea' : 'input', {
      type: multiline ? null : 'text',
      placeholder,
      rows: multiline ? '3' : null,
    });
    input.value = value;
    const body = el('div', { class: 'field' }, [
      label ? el('div', { class: 'field__label', text: label }) : null,
      input,
    ]);
    let result = null;
    openModal({
      title, desc, body,
      actions: [
        el('button', { class: 'btn', text: '取消', onclick: () => closeModal() }),
        el('button', { class: 'btn btn--primary', text: okText, onclick: () => { result = input.value; closeModal(); } }),
      ],
      onClose: () => resolve(result),
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !multiline) { e.preventDefault(); result = input.value; closeModal(); }
      e.stopPropagation(); // 输入时不要触发全局快捷键
    });
    requestAnimationFrame(() => { input.focus(); input.select?.(); });
  });
}

/** 确认弹窗 → Promise<boolean> */
export function confirmModal({ title = '确认操作', desc = '', okText = '确定', cancelText = '取消', danger = false } = {}) {
  return new Promise((resolve) => {
    let result = false;
    openModal({
      title, desc,
      actions: [
        el('button', { class: 'btn', text: cancelText, onclick: () => closeModal() }),
        el('button', {
          class: 'btn ' + (danger ? 'btn--danger' : 'btn--primary'),
          text: okText,
          onclick: () => { result = true; closeModal(); },
        }),
      ],
      onClose: () => resolve(result),
    });
  });
}

/* ---------------- 曲目列表 ---------------- */
/* 歌手 / 专辑单元格：能拿到 id 就渲染成可点的入口（→ 详情页），
 * 拿不到（平台搜索链路没有这两个字段）就退回纯文本，避免出现死链。
 * 真正的跳转由 app.js 监听 window 上的 guman:open 事件处理，
 * 这样 ui.js 不用反向依赖编排层。 */
function openDetail(kind, id) {
  if (!id) return;
  window.dispatchEvent(new CustomEvent('guman:open', { detail: { kind, id: String(id) } }));
}

function artistCell(t) {
  const names = Array.isArray(t.artistNames) && t.artistNames.length
    ? t.artistNames
    : String(t.artist || '').split('/').filter(Boolean);
  const ids = Array.isArray(t.artistIds) ? t.artistIds : [];
  const node = el('div', { class: 'track__artist' });
  if (!names.length) { node.textContent = '未知艺人'; return node; }
  names.forEach((name, i) => {
    if (i) node.appendChild(document.createTextNode('/'));
    const id = ids[i];
    if (!id) { node.appendChild(document.createTextNode(name)); return; }
    node.appendChild(el('span', {
      class: 'track__artist-link',
      role: 'link',
      tabindex: '-1',
      dataset: { artistId: String(id) },
      title: `查看歌手 ${name}`,
      text: name,
    }));
  });
  return node;
}

function albumCell(t) {
  const node = el('div', { class: 'track__album' });
  if (!t.album) return node;
  if (!t.albumId) { node.textContent = t.album; return node; }
  node.appendChild(el('span', {
    class: 'track__album-link',
    role: 'link',
    tabindex: '-1',
    dataset: { albumId: String(t.albumId) },
    title: `查看专辑 ${t.album}`,
    text: t.album,
  }));
  return node;
}

function syncFavButton(btn, on) {
  btn.classList.toggle('is-on', on);
  btn.title = on ? '取消收藏' : '收藏';
  btn.innerHTML = '';
  btn.appendChild(icon(on ? 'heart-fill' : 'heart'));
  if (on) btn.querySelector('svg').style.fill = 'currentColor';
}

export function renderTrackList(container, tracks, {
  onPlay,
  currentId,
  currentSource,
  showAlbum = false,
  onAddQueue = null,
  onFav = null,
  onRemove = null,
  removeTitle = '删除',
  compact = false,
  onDownload = null,
  showSource = false,
  onMenu = null,
} = {}) {
  container.innerHTML = '';
  if (!tracks.length) return;
  const frag = document.createDocumentFragment();
  tracks.forEach((t, i) => {
    const active = String(t.id) === String(currentId) &&
      (!currentSource || !t.source || t.source === currentSource) &&
      (currentSource || !t.source || t.source !== 'local' || String(t.id) === String(currentId));
    const seen = markAnimated(`tr:${t.source || 'online'}:${trackKey(t)}`);
    const animateIn = !seen && i < 14;
    const row = el('div', {
      class: 'track' + (animateIn ? ' reveal' : '') + (active ? ' is-active' : '') + (showAlbum ? '' : ' track--noalbum'),
      role: 'button',
      tabindex: '0',
      dataset: { idx: String(i), trackId: String(t.id), trackSource: t.source || 'online' },
      'aria-label': `${t.name}${t.artist ? ' - ' + t.artist : ''}`,
    });
    // 只给前 14 行加错峰入场；长列表后续行直接显示，减少一次性动画数量
    if (animateIn) row.style.setProperty('--reveal-delay', Math.min(i, 6) * 24 + 'ms');

    const idx = el('div', { class: 'track__idx' }, [
      el('span', { class: 'track__num', text: String(i + 1).padStart(2, '0') }),
      el('span', { class: 'track__playicon' }, [icon('play')]),
      el('span', { class: 'track__eq' }, [el('span'), el('span'), el('span')]),
    ]);
    row.appendChild(idx);

    const titleKids = [document.createTextNode(t.name)];
    const srcs = Array.isArray(t.sources) ? t.sources : null;
    if (srcs && srcs.length) {
      // 聚合行的来源徽标：最多 4 个平台 + 余量，后跟「N 个来源」
      const srcWrap = el('span', { class: 'track__srcs' });
      const plats = [...new Set(srcs.map((s) => s && s.platform).filter(Boolean))];
      plats.slice(0, 4).forEach((p) => {
        srcWrap.appendChild(el('span', {
          class: 'track__srcb', 'data-plat': p, text: PLATFORM_LABELS[p] || p,
        }));
      });
      if (plats.length > 4) {
        srcWrap.appendChild(el('span', { class: 'track__srcb track__srcb--more', text: `+${plats.length - 4}` }));
      }
      if (srcs.length > 1) {
        srcWrap.appendChild(el('span', { class: 'track__srccount', text: `${t.sourceCount || srcs.length} 个来源` }));
      }
      titleKids.push(srcWrap);
    } else if (showSource) {
      titleKids.push(el('span', {
        class: 'track__src' + (t.platform && t.platform !== 'wy' ? ' track__src--plat' : ''),
        'data-plat': t.platform || 'wy',
        text: t.source === 'local' ? '本地' : (PLATFORM_LABELS[t.platform] || '网易云'),
      }));
    }
    if (t.vip) titleKids.push(el('span', { class: 'track__vip', text: 'VIP' }));
    if (t.variant) titleKids.push(el('span', { class: 'track__variant', text: t.variant }));
    if (t.decrypted && t.format) {
      // 解密徽标：说明这首是从加密音频（ncm/qmc…）解出来的，
      // 用锁形图标 + 原始格式缩写，和 VIP / 来源徽标同一条视觉语言。
      titleKids.push(el('span', { class: 'track__decrypt', title: '加密音频已解密' }, [
        icon('lock-open'),
        el('b', { text: t.format.toUpperCase() }),
      ]));
    }

    row.appendChild(el('div', { class: 'track__main' }, [
      el('div', { class: 'track__title' }, titleKids),
      artistCell(t),
    ]));

    if (showAlbum) row.appendChild(albumCell(t));

    const actions = el('div', { class: 'track__actions' });
    if (onAddQueue) {
      actions.appendChild(el('button', { class: 'iconbtn', 'data-act': 'queue', title: '加入播放队列', 'aria-label': '加入播放队列' }, [icon('plus')]));
    }
    if (onDownload) {
      actions.appendChild(el('button', { class: 'iconbtn', 'data-act': 'down', title: '下载这首歌', 'aria-label': '下载这首歌' }, [icon('download')]));
    }
    if (onFav !== false) {
      const b = el('button', { class: 'iconbtn', 'data-act': 'fav', title: '收藏', 'aria-label': '收藏' });
      b.dataset.favFor = trackKey(t);
      syncFavButton(b, store.isFav(trackKey(t)));
      actions.appendChild(b);
    }
    if (onRemove) {
      actions.appendChild(el('button', { class: 'iconbtn', 'data-act': 'remove', title: removeTitle, 'aria-label': removeTitle }, [icon('trash')]));
    }
    row.appendChild(actions);

    row.appendChild(el('div', { class: 'track__dur', text: fmtMs(t.duration) }));
    frag.appendChild(row);
  });
  container.appendChild(frag);
  bindTrackDelegation(container, tracks, { onPlay, onAddQueue, onFav, onRemove, onMenu, onDownload });
}

/* 曲目列表事件委托
 * 早先每行要绑 click/dblclick/keydown/contextmenu + 若干按钮监听器：
 * 一屏 30 行 ≈ 150 个监听器，几百行的歌单会上千个，分类点击与内存都不划算。
 * 现在容器上只绑一次，行内用 data-idx 回查曲目。 */
function bindTrackDelegation(container, tracks, opts) {
  let st = container.__trackDelegate;
  if (st) { st.tracks = tracks; st.opts = opts; return st; }
  st = { tracks, opts };
  container.__trackDelegate = st;

  const hitOf = (e) => {
    const row = e.target.closest ? e.target.closest('.track') : null;
    if (!row || !container.contains(row)) return null;
    const t = st.tracks[Number(row.dataset.idx)];
    return t ? { row, t, i: Number(row.dataset.idx) } : null;
  };

  // 行内的歌手 / 专辑链接（有 id 时才渲染）：返回 { kind, id }
  const linkOf = (e) => {
    const a = e.target.closest ? e.target.closest('[data-artist-id],[data-album-id]') : null;
    if (!a || !container.contains(a)) return null;
    if (a.dataset.artistId) return { kind: 'artist', id: a.dataset.artistId };
    if (a.dataset.albumId) return { kind: 'album', id: a.dataset.albumId };
    return null;
  };

  container.addEventListener('click', (e) => {
    const hit = hitOf(e);
    if (!hit) return;
    const o = st.opts || {};
    // 行内的歌手 / 专辑名是独立入口：先拦下来，避免顺带触发整行的播放
    const credit = linkOf(e);
    if (credit) { e.stopPropagation(); openDetail(credit.kind, credit.id); return; }
    const btn = e.target.closest('[data-act]');
    if (btn && container.contains(btn)) {
      e.stopPropagation();
      const act = btn.dataset.act;
      if (act === 'down') { o.onDownload?.(hit.t, hit.i); return; }
      if (act === 'queue') { o.onAddQueue?.(hit.t, hit.i); return; }
      if (act === 'remove') { o.onRemove?.(hit.t, hit.i); return; }
      if (act === 'fav') {
        const now = o.onFav ? o.onFav(hit.t) : store.toggleFav(hit.t);
        syncFavButton(btn, now);
        window.dispatchEvent(new CustomEvent('guman:favchange'));
        toast(now ? '已收藏' : '已取消收藏');
      }
      return;
    }
    o.onPlay?.(hit.t, hit.i);
  });

  container.addEventListener('dblclick', (e) => {
    const hit = hitOf(e);
    if (!hit) return;
    if (e.target.closest && e.target.closest('[data-act]')) return;
    // 双击 = 用当前列表整体替换播放队列（列表设置可关）
    if (store.get('dblClickSwitch')) { e.preventDefault(); st.opts?.onPlay?.(hit.t, hit.i); }
  });

  container.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const hit = hitOf(e);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    st.opts?.onPlay?.(hit.t, hit.i);
  });

  container.addEventListener('contextmenu', (e) => {
    const hit = hitOf(e);
    if (!hit) return;
    if (!st.opts?.onMenu) return;
    e.preventDefault();
    st.opts.onMenu(hit.t, hit.i, { x: e.clientX, y: e.clientY });
  });
  return st;
}

/* ---------------- 分页 ---------------- */
// 页码序列：总页数 ≤7 全展示，否则 1 … N-1 N … last（当前页 ±1）
function pageList(page, pageCount) {
  const out = [];
  if (pageCount <= 7) {
    for (let i = 1; i <= pageCount; i++) out.push(i);
    return out;
  }
  out.push(1);
  if (page > 3) out.push('…');
  for (let i = Math.max(2, page - 1); i <= Math.min(pageCount - 1, page + 1); i++) out.push(i);
  if (page < pageCount - 2) out.push('…');
  out.push(pageCount);
  return out;
}

// 分页条：info（总数/当前页）+ 页码按钮。onChange(page) 由调用方决定翻页方式
// （服务端翻页重新请求 / 客户端切片重渲染）。
export function pager({ page = 1, pageCount = 1, total = null, unit = '项', onChange }) {
  const wrap = el('div', { class: 'pager', role: 'navigation', 'aria-label': '分页' });
  // aria-live：翻页后只换内容不换焦点，读屏需要主动播报新的「第 x / y 页」
  const info = el('div', { class: 'pager__info', 'aria-live': 'polite' });
  const infoParams = total != null
    ? { n: total, unit: tr(unit), page, pages: pageCount, showPage: pageCount > 1 }
    : { page, pages: pageCount, showPage: true };
  tpl(info, total != null
    ? (pageCount > 1 ? '共 {n} {unit} · 第 {page} / {pages} 页' : '共 {n} {unit}')
    : '第 {page} / {pages} 页', infoParams);
  const btns = el('div', { class: 'pager__btns' });
  const mk = (child, p, opts = {}) => el('button', {
    class: 'pager__btn' + (opts.active ? ' is-active' : ''),
    title: opts.title || `第 ${p} 页`,
    'aria-label': opts.title || `第 ${p} 页`,
    'aria-current': opts.active ? 'page' : null,
    disabled: !!opts.disabled,
    onclick: () => onChange(p),
  }, child);
  btns.appendChild(mk(icon('chevron-left'), page - 1, { disabled: page <= 1, title: '上一页' }));
  pageList(page, pageCount).forEach((p) => {
    if (p === '…') btns.appendChild(el('span', { class: 'pager__ellipsis', text: '…' }));
    else btns.appendChild(mk(String(p), p, { active: p === page }));
  });
  btns.appendChild(mk(icon('chevron-right'), page + 1, { disabled: page >= pageCount, title: '下一页' }));
  wrap.append(info, btns);
  return wrap;
}

/* ---------------- 标题区 ---------------- */
export function heading(kicker, title, sub, cta) {
  return el('div', { class: 'view-head' }, [
    el('div', {}, [
      kicker ? el('div', { class: 'kicker', text: kicker }) : null,
      el('h1', { class: 'h-title', text: title }),
      sub ? el('p', { class: 'h-sub', text: sub }) : null,
    ]),
    cta ? el('div', { class: 'view-head__cta' }, Array.isArray(cta) ? cta : [cta]) : null,
  ]);
}

export function skeletonCards(count = 6) {
  return el('div', { class: 'grid' }, Array.from({ length: count }, () => el('div', { class: 'skeleton skeleton-card' })));
}
export function skeletonRows(count = 8) {
  return el('div', { class: 'tracklist' }, Array.from({ length: count }, () => el('div', { class: 'skeleton skeleton-row' })));
}

/* ---------------- 横向货架（借鉴 Coda 的 Shelf） ----------------
 * 桌面端宽屏下，纵向网格会把「精选歌单」压成三四行、把首屏撑得很长；
 * 改成横向轨道后，右侧露出下一张卡片的一角，暗示「还能往右滑」，
 * 首屏能同时容纳更多区块，也更接近流媒体客户端的浏览节奏。
 *
 * 实现要点：
 *   - 容器 padding 与页面同宽，轨道内部负 margin 抵消，让卡片能贴着页面边缘滚出
 *   - 滚轮纵向手势在轨道内转成横向滚动（桌面鼠标最常见的滑法）
 *   - 左右两端各挂一个渐隐遮罩 + 箭头按钮，滚到头时自动隐藏
 */
export function shelf({ children = [], className = '' } = {}) {
  const wrap = el('div', { class: ('shelf ' + className).trim() });
  const track = el('div', { class: 'shelf__track', tabindex: '0', role: 'region' });
  (Array.isArray(children) ? children : [children]).forEach((c) => c && track.appendChild(c));
  wrap.appendChild(track);

  const prev = el('button', { class: 'shelf__arrow shelf__arrow--prev', title: '向左', 'aria-label': '向左滚动' }, [icon('chevron-left')]);
  const next = el('button', { class: 'shelf__arrow shelf__arrow--next', title: '向右', 'aria-label': '向右滚动' }, [icon('chevron-right')]);
  wrap.append(prev, next);

  const step = () => Math.max(track.clientWidth * 0.8, 240);
  const sync = () => {
    const overflow = track.scrollWidth - track.clientWidth > 8;
    wrap.classList.toggle('is-overflow', overflow);
    wrap.classList.toggle('at-start', track.scrollLeft <= 4);
    wrap.classList.toggle('at-end', track.scrollLeft + track.clientWidth >= track.scrollWidth - 4);
  };
  prev.addEventListener('click', () => track.scrollBy({ left: -step(), behavior: 'smooth' }));
  next.addEventListener('click', () => track.scrollBy({ left: step(), behavior: 'smooth' }));

  // 纵向滚轮 → 横向滚动：只在轨道确实溢出时接管，避免把整页滚动吃掉
  track.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    if (track.scrollWidth - track.clientWidth <= 8) return;
    e.preventDefault();
    track.scrollLeft += e.deltaY;
  }, { passive: false });

  track.addEventListener('scroll', sync, { passive: true });
  // 卡片是异步塞进来的（骨架屏 → 真实数据），用 ResizeObserver 兜住首次布局
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => sync());
    ro.observe(track);
    track.__shelfRO = ro;
  }
  requestAnimationFrame(sync);
  return wrap;
}
