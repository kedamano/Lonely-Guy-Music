// 孤男音乐 · 编排层：路由 / 视图 / 播放控制 / 队列 / 声场 / 歌词 / 快捷键
import { store, EQ_FREQS, EQ_PRESETS, EQ_PRESET_LABELS } from './store.js';
import { api, normalizeTrack, normalizePlaylist } from './api.js';
import { Player } from './player.js';
import { createVisualizer } from './visualizer.js';
import { analyzeTrack, readTrackBeat } from './beat-analyzer.js';
import { resolveMode, pulseAt, currentMotion, nextMode } from './listening-modes.js';
import { startAmbient, stopAmbient } from './ambient.js';
import { activeLine, parseLRC } from './lyrics.js';
import { lineProgress, wordProgress } from './karaoke.js';
import {
  el, icon, hydrateIcons, setIcon, setCover, cover, fmtTime, fmtMs, toast,
  renderPlaylistGrid, renderTrackList, heading, emptyState, trackKey,
  skeletonCards, skeletonRows, playCountText, proxyUrl, pager, PLATFORM_LABELS,
  openMenu, openModal, closeModal, promptText, confirmModal, shelf,
} from './ui.js';
import { SettingsView } from './settings.js';
import { applyLang, currentLang, tpl, tr } from './i18n.js';
import { accountState, refreshAccount, paintAccount, openAccountMenu, openLoginModal } from './account.js';
import { library } from './library.js';
import { paletteFor, applyPalette, clearPalette, paletteEnabled } from './palette.js';
import * as radio from './radio.js';

const $ = (id) => document.getElementById(id);
const view = $('view');
const player = new Player();
let viz = null;

// 听歌模式的律动脉冲：复用可视化器已有的平滑能量，绝不另建 AnalyserNode。
// 关闭动画或系统减少动态时返回 0，静态光晕仍由 listeningGlow() 提供。
function listeningPulse() {
  if (!viz || !currentMotion()) return 0;
  const mode = resolveMode(store.get('listeningMode'));
  if (!mode.pulse) return 0;
  const beat = player.current ? readTrackBeat(player.current) : null;
  if (!beat || !(beat.bpm > 0)) return 0;
  const raw = pulseAt(player.audio?.currentTime || 0, beat, viz.energy);
  return Math.min(1, raw * (0.45 + mode.pulse));
}

function listeningGlow() {
  return resolveMode(store.get('listeningMode')).glow;
}

// 迷你窗只留一个模式徽标：非迷你模式由 CSS 隐藏，不额外堆界面
function paintModeBadge() {
  const btn = $('pbMode');
  if (!btn) return;
  const key = store.get('listeningMode');
  const mode = resolveMode(key);
  const active = !!mode.icon;
  btn.hidden = !active;
  btn.dataset.mode = key;
  btn.title = active ? `听歌模式：${mode.label}（点击切换）` : '';
  btn.setAttribute('aria-label', active ? btn.title : '听歌模式');
  if (active) setIcon(btn, mode.icon.replace(/^i-/, ''));
}
let lyricEls = [];
let lastLyricIdx = -1;
let routeToken = 0;
let currentRoute = 'discover';
// 首屏一次性渲染完成前，账号/平台健康等异步事件只更新状态、不重画视图，
// 否则 router 刚画完又被事件整页重画一次，切页会明显卡一下。
let appReady = false;
let settingsView = null;
let queueOpen = false;
let searchTimer = null;

/* ---------------- 路由 ---------------- */
const routes = {
  discover: renderDiscover,
  hall: renderHall,
  radio: renderRadio,
  search: renderSearch,
  local: renderLocal,
  mine: renderMine,
  settings: renderSettings,
};
function setActiveNav(name) {
  document.querySelectorAll('.nav__item').forEach((b) => b.classList.toggle('is-active', b.dataset.route === name));
}
function navigate(name, param) {
  const hash = param ? `#/${name}/${param}` : `#/${name}`;
  if (location.hash === hash) router();
  else location.hash = hash;
}
function goBack() {
  if (history.length > 1) history.back();
  else navigate('discover');
}
async function router() {
  // 切页期间暂停常驻装饰动画、关闭卡片 hover 位移，
  // 避免与入场过渡抢合成线程（详见 styles.css 的 V3 段）。
  document.documentElement.classList.add('is-routing');
  window.clearTimeout(router._settle);
  router._settle = window.setTimeout(() => {
    document.documentElement.classList.remove('is-routing');
  }, 180);
  // 离开当前列表前记住滚动位置；渲染期间冻结采样，避免清空容器触发
  // 的 scroll=0 把旧路由的位置覆盖掉。
  beginRouteScroll();
  const token = ++routeToken;
  const h = location.hash.replace(/^#\/?/, '');
  const [name, param] = h.split('/');
  if (name === 'playlist' && param) {
    currentRoute = 'playlist';
    setActiveNav('');
    try {
      return await renderPlaylist(param, token);
    } finally {
      finishRouteScroll(token);
    }
  }
  if (name === 'sheet' && param) {
    currentRoute = 'sheet';
    setActiveNav('mine');
    try {
      return await renderSheet(param, token);
    } finally {
      finishRouteScroll(token);
    }
  }
  // 歌手 / 专辑详情：曲目行里的歌手名、专辑名以及专辑卡片都会落到这两条路由
  if (name === 'artist' && param) {
    currentRoute = 'artist';
    setActiveNav('');
    try {
      return await renderArtist(param, token);
    } finally {
      finishRouteScroll(token);
    }
  }
  if (name === 'album' && param) {
    currentRoute = 'album';
    setActiveNav('');
    try {
      return await renderAlbum(param, token);
    } finally {
      finishRouteScroll(token);
    }
  }
  // #/mine/pins 这类深链：直接把「我的」切到指定分页
  if (name === 'mine' && param && MINE_TABS.some((t) => t.key === param)) mineTab = param;
  currentRoute = routes[name] ? name : 'discover';
  setActiveNav(currentRoute);
  try {
    await (routes[name] || renderDiscover)(token);
    applyLang(currentLang(), view); // 新渲染的节点套用当前语言
  } finally {
    finishRouteScroll(token);
  }
}
window.addEventListener('hashchange', router);

/* ---------------- 视图：发现 ---------------- */
// 游客态（网易云返回 profile:null + anonimousUser:true）时，界面看起来"登录了却什么都没有"，
// 需要在首屏说清楚原因并给出去主账号重扫的入口。
let anonBarDismissed = false;

async function reloginMainAccount() {
  try { await api.logout(); await refreshAccount(); } catch (_) { /* 退出失败也继续给扫码入口 */ }
  openLoginModal();
}

function anonBanner() {
  const st = accountState();
  if (anonBarDismissed || !st.loggedIn || !st.user?.anonymous) return null;
  const banner = el('div', { class: 'anonbar reveal' }, [
    el('div', { class: 'anonbar__txt' }, [
      el('div', { class: 'anonbar__title', text: '当前是网易云游客账号' }),
      el('div', {
        class: 'anonbar__desc',
        text: '收藏、订阅、播放记录都能正常用，但网易云没有给这个账号昵称和头像，个性化推荐也基本是空的。'
          + '请在手机网易云 App 里确认已登录主账号，再回来重新扫码。',
      }),
    ]),
    el('button', { class: 'btn btn--small', onclick: () => reloginMainAccount() }, [icon('user'), '换主账号登录']),
    el('button', {
      class: 'btn-ghost',
      onclick: () => { anonBarDismissed = true; banner.remove(); },
    }, ['不再提示']),
  ]);
  return banner;
}

/* ---------------- 平台健康横幅 ----------------
 * 非官方接口坏掉是常态。以前用户只能点播放后看一条长得和「这首歌没源」一模一样的报错，
 * 现在探测结论先落在后端，首屏直接说清「哪个平台从什么时候开始不可用」，并把入口指到设置页。
 */
let healthAlert = null;
let healthDismissed = false;

async function refreshHealth() {
  const d = await api.platformHealth().catch(() => null);
  const prev = healthAlert;
  const next = d && d.alert ? d.alert : null;
  const changed = JSON.stringify(next) !== JSON.stringify(prev);
  healthAlert = next;
  // 换了一个平台坏掉，说明是新的故障，之前「不再提示」不该继续遮住它
  if (next && (!prev || prev.key !== next.key)) healthDismissed = false;
  if (changed && appReady && currentRoute === 'discover') renderDiscover(routeToken);
  return d;
}

function healthBanner() {
  if (healthDismissed || !healthAlert) return null;
  const a = healthAlert;
  const more = a.count > 1 ? tr(`等 ${a.count} 个平台`) : '';
  const banner = el('div', { class: 'anonbar is-warn reveal' }, [
    el('div', { class: 'anonbar__txt' }, [
      el('div', { class: 'anonbar__title', text: `${a.label}${tr('的搜索或取链不可用')}${more}` }),
      el('div', { class: 'anonbar__desc', text: `${tr('探测时间：')}${new Date(a.since).toLocaleString()}${a.reason ? ` · ${a.reason}` : ''}${tr('；其他平台不受影响，遇到播不出来的歌可以直接换源。')}` }),
    ]),
    el('button', {
      class: 'btn btn--small',
      onclick: () => { location.hash = '#/settings'; },
    }, [icon('activity'), '查看平台健康']),
    el('button', {
      class: 'btn-ghost',
      onclick: () => { healthDismissed = true; banner.remove(); },
    }, ['本次不再提示']),
  ]);
  return banner;
}

async function renderDiscover(token) {
  view.innerHTML = '';
  const ab = anonBanner();
  if (ab) view.appendChild(ab);
  const hb = healthBanner();
  if (hb) view.appendChild(hb);
  view.appendChild(heading(
    'DISCOVER', '孤男音乐',
    '把任意设备的扬声器，变成一台声场仪表盘。在线曲库 × 本地音乐 × 实时频谱。',
  ));

  const bars = el('div', { class: 'hero__bars' });
  for (let i = 0; i < 9; i++) {
    const bar = el('span', { class: 'hero__bar' });
    bar.style.animationDelay = (i * 0.13) + 's';
    bar.style.animationDuration = (1.5 + (i % 4) * 0.22) + 's';
    bars.appendChild(bar);
  }
  const hero = el('div', { class: 'hero reveal' }, [
    el('div', { class: 'hero__body' }, [
      el('div', { class: 'hero__big', html: '在<em>深夜</em><br>听见自己' }),
      el('p', { class: 'hero__desc', text: '聚合精选歌单与十二个主题电台；打开声场面板，实时频谱、图形均衡器与睡眠定时都已就位。' }),
      el('div', { class: 'hero__cta' }, [
        el('button', { class: 'btn-primary', onclick: playRandom }, [icon('shuffle'), '随机来一首']),
        el('button', { class: 'btn-ghost', onclick: () => navigate('radio') }, [icon('radio'), '打开电台']),
        el('button', { class: 'btn-ghost', onclick: () => navigate('hall') }, [icon('hall'), '浏览音乐馆']),
      ]),
    ]),
    el('div', { class: 'hero__art' }, [
      el('div', { class: 'hero__art-label', text: 'LIVE SOUNDSTAGE' }),
      bars,
      el('div', { class: 'hero__now' }, [
        el('div', { class: 'hero__now-label', text: '正在播放' }),
        el('div', { class: 'hero__now-title', id: 'heroNowTitle', text: player.current?.name || '等待第一首歌' }),
        el('div', { class: 'hero__now-artist', id: 'heroNowArtist', text: player.current?.artist || '随机来一首，点亮声场' }),
      ]),
    ]),
  ]);
  view.appendChild(hero);

  // 电台精选：把「调频」放到首屏，点卡片直接进入电台并开始播放
  const radioSec = el('section', { class: 'section reveal' }, [
    el('div', { class: 'section__head' }, [
      el('div', { class: 'section__title', html: '为你调频 <span class="section__sub">选一个频率，连续听下去</span>' }),
      el('button', { class: 'section__more', onclick: () => navigate('radio') }, ['全部电台', icon('chevron-right')]),
    ]),
  ]);
  const radioRow = el('div', { class: 'discover-radio' });
  radio.renderDiscoverStations(radioRow, { navigate });
  radioSec.appendChild(radioRow);
  view.appendChild(radioSec);

  // 每日推荐：登录时给个性化推荐，未登录降级到推荐新歌，离线也能出内容
  const daily = el('section', { class: 'section reveal' });
  view.appendChild(daily);
  applyDailyRecommend(daily, token);

  const sec = el('section', { class: 'section reveal' }, [
    el('div', { class: 'section__head' }, [
      el('div', { class: 'section__title', html: '精选歌单 <span class="section__sub">每日更新</span>' }),
      el('button', { class: 'section__more', onclick: () => navigate('hall') }, ['全部', icon('chevron-down')]),
    ]),
  ]);
  const grid = skeletonCards(6);
  sec.appendChild(grid);
  view.appendChild(sec);

  // 最近播放
  const recent = playableList(store.get('history') || []).slice(0, 6);
  if (recent.length) {
    const recentSec = el('section', { class: 'section reveal' }, [
      el('div', { class: 'section__head' }, [
        el('div', { class: 'section__title', html: '继续聆听 <span class="section__sub">最近播放</span>' }),
        el('button', { class: 'section__more', onclick: () => { mineTab = 'his'; navigate('mine'); } }, ['全部历史']),
      ]),
    ]);
    const list = el('div', { class: 'tracklist' });
    renderTrackList(list, recent, {
      onPlay: (t, i) => player.playTrack(t, recent, i),
      currentId: player.current?.id,
      currentSource: player.current?.source,
      onAddQueue: addQueueWithToast,
      onMenu: (t, i, pos) => openTrackMenu(t, i, pos, { scope: recent }),
      showSource: !!store.get('showSourceTag'),
      onDownload: store.get('downloadEnabled') ? (t) => downloadTrack(t) : null,
    });
    recentSec.appendChild(list);
    view.appendChild(recentSec);
  }
  revealIn();

  try {
    const r = await api.personalized();
    if (token !== routeToken) return;
    const list = (r.result || []).map(normalizePlaylist);
    // 横向货架：首屏就能看到更多歌单，右侧露出下一张提示可继续浏览
    const holder = el('div', { class: 'shelf-slot xfade' });
    renderPlaylistGrid(holder, list, openPlaylist, { shelf: true });
    grid.replaceWith(holder);
    // 入场由 .xfade 的 CSS 动画自动完成，不依赖下一帧补类。
    holder.classList.add('is-in');
  } catch (e) {
    if (token !== routeToken) return;
    grid.replaceWith(emptyState({
      iconName: 'alert', title: '歌单加载失败', desc: e.message,
      actions: [el('button', { class: 'btn', onclick: () => renderDiscover(++routeToken) }, [icon('refresh'), '重试'])],
    }));
  }
  revealIn();
}

/* ---------------- 每日推荐（首屏第一入口） ---------------- */
// 网易云的每日推荐按自然日生成，重复请求既慢又会让内容跳变，因此按天缓存；
// 登录态变化时缓存自动失效（key 里带 loggedIn），登录后立刻能看到个性化结果。
const DAILY_KEY = 'guman.daily.v1';
const todayStr = () => new Date().toLocaleDateString('en-CA'); // 本地时区的 YYYY-MM-DD

function readDailyCache() {
  try {
    const c = JSON.parse(localStorage.getItem(DAILY_KEY) || 'null');
    if (c && c.date === todayStr() && !!c.loggedIn === accountState().loggedIn) return c;
  } catch (_) { /* 缓存损坏按未命中处理 */ }
  return null;
}
function writeDailyCache(data) {
  try {
    localStorage.setItem(DAILY_KEY, JSON.stringify({ ...data, date: todayStr(), loggedIn: accountState().loggedIn }));
  } catch (_) { /* 超出配额只影响首屏缓存，不影响功能 */ }
}

async function applyDailyRecommend(sec, token) {
  const cached = readDailyCache();
  if (cached) { paintDaily(sec, cached); return; }
  sec.appendChild(skeletonRows(4));

  const loggedIn = accountState().loggedIn;
  let data = null;
  try {
    if (loggedIn) {
      const [songsR, resR] = await Promise.all([
        api.recommendSongs().catch(() => null),
        api.recommendResource().catch(() => null),
      ]);
      const raw = songsR?.recommend || songsR?.results || [];
      data = {
        kind: 'personal',
        songs: raw.slice(0, 10).map(normalizeTrack),
        reason: String(raw[0]?.reason || ''),
        playlists: (resR?.recommend || resR?.recommendation || []).map(normalizePlaylist).slice(0, 4),
      };
    } else {
      const r = await api.personalizedNewsong();
      data = { kind: 'new', songs: (r.result || []).map(normalizeTrack).slice(0, 10), reason: '', playlists: [] };
    }
  } catch (e) {
    if (token === routeToken) sec.remove(); // 拉不到就不在首屏留空壳
    return;
  }
  if (token !== routeToken) return;
  writeDailyCache(data);
  paintDaily(sec, data);
}

function paintDaily(sec, data) {
  sec.innerHTML = '';
  const songs = (data.songs || []).filter((t) => t && t.id);
  const pins = data.playlists || [];
  if (!songs.length && !pins.length) { sec.remove(); return; }

  // 借鉴 Coda ContentCrossfade：骨架屏 → 推荐内容整体交叉淡入，
  // 与内部 reveal 错峰配合，消除加载完成瞬间的生硬跳出。
  const inner = el('div', { class: 'xfade' });
  sec.appendChild(inner);
  const personal = data.kind === 'personal';
  inner.appendChild(el('div', { class: 'section__head' }, [
    el('div', { class: 'section__title' }, [
      personal ? '每日推荐' : '推荐新歌',
      el('span', { class: 'section__sub', text: personal ? '根据你的收听历史生成' : '网易云近期上新' }),
      data.reason ? el('span', { class: 'reco__reason', text: data.reason }) : null,
    ]),
    el('div', { class: 'section__actions' }, [
      songs.length ? el('button', { class: 'linkbtn', onclick: () => playCollection(songs, 0) }, [icon('play'), '播放全部']) : null,
      el('button', {
        class: 'section__more',
        onclick: () => { localStorage.removeItem(DAILY_KEY); renderDiscover(++routeToken); },
        title: '换一批',
      }, ['换一批', icon('refresh')]),
    ]),
  ]));

  if (songs.length) {
    const list = el('div', { class: 'tracklist' });
    renderTrackList(list, songs, {
      onPlay: (t, i) => player.playTrack(t, songs, i),
      currentId: player.current?.id,
      currentSource: player.current?.source,
      onAddQueue: addQueueWithToast,
      onMenu: (t, i, pos) => openTrackMenu(t, i, pos, { scope: songs }),
      showSource: !!store.get('showSourceTag'),
      onDownload: store.get('downloadEnabled') ? (t) => downloadTrack(t) : null,
    });
    inner.appendChild(list);
  }
  if (pins.length) {
    const holder = el('div', { class: 'shelf-slot', style: 'margin-top:14px' });
    renderPlaylistGrid(holder, pins, openPlaylist, { shelf: true });
    inner.appendChild(holder);
  }
  if (!personal && !accountState().loggedIn) {
    inner.appendChild(el('button', { class: 'pill pill--cta', onclick: () => openLoginModal() }, [
      icon('vip'), '登录网易云，解锁属于你的每日推荐',
    ]));
  }
  revealIn();
  // 容器淡入，与内部 reveal 错峰层叠；CSS 动画自带可见性兜底。
  inner.classList.add('is-in');
  applyLang(currentLang(), view);
}

/* ---------------- 视图：音乐馆 ---------------- */
const CATS = ['全部', '华语', '欧美', '日语', '韩语', '轻音乐', '摇滚'];
const HALL_PAGE_SIZE = 30;
let hallCat = '全部';
let hallPage = 1;
let hallPageCount = 1;
let hallTotal = null;
async function renderHall(token) {
  view.innerHTML = '';
  view.appendChild(heading('MUSIC HALL', '音乐馆', '按风格浏览热门歌单。'));
  const row = el('div', { class: 'cat-row reveal' });
  CATS.forEach((c) => {
    row.appendChild(el('button', {
      class: 'cat' + (c === hallCat ? ' is-active' : ''), text: c,
      'aria-pressed': c === hallCat ? 'true' : 'false',
      onclick: () => {
        if (hallCat === c) return;
        hallCat = c; hallPage = 1; // 换分类回到第一页
        row.querySelectorAll('.cat').forEach((b) => {
          const on = b.textContent === c;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        // 只换内容区：标题与分类行不动，避免整页闪一下
        paintHall(body, ++routeToken);
        $('view').scrollTop = 0;
      },
    }));
  });
  view.appendChild(row);
  const body = el('div', { class: 'hall-body' });
  view.appendChild(body);
  revealIn();
  // 等数据网格真正落到 DOM 再结束路由渲染，滚动位置恢复才有足够高度可落
  await paintHall(body, token);
}

async function paintHall(body, token) {
  const grid = skeletonCards(8);
  body.innerHTML = '';
  body.appendChild(grid);
  try {
    // 服务端分页：limit + offset，total 用于计算总页数
    const r = await api.topPlaylists(hallCat, HALL_PAGE_SIZE, (hallPage - 1) * HALL_PAGE_SIZE);
    if (token !== routeToken) return;
    hallTotal = Number(r.total || 0);
    hallPageCount = Math.max(1, Math.ceil(hallTotal / HALL_PAGE_SIZE));
    if (hallPage > hallPageCount) { hallPage = hallPageCount; return paintHall(body, token); }
    // 结果网格保持立即可见，只让卡片自身错峰入场。
    // 容器也参与淡入时，主线程一忙就会出现整块纯背景的空窗。
    const g = el('div', { class: 'grid' });
    renderPlaylistGrid(g, (r.playlists || []).map(normalizePlaylist), openPlaylist);
    grid.replaceWith(g);
    revealIn();
    body.appendChild(pager({
      page: hallPage, pageCount: hallPageCount, total: hallTotal, unit: '个歌单',
      onChange: (p) => {
        hallPage = Math.max(1, Math.min(hallPageCount, p));
        paintHall(body, ++routeToken);
        $('view').scrollTop = 0;
      },
    }));
  } catch (e) {
    if (token !== routeToken) return;
    grid.replaceWith(emptyState({
      iconName: 'alert', title: '加载失败', desc: e.message,
      actions: [el('button', { class: 'btn', onclick: () => paintHall(body, ++routeToken) }, [icon('refresh'), '重试'])],
    }));
  }
}

/* ---------------- 视图：电台 ---------------- */
async function renderRadio(token) {
  radio.renderRadioView(view, {
    isCurrent: () => token === routeToken,
    openTrackMenu: (t, i, pos, scope) => openTrackMenu(t, i, pos, { scope }),
    addQueue: addQueueWithToast,
    download: store.get('downloadEnabled') ? (t) => downloadTrack(t) : null,
  });
  applyLang(currentLang(), view);
}

/* ---------------- 视图：搜索 ---------------- */
const HOT_SEARCHES = ['夜曲', '稻香', '晴天', '欧美 R&B', '轻音乐', '摇滚'];
const SEARCH_PAGE_SIZE = 30;
const search = {
  query: '', type: 1, loading: false, error: '',
  songs: [], playlists: [], songCount: 0, playlistCount: 0,
  resultQuery: '', resultType: 0, resultPlatform: '', seq: 0,
  page: 1, pageCount: 1, total: 0,
  // 聚合搜索的局部失败（部分平台超时/限流），只提示不阻断结果
  errors: [],
  platformCount: 0,
  abort: null,
  // 多平台搜索：wy 走网易云 NCM，tx/kg/kw/mg 直接打平台接口，all 聚合
  platform: 'wy',
};

// 平台清单（后端 /api/platform/list 为准，失败回退内置，保证离线也能用界面）
const PLATFORM_FALLBACK = [
  { key: 'all', label: '聚合' },
  { key: 'wy', label: '网易云' }, { key: 'tx', label: 'QQ 音乐' }, { key: 'kg', label: '酷狗' },
  { key: 'kw', label: '酷我' }, { key: 'mg', label: '咪咕' }, { key: 'qs', label: '汽水' },
];
let platformOptions = PLATFORM_FALLBACK.slice();
let platformLoaded = false;
async function ensurePlatforms() {
  if (platformLoaded) return;
  platformLoaded = true;
  try {
    const list = await api.platformList();
    if (Array.isArray(list) && list.length) {
      platformOptions = [
        { key: 'all', label: '聚合', available: true },
        ...list.map((p) => ({
          key: p.key,
          label: p.label,
          available: p.available !== false,
          reason: p.reason || '',
          searchable: p.searchable !== false,
          viaSource: !!p.viaSource,
          playback: p.playback,
        })),
      ];
    }
  } catch (_) { /* 离线/接口异常时保持内置清单 */ }
}

/** 音源导入/启停后刷新平台可用性（汽水是否可搜取决于音源能力） */
function refreshPlatformAvailability() {
  platformLoaded = false;
  return ensurePlatforms().then(() => {
    if (currentRoute !== 'search') return;
    const old = view.querySelector('.platforms');
    if (old) old.replaceWith(platformChips());
  });
}
window.addEventListener('guman:sources-changed', () => { refreshPlatformAvailability(); });

// 平台搜索结果 → 统一曲目结构（与网易云曲目字段一致，额外带 platform/musicInfo）
function normalizePlatformTrack(t) {
  const sources = Array.isArray(t.sources)
    ? t.sources.map((s) => normalizePlatformTrack(s))
    : undefined;
  return {
    id: t.id,
    platform: t.platform,
    platformId: t.platformId,
    name: t.name,
    artist: t.artist,
    album: t.album,
    albumPic: t.albumPic,
    duration: t.duration,
    source: 'platform',
    playable: t.playable !== false,
    vip: !!t.vip,
    variant: t.variant || null,
    merged: !!t.merged,
    sourceCount: Number(t.sourceCount || 0) || (sources ? sources.length : 0),
    sources,
    qualityHints: t.qualityHints,
    musicInfo: t.musicInfo,
    matchScore: t.matchScore,
  };
}

function platformChips() {
  const wrap = el('div', { class: 'platforms reveal', role: 'tablist', 'aria-label': '搜索平台' });
  platformOptions.forEach((p) => {
    const active = search.platform === p.key;
    const disabled = p.available === false;
    wrap.appendChild(el('button', {
      type: 'button',
      class: 'platform' + (active ? ' is-active' : '') + (disabled ? ' is-disabled' : ''),
      'data-platform': p.key,
      role: 'tab',
      'aria-selected': active ? 'true' : 'false',
      'aria-disabled': disabled ? 'true' : 'false',
      title: disabled ? (p.reason || '当前不可用') : '',
      onclick: () => {
        if (disabled) {
          toast(p.reason || `${p.label} 当前不可用`, 2600, 'warn');
          return;
        }
        setSearchPlatform(p.key);
      },
    }, [
      el('span', { class: 'platform__dot', 'data-plat': p.key }),
      p.label,
    ]));
  });
  return wrap;
}

function setSearchPlatform(key) {
  if (search.platform === key) return;
  search.platform = key;
  search.page = 1;
  // 平台搜索只支持歌曲：从歌单 tab 切过来时自动回到歌曲
  if (key !== 'wy' && search.type === 1000) search.type = 1;
  document.querySelectorAll('[data-platform]').forEach((b) => {
    const on = b.dataset.platform === key;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  updateSearchTabs();
  if (search.query.trim()) runSearch(true);
  else renderSearchOutput();
}

function renderSearch() {
  view.innerHTML = '';
  view.appendChild(heading('SEARCH', '搜索', '多平台搜索：聚合 / 网易云 / QQ 音乐 / 酷狗 / 酷我 / 咪咕 / 汽水。聚合会把各平台同一首歌合并为一行，播放失败自动换源；汽水需先导入支持其搜索的洛雪音源。'));
  const input = el('input', {
    id: 'searchInput', type: 'text', placeholder: '想听点什么？歌曲 / 歌单 / 艺人',
    autocomplete: 'off', spellcheck: 'false',
    oninput: onSearchInput,
    onkeydown: (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commitSearch(); runSearch(true); }
      if (e.key === 'Escape') { e.target.value = ''; search.query = ''; resetSearchResults(); renderSearchOutput(); updateSearchTabs(); clearBtn.classList.add('hidden'); }
    },
  });
  input.value = search.query;
  const clearBtn = el('button', {
    class: 'searchclear' + (search.query ? '' : ' hidden'), title: '清空', 'aria-label': '清空搜索',
    onclick: () => {
      search.query = ''; input.value = ''; input.focus();
      resetSearchResults(); renderSearchOutput(); updateSearchTabs();
      clearBtn.classList.add('hidden');
    },
  }, [icon('close')]);
  const bar = el('div', { class: 'searchbar reveal' }, [
    el('span', {}, [icon('search')]),
    input,
    clearBtn,
    // 提示真正能用的唤起键（全局 / 跳到搜索），比写死 Enter 更有信息量
    el('kbd', { text: '/', title: '按 / 随时定位到搜索框' }),
  ]);
  view.appendChild(bar);
  view.appendChild(platformChips());

  const tabs = el('div', { class: 'tabs reveal' }, [
    el('div', { class: 'tab', 'data-search-type': '1', role: 'tab', tabindex: '0', onclick: () => setSearchType(1) }, [
      '歌曲', el('span', { class: 'tab__count', id: 'tabCountSongs' }),
    ]),
    el('div', { class: 'tab', 'data-search-type': '1000', role: 'tab', tabindex: '0', onclick: () => setSearchType(1000) }, [
      '歌单', el('span', { class: 'tab__count', id: 'tabCountPlaylists' }),
    ]),
  ]);
  tabs.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSearchType(Number(tab.dataset.searchType)); }
    });
  });
  view.appendChild(tabs);

  const out = el('div', { id: 'searchOut' });
  view.appendChild(out);
  updateSearchTabs();
  renderSearchOutput();
  revealIn();

  if (search.query.trim() && (search.resultQuery !== search.query.trim()
    || search.resultType !== search.type || search.resultPlatform !== search.platform)) {
    runSearch(true);
  }
  // 平台清单以后端为准：拿到后原地替换 chips（内置清单保证首帧不空）
  ensurePlatforms().then(() => {
    if (currentRoute !== 'search') return;
    const old = view.querySelector('.platforms');
    if (old) {
      old.replaceWith(platformChips());
      updateSearchTabs();
    }
  });
  requestAnimationFrame(() => {
    input.focus();
    const len = input.value.length;
    try { input.setSelectionRange(len, len); } catch (_) { /* ignore */ }
  });
}

function resetSearchResults() {
  search.songs = []; search.playlists = []; search.error = '';
  search.resultQuery = ''; search.resultType = 0; search.resultPlatform = '';
  search.errors = []; search.platformCount = 0;
  search.loading = false; search.seq += 1;
  if (search.abort) { try { search.abort.abort(); } catch (_) { /* ignore */ } search.abort = null; }
  search.page = 1; search.pageCount = 1; search.total = 0;
  if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
}

function onSearchInput(e) {
  search.query = e.target.value;
  const clearBtn = document.querySelector('.searchclear');
  if (clearBtn) clearBtn.classList.toggle('hidden', !search.query);
  if (!search.query.trim()) {
    resetSearchResults();
    renderSearchOutput();
    updateSearchTabs();
    return;
  }
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => runSearch(true), 300);
}

function setSearchType(type) {
  if (search.type === type) return;
  search.type = type;
  search.resultType = 0;
  search.page = 1; // 切 tab 回到第一页
  updateSearchTabs();
  if (search.query.trim()) runSearch(true);
  else renderSearchOutput();
}

function updateSearchTabs() {
  document.querySelectorAll('[data-search-type]').forEach((tab) => {
    const type = Number(tab.dataset.searchType);
    // 平台搜索只覆盖歌曲：非网易云平台隐藏「歌单」tab，避免切到空页面
    tab.style.display = type === 1000 && search.platform !== 'wy' ? 'none' : '';
    tab.classList.toggle('is-active', type === search.type);
    tab.setAttribute('aria-selected', type === search.type ? 'true' : 'false');
  });
  const sc = $('tabCountSongs'), pc = $('tabCountPlaylists');
  if (sc) { sc.textContent = search.songCount ? String(search.songCount) : ''; sc.classList.toggle('is-zero', !search.songCount); }
  if (pc) { pc.textContent = search.playlistCount ? String(search.playlistCount) : ''; pc.classList.toggle('is-zero', !search.playlistCount); }
}

async function runSearch(immediate = false) {
  const q = search.query.trim();
  if (!q) { renderSearchOutput(); return; }
  if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
  if (!immediate) {
    searchTimer = setTimeout(() => runSearch(true), 300);
    return;
  }

  const platform = search.platform;
  if (platform !== 'wy' && platform !== 'all') {
    const opt = platformOptions.find((p) => p.key === platform);
    if (opt && opt.available === false) {
      toast(opt.reason || `${opt.label} 当前不可用`, 2600, 'warn');
      return;
    }
  }

  // 取消上一次请求：快速输入/切平台时旧响应不允许再落到界面上
  if (search.abort) { try { search.abort.abort(); } catch (_) { /* ignore */ } }
  const ctrl = new AbortController();
  search.abort = ctrl;

  const seq = ++search.seq;
  search.loading = true;
  search.error = '';
  search.errors = [];
  search.platformCount = 0;
  renderSearchOutput();
  try {
    if (platform === 'all') {
      const d = await api.platformSearchAll(q, search.page, SEARCH_PAGE_SIZE, '', { signal: ctrl.signal });
      if (seq !== search.seq) return;
      search.songs = (d.list || []).map(normalizePlatformTrack);
      search.playlists = [];
      search.songCount = search.songs.length;
      search.playlistCount = 0;
      search.total = null;
      search.errors = Array.isArray(d.errors) ? d.errors : [];
      search.platformCount = (d.platforms || []).filter((p) => !p.error).length;
      search.pageCount = d.hasMore ? search.page + 1 : Math.max(1, search.page);
    } else if (platform !== 'wy') {
      // 直连平台接口（QQ / 酷狗 / 酷我 / 咪咕）：不分类型，统一按歌曲返回
      const d = await api.platformSearch(platform, q, search.page, SEARCH_PAGE_SIZE, { signal: ctrl.signal });
      if (seq !== search.seq) return;
      search.songs = (d.list || []).map(normalizePlatformTrack);
      search.playlists = [];
      // 平台接口不返回总数：徽标显示本页条数，分页用 hasMore 判断是否还有下一页
      search.songCount = search.songs.length;
      search.playlistCount = 0;
      search.total = null;
      search.pageCount = d.hasMore ? search.page + 1 : Math.max(1, search.page);
    } else {
      // 服务端分页：offset = (page-1) * pageSize
      const r = await api.search(q, search.type, SEARCH_PAGE_SIZE, (search.page - 1) * SEARCH_PAGE_SIZE, { signal: ctrl.signal });
      if (seq !== search.seq) return;
      if (search.type === 1) {
        search.songs = (r.result.songs || []).map(normalizeTrack);
        search.songCount = Number(r.result.songCount || search.songs.length);
        search.total = search.songCount;
      } else {
        search.playlists = (r.result.playlists || []).map(normalizePlaylist);
        search.playlistCount = Number(r.result.playlistCount || search.playlists.length);
        search.total = search.playlistCount;
      }
      search.pageCount = Math.max(1, Math.ceil(search.total / SEARCH_PAGE_SIZE));
    }
    search.resultQuery = q;
    search.resultType = search.type;
    search.resultPlatform = platform;
  } catch (e) {
    if (seq !== search.seq) return;
    if (e && e.name === 'AbortError') return;
    search.error = e.message || '网络异常';
  } finally {
    if (seq === search.seq) {
      search.loading = false;
      if (search.abort === ctrl) search.abort = null;
      updateSearchTabs();
      renderSearchOutput();
    }
  }
}

function commitSearch() {
  const q = search.query.trim();
  if (q) store.pushSearchHistory(q);
}

function applySearch(q, type = search.type) {
  search.query = q;
  search.type = type;
  search.page = 1; // 新搜索回到第一页
  if (String(q).trim()) store.pushSearchHistory(q);
  resetSearchResults();
  if (currentRoute === 'search') {
    renderSearch();
    runSearch(true);
  } else {
    navigate('search');
  }
}

// 搜索分页：服务端翻页，重新发起同关键词搜索
function searchPager() {
  return pager({
    page: search.page, pageCount: search.pageCount, total: search.total,
    unit: search.type === 1 ? '首歌曲' : '个歌单',
    onChange: (p) => {
      const target = Math.max(1, Math.min(search.pageCount, p));
      if (target === search.page) return;
      search.page = target;
      runSearch(true);
      $('view').scrollTop = 0;
    },
  });
}

function renderSearchOutput() {
  const out = $('searchOut');
  if (!out) return;
  out.innerHTML = '';
  const q = search.query.trim();
  if (!q) {
    // 引导页与结果页共用交叉淡入，避免「热门搜索」硬切入场
    const guide = buildSearchGuide();
    out.appendChild(guide);
    guide.classList.add('is-in');
    return;
  }

  if (search.loading || search.resultQuery !== q || search.resultType !== search.type
    || search.resultPlatform !== search.platform) {
    out.appendChild(el('div', { class: 'search-loading' }, [el('span', { class: 'spinner' }), `正在搜索「${q}」…`]));
    out.appendChild(skeletonRows(8));
    return;
  }
  if (search.error) {
    out.appendChild(emptyState({
      iconName: 'alert', title: '搜索失败', desc: search.error,
      actions: [el('button', { class: 'btn', onclick: () => runSearch(true) }, [icon('refresh'), '重试'])],
    }));
    return;
  }

  if (search.type === 1) {
    if (!search.songs.length) {
      out.appendChild(emptyState({
        iconName: 'search', title: `没有找到「${q}」`, desc: '换一个关键词，或者试试下方热门搜索。',
        actions: HOT_SEARCHES.slice(0, 3).map((h) => el('button', { class: 'btn', onclick: () => applySearch(h) }, [icon('search'), h])),
      }));
      return;
    }
    const metaText = el('div', { class: 'searchmeta__text' });
    const platLabel = (platformOptions.find((p) => p.key === search.platform) || {}).label || '';
    if (search.platform === 'all') {
      tpl(metaText, '聚合 · 找到 <b>{n}</b> 首 · {m} 个来源', {
        n: search.songCount || search.songs.length,
        m: search.platformCount || 0,
      });
    } else if (search.platform === 'wy') {
      tpl(metaText, '找到 <b>{n}</b> 首与「{q}」相关的歌曲', {
        n: search.songCount || search.songs.length,
        q: escapeHtml(q),
      });
    } else {
      tpl(metaText, '{plat} · 本页 <b>{n}</b> 首与「{q}」相关', {
        n: search.songCount || search.songs.length,
        q: escapeHtml(q),
        plat: platLabel,
      });
    }
    out.appendChild(el('div', { class: 'searchmeta' }, [
      metaText,
      el('div', { class: 'searchmeta__actions' }, [
        el('button', { class: 'btn btn--primary btn--small', onclick: () => playCollection(search.songs, 0) }, [icon('play'), '播放全部']),
        el('button', { class: 'btn btn--small', onclick: () => addAllToQueue(search.songs) }, [icon('plus'), '加入队列']),
      ]),
    ]));
    if (search.platform === 'all' && search.errors.length) {
      out.appendChild(el('div', { class: 'searchmeta__warn' }, [
        icon('alert'),
        el('span', {
          text: '部分平台失败：' + search.errors
            .map((e) => `${e.label || e.platform}（${e.message}）`).join('；'),
        }),
      ]));
    }
    const list = el('div', { class: 'tracklist xfade' });
    renderTrackList(list, search.songs, {
      onPlay: (t, i) => playCollection(search.songs, i),
      currentId: player.current?.id,
      currentSource: player.current?.source,
      onAddQueue: addQueueWithToast,
      onMenu: (t, i, pos) => openTrackMenu(t, i, pos, { scope: search.songs }),
      showSource: !!store.get('showSourceTag'),
      onDownload: store.get('downloadEnabled') ? (t) => downloadTrack(t) : null,
    });
    out.appendChild(list);
    if (search.pageCount > 1) out.appendChild(searchPager());
  } else {
    if (!search.playlists.length) {
      out.appendChild(emptyState({
        iconName: 'hall', title: `没有找到「${q}」相关歌单`, desc: '换一个关键词，或切到歌曲搜索。',
        actions: [el('button', { class: 'btn', onclick: () => setSearchType(1) }, [icon('search'), '搜歌曲'])],
      }));
      return;
    }
    const metaText = el('div', { class: 'searchmeta__text' });
    tpl(metaText, '找到 <b>{n}</b> 个与「{q}」相关的歌单', { n: search.playlistCount || search.playlists.length, q: escapeHtml(q) });
    out.appendChild(el('div', { class: 'searchmeta' }, [metaText]));
    const grid = el('div', { class: 'grid xfade' });
    renderPlaylistGrid(grid, search.playlists, (pl) => { commitSearch(); openPlaylist(pl); });
    out.appendChild(grid);
    if (search.pageCount > 1) out.appendChild(searchPager());
  }
  // 搜索结果内容由 .xfade CSS 动画自动淡入，不依赖下一帧补类。
  document.querySelectorAll('#searchOut .xfade').forEach((e) => e.classList.add('is-in'));
  revealIn();
  applyLang(currentLang(), view); // 搜索结果刷新后套用当前语言
}

function buildSearchGuide() {
  const wrap = el('div', { class: 'search-guide xfade' });
  const history = store.getSearchHistory();

  /* ---------- 最近搜索：标题行 + 可单删的 chips ---------- */
  if (history.length) {
    wrap.appendChild(el('div', { class: 'guide-head' }, [
      el('div', { class: 'guide-head__main' }, [icon('clock'), el('span', { text: '最近搜索' })]),
      el('button', {
        class: 'guide-head__clear', title: '清除全部最近搜索',
        onclick: () => { store.clearSearchHistory(); renderSearchOutput(); },
      }, [icon('close'), '清除']),
    ]));
    const row = el('div', { class: 'chiprow' });
    history.forEach((h) => {
      const chip = el('button', { class: 'schip', onclick: () => applySearch(h) }, [
        icon('clock'),
        el('span', { class: 'schip__text', text: h }),
      ]);
      // 单条删除：悬停显示 ×，点击不触发搜索
      const del = el('span', {
        class: 'schip__del', title: '删除这条记录', role: 'button', tabindex: '-1',
        onclick: (e) => { e.stopPropagation(); store.removeSearchHistory(h); renderSearchOutput(); },
      }, [icon('close')]);
      chip.appendChild(del);
      row.appendChild(chip);
    });
    wrap.appendChild(row);
  }

  /* ---------- 热门搜索：标题行 + 排名网格 ---------- */
  wrap.appendChild(el('div', { class: 'guide-head' }, [
    el('div', { class: 'guide-head__main' }, [icon('flame'), el('span', { text: '热门搜索' })]),
    el('span', { class: 'guide-head__hint', text: '大家都在搜' }),
  ]));
  const grid = el('div', { class: 'hotgrid' });
  HOT_SEARCHES.forEach((h, i) => {
    grid.appendChild(el('button', {
      class: 'hotgrid__item' + (i < 3 ? ' is-top' : ''),
      onclick: () => applySearch(h),
    }, [
      el('span', { class: 'hotgrid__rank', text: String(i + 1) }),
      el('span', { class: 'hotgrid__name', text: h }),
      icon('chevron-right', 'hotgrid__go'),
    ]));
  });
  wrap.appendChild(grid);
  return wrap;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------------- 视图：本地音乐 ---------------- */
let localPage = 1; // 本地曲库客户端分页页码

/** 加密音频能力面板：支持哪些加密格式、解密缓存统计、一键清理。 */
async function buildDecryptPanel() {
  const wrap = el('div', { class: 'decrypt-panel reveal' });
  const head = el('div', { class: 'decrypt-panel__head' }, [
    el('span', { class: 'decrypt-panel__title' }, [icon('lock-open'), '加密音频']),
    el('span', { class: 'decrypt-panel__sub', text: '导入时自动解密，缓存在本机' }),
  ]);
  const body = el('div', { class: 'decrypt-panel__body' });
  const actions = el('div', { class: 'decrypt-panel__actions' });
  wrap.appendChild(head);
  wrap.appendChild(body);
  wrap.appendChild(actions);

  async function refresh() {
    body.innerHTML = '<span class="decrypt-panel__loading">读取解密能力…</span>';
    actions.innerHTML = '';
    try {
      const info = await api.decryptInfo();
      const fmts = (info && info.formats) || [];
      const cache = (info && info.cache) || { count: 0, bytes: 0 };
      const maxMB = Math.round((info && info.maxBytes) / (1024 * 1024)) || 0;
      body.innerHTML = '';
      body.appendChild(el('div', { class: 'decrypt-panel__stats' }, [
        el('span', { class: 'decrypt-stat' }, [
          el('b', { text: String(cache.count) }),
          el('em', { text: ' 首已解密' }),
        ]),
        el('span', { class: 'decrypt-stat' }, [
          el('b', { text: (cache.bytes / (1024 * 1024)).toFixed(1) + ' MB' }),
          el('em', { text: ' 缓存占用' }),
        ]),
        el('span', { class: 'decrypt-stat decrypt-stat--max' }, [
          el('b', { text: maxMB + ' MB' }),
          el('em', { text: ' 单文件上限' }),
        ]),
      ]));
      if (fmts.length) {
        body.appendChild(el('div', { class: 'decrypt-panel__formats' }, [
          el('span', { class: 'decrypt-panel__label', text: '支持的加密格式' }),
          el('div', { class: 'decrypt-chips' }, fmts.map((f) => el('span', { class: 'decrypt-chip', text: f.toUpperCase() }))),
        ]));
      }
      if (cache.count > 0) {
        const btn = el('button', { class: 'btn btn--small btn--ghost', onclick: async () => {
          btn.disabled = true;
          btn.textContent = '清理中…';
          try {
            const r = await api.decryptClear();
            toast(`已清理解密缓存（${(r && r.data && r.data.removed) || 0} 个文件）`);
            await refresh();
          } catch (e) {
            btn.disabled = false;
            btn.textContent = '清空缓存';
            toast('清理失败：' + (e.message || ''), 4000, 'error');
          }
        } }, [icon('trash'), '清空缓存']);
        actions.appendChild(btn);
      }
    } catch (_) {
      body.innerHTML = '';
      body.appendChild(el('span', { class: 'decrypt-panel__empty', text: '后端解密能力不可用' }));
    }
  }
  await refresh();
  return wrap;
}

async function renderLocal(token) {
  view.innerHTML = '';
  await library.load(); // 服务端清单（Electron）；浏览器环境直接返回会话清单
  if (token !== routeToken) return;

  const persistNote = library.isServer();
  const cta = el('div', { class: 'view-head__cta' }, [
    el('button', { class: 'btn-primary', onclick: () => pickLocalFiles() }, [icon('plus'), '选择文件']),
    el('button', { class: 'btn-ghost', onclick: () => pickLocalDir() }, [icon('folder-plus'), '选择文件夹']),
  ]);
  view.appendChild(heading('LOCAL', '本地音乐',
    persistNote ? '导入的曲目登记在本机清单里，重启后依然在。' : '导入本地音频，用同一套播放器与声场播放。', cta));

  // 浏览器环境没有原生文件对话框，用隐藏 input 兜底（Electron 走主进程对话框）
  if (!persistNote) {
    view.appendChild(el('input', { id: 'fileInput', type: 'file', accept: 'audio/*,.flac,.m4a', multiple: 'true', style: 'display:none', onchange: (e) => importFiles(e.target.files) }));
    view.appendChild(el('input', { id: 'dirInput', type: 'file', accept: 'audio/*,.flac,.m4a', multiple: 'true', webkitdirectory: 'true', style: 'display:none', onchange: (e) => importFiles(e.target.files) }));
  }

  // 拖拽时把提示换成「松开即可导入 N 个文件」，用户不用猜这一下会丢进去多少
  const PLAIN_FORMATS = 'mp3 / flac / wav / ogg / m4a / aac / opus';
  const dropHint = el('span', { text: '  ·  支持 ' + PLAIN_FORMATS });
  const resetDropHint = () => { dropHint.textContent = '  ·  支持 ' + PLAIN_FORMATS; };
  const drop = el('div', { class: 'dropzone reveal' }, [
    icon('upload'),
    el('div', {}, [
      el('strong', { text: '把音频文件拖到这里' }),
      dropHint,
    ]),
  ]);
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('is-drag');
    const n = e.dataTransfer?.items?.length || 0;
    if (n > 0) dropHint.textContent = `  ·  松开即可导入 ${n} 个文件`;
  });
  drop.addEventListener('dragleave', () => { drop.classList.remove('is-drag'); resetDropHint(); });
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('is-drag');
    resetDropHint();
    importFiles(e.dataTransfer?.files);
  });
  view.appendChild(drop);

  // 加密音频支持面板：后端能解哪些格式、解密缓存了多少，一眼能看清
  // 非 Electron 环境没有后端解密能力，不展示，避免误导
  if (persistNote) view.appendChild(buildDecryptPanel());

  const lib = library.all();
  lib.filter((t) => !t.duration).slice(0, 30).forEach(readMeta); // 补齐缺失时长并回写清单
  if (!lib.length) {
    const empty = emptyState({
      iconName: 'local', title: '还没有本地音乐',
      desc: '把 mp3 / flac 等文件拖进上方区域，或通过按钮导入。导入后即可用均衡器与频谱播放。',
      actions: [
        el('button', { class: 'btn', onclick: () => pickLocalFiles() }, [icon('plus'), '选择文件']),
        el('button', { class: 'btn', onclick: () => pickLocalDir() }, [icon('folder-plus'), '选择文件夹']),
      ],
    });
    empty.classList.add('local-empty', 'reveal');
    view.appendChild(empty);
  } else {
    const bar = el('div', { class: 'lib-toolbar reveal' }, [
      (() => {
        const n = el('div', { class: 'lib-toolbar__info' });
        tpl(n, persistNote ? '本地曲库 <b>{n}</b> 首 · 已存入本机' : '本地曲库 <b>{n}</b> 首 · 仅本次会话有效', { n: lib.length });
        return n;
      })(),
      el('div', { class: 'lib-toolbar__actions' }, [
        el('button', { class: 'btn btn--small', onclick: () => playCollection(lib, 0) }, [icon('play'), '播放全部']),
        el('button', { class: 'btn btn--small', onclick: () => addAllToQueue(lib) }, [icon('plus'), '加入队列']),
      ]),
    ]);
    view.appendChild(bar);
    const { list, pager: pg } = paginatedTrackList(lib, localPage, {
      onPlay: (all, i) => playCollection(all, i),
      onAddQueue: addQueueWithToast,
      onRemove: (all, i) => removeLocalTrack(all[i]),
      removeTitle: '移除',
      onMenu: (t, i, pos) => openTrackMenu(t, i, pos, { scope: lib, onReRender: () => renderLocal(++routeToken) }),
      onPage: (p) => { localPage = p; renderLocal(++routeToken); $('view').scrollTop = 0; },
    });
    view.appendChild(list);
    if (pg.pageCount > 1) view.appendChild(pg);
  }
  revealIn();
}

async function removeLocalTrack(t) {
  await library.remove(t);
  toast('已从本地曲库移除');
  renderLocal(++routeToken);
}

async function pickLocalFiles() {
  if (!library.isServer()) { $('fileInput')?.click(); return; }
  try {
    const paths = await window.gm.openMusicFiles();
    if (paths && paths.length) await importPaths(paths);
  } catch (e) {
    toast('打开文件对话框失败：' + (e.message || ''), 4000, 'error');
  }
}

async function pickLocalDir() {
  if (!library.isServer()) { $('dirInput')?.click(); return; }
  let dir = null;
  try {
    dir = await window.gm.openMusicDir();
  } catch (e) {
    return toast('打开目录对话框失败：' + (e.message || ''), 4000, 'error');
  }
  if (!dir) return;
  toast('正在扫描目录，请稍候…');
  try {
    const r = await library.scan(dir);
    finishImport(r);
  } catch (e) {
    toast('扫描失败：' + (e.message || '目录不可读'), 5000, 'error');
  }
}

async function importFiles(fileList) {
  try {
    const r = await library.addFiles(fileList);
    finishImport(r);
  } catch (e) {
    toast('导入失败：' + (e.message || '无法读取所选文件'), 5000, 'error');
  }
}

async function importPaths(paths) {
  try {
    const r = await library.addPaths(paths);
    finishImport(r);
  } catch (e) {
    toast('导入失败：' + (e.message || ''), 5000, 'error');
  }
}

function finishImport({ added = [], skipped = 0, failed = [] } = {}) {
  renderLocal(++routeToken);
  // 解密失败比「格式不支持」更需要解释清楚：用户以为文件坏了，其实是版本没覆盖
  const failedNote = failed.length ? `，${failed.length} 个加密文件解密失败` : '';
  if (!added?.length) {
    if (failed.length) {
      const first = failed[0];
      toast(`加密音频解密失败：${first.name}（${decryptFailText(first.reason)}）`, 5000, 'error');
      return;
    }
    toast(skipped ? '没有可导入的音频文件' : '这些曲目已经在曲库里了');
    return;
  }
  // 只播刚导入的这批：曲库里已有旧曲时 index 0 未必是新导入的那首
  playCollection(added, 0); // 导入即出声，验证链路可用
  const decrypted = added.filter((t) => t.decrypted).length;
  if (decrypted) {
    const fmts = [...new Set(added.filter((t) => t.decrypted).map((t) => (t.format || '').toUpperCase()))].filter(Boolean);
    toast(`已解密并导入 ${added.length} 首本地音乐` + (fmts.length ? `（${fmts.join(' / ')}）` : '') + failedNote,
      failed.length ? 5000 : 2600, failed.length ? 'error' : 'ok');
    return;
  }
  toast(`已导入 ${added.length} 首本地音乐` + (skipped ? `，跳过 ${skipped} 个不支持的文件` : '') + failedNote);
}

/** 解密失败原因 → 用户能看懂的一句话（后端只回枚举，不拼文案） */
function decryptFailText(reason) {
  const r = String(reason || '');
  if (r === 'missing-key') return '缺少解密密钥，文件可能被修改过';
  if (r === 'too-large') return '文件超过 256 MB';
  if (r === 'truncated') return '文件不完整';
  if (r.startsWith('unsupported-')) return '暂不支持该加密版本';
  if (r === 'not-encrypted') return '不是可识别的加密音频';
  return '解密失败';
}

// 本地文件缺少时长：读一次 metadata 回写清单，避免每次进入页面重复探测
function readMeta(track) {
  if (!track || track.duration > 0) return;
  const a = new Audio();
  a.preload = 'metadata';
  a.src = track.url;
  a.addEventListener('loadedmetadata', () => {
    const ms = (a.duration || 0) * 1000;
    if (!ms) return;
    library.reportDuration(track, ms);
    document.querySelectorAll('.track').forEach((row) => {
      if (row.dataset.trackId === track.id) {
        const d = row.querySelector('.track__dur');
        if (d) d.textContent = fmtMs(ms);
      }
    });
  });
  a.addEventListener('error', () => { a.src = ''; }, { once: true });
}

/* ---------------- 视图：我的 ---------------- */
const MINE_TABS = [
  { key: 'fav', label: '收藏' },
  { key: 'his', label: '历史' },
  { key: 'queue', label: '队列' },
  { key: 'down', label: '下载' },
  { key: 'sheet', label: '我的歌单' },
  { key: 'cloud', label: '云歌单' },
  { key: 'pin', label: '订阅歌单' },
];
let mineTab = 'fav';
let minePage = 1; // 收藏/历史/队列客户端分页页码
let dlCount = 0;  // 下载分区 tab 徽标数量，清单拉回后回填
let dlPage = 1;   // 下载分区客户端分页页码
// renderMine() 会重建 tabs，键盘切换后必须重新查一次当前 DOM，旧节点已经脱离文档
function focusMineTab() {
  requestAnimationFrame(() => view.querySelector('.tabs .tab.is-active')?.focus());
}
function renderMine() {
  view.innerHTML = '';
  view.appendChild(heading('LIBRARY', '我的', '收藏、播放历史、当前队列、本地歌单与网易云账号歌单。'));
  const favs = playableList(store.get('favorites') || []);
  const history = playableList(store.get('history') || []);
  const tabsData = MINE_TABS.map((t) => ({
    ...t,
    count: t.key === 'fav' ? favs.length
      : t.key === 'his' ? history.length
      : t.key === 'queue' ? player.queue.length
      : t.key === 'down' ? dlCount
      : t.key === 'sheet' ? store.getSheets().length
      : t.key === 'cloud' ? (cloudCache.list.length || 0)
      : store.getPins().length,
  }));
  const tabs = el('div', { class: 'tabs reveal', role: 'tablist', 'aria-label': '我的分区' });
  tabsData.forEach((t) => {
    tabs.appendChild(el('div', {
      class: 'tab' + (mineTab === t.key ? ' is-active' : ''),
      role: 'tab', tabindex: '0',
      'aria-selected': mineTab === t.key ? 'true' : 'false',
      dataset: { tab: t.key },
      onclick: () => { mineTab = t.key; minePage = 1; renderMine(); },
      onkeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (mineTab !== t.key) minePage = 1;
          mineTab = t.key;
          renderMine();
          focusMineTab();
          return;
        }
        // 左右方向键在分区之间移动：这是 tablist 的常规键盘行为
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const idx = MINE_TABS.findIndex((x) => x.key === mineTab);
        const next = MINE_TABS[(idx + step + MINE_TABS.length) % MINE_TABS.length];
        mineTab = next.key;
        minePage = 1;
        renderMine();
        focusMineTab();
      },
    }, [t.label, el('span', { class: 'tab__count' + (t.count ? '' : ' is-zero'), text: String(t.count) })]));
  });
  view.appendChild(tabs);
  const out = el('div', { class: 'reveal' });
  view.appendChild(out);

  if (mineTab === 'sheet') { renderMineSheets(out); revealIn(); applyLang(currentLang(), view); return; }
  if (mineTab === 'cloud') { renderMineCloud(out); revealIn(); applyLang(currentLang(), view); return; }
  if (mineTab === 'pin') { renderMinePins(out); revealIn(); applyLang(currentLang(), view); return; }
  if (mineTab === 'down') {
    renderMineDownloads(out, tabs.querySelector('[data-tab="down"] .tab__count'));
    revealIn();
    applyLang(currentLang(), view);
    return;
  }

  if (mineTab === 'queue') {
    if (!player.queue.length) {
      out.appendChild(emptyState({
        iconName: 'queue', title: '播放队列是空的', desc: '在曲目行悬停点击＋，或播放任意歌单来填充队列。',
        actions: [
          el('button', { class: 'btn', onclick: () => navigate('discover') }, [icon('discover'), '去发现']),
          el('button', { class: 'btn', onclick: () => navigate('search') }, [icon('search'), '去搜索']),
        ],
      }));
    } else {
      out.appendChild(el('div', { class: 'lib-toolbar' }, [
        (() => { const n = el('div', { class: 'lib-toolbar__info' }); tpl(n, '队列共 <b>{n}</b> 首', { n: player.queue.length }); return n; })(),
        el('div', { class: 'lib-toolbar__actions' }, [
          el('button', { class: 'btn btn--small', onclick: () => playCollection(player.queue, 0) }, [icon('play'), '从头播放']),
          el('button', { class: 'btn btn--small btn--danger', onclick: () => { player.clearQueue(); toast('队列已清空'); renderMine(); } }, [icon('trash'), '清空队列']),
        ]),
      ]));
      // 客户端分页：队列可能很长
      const { list: qList, pager: pg } = paginatedTrackList(player.queue, minePage, {
        onPlay: (all, i) => player.playAt(i),
        onAddQueue: false,
        onFav: false,
        onMenu: (t, i, pos) => openTrackMenu(t, i, pos, {
          scope: player.queue,
          removeTitle: '移出队列',
          onRemove: (tt, ii) => { player.removeFromQueue(ii); toast('已从队列移除'); renderMine(); },
        }),
        onRemove: (all, i) => {
          player.removeFromQueue(i);
          toast('已从队列移除');
          renderMine();
        },
        removeTitle: '移出队列',
        onPage: (p) => { minePage = p; renderMine(); $('view').scrollTop = 0; },
      });
      out.appendChild(qList);
      if (pg.pageCount > 1) out.appendChild(pg);
    }
  } else {
    const arr = mineTab === 'fav' ? favs : history;
    if (!arr.length) {
      out.appendChild(emptyState({
        iconName: mineTab === 'fav' ? 'heart' : 'clock',
        title: mineTab === 'fav' ? '还没有收藏' : '还没有播放历史',
        desc: mineTab === 'fav' ? '在播放条或任意曲目行点击 ♥，喜欢的歌会出现在这里。' : '播放过的歌曲会自动记录在这里。',
        actions: [el('button', { class: 'btn btn--primary', onclick: () => navigate('discover') }, [icon('discover'), '去发现音乐'])],
      }));
    } else {
      const tracks = arr.map((t) => ({ ...t, id: String(t.id) }));
      out.appendChild(el('div', { class: 'lib-toolbar' }, [
        (() => { const n = el('div', { class: 'lib-toolbar__info' }); tpl(n, mineTab === 'fav' ? '收藏共 <b>{n}</b> 首' : '历史共 <b>{n}</b> 首', { n: tracks.length }); return n; })(),
        el('div', { class: 'lib-toolbar__actions' }, [
          el('button', { class: 'btn btn--small', onclick: () => playCollection(tracks, 0) }, [icon('play'), '播放全部']),
          el('button', {
            class: 'btn btn--small btn--danger',
            onclick: async () => {
              const label = mineTab === 'fav' ? '收藏' : '播放历史';
              if (!await confirmModal({ title: `清空${label}`, desc: `确定清空全部 ${tracks.length} 条${label}？此操作不可撤销。`, okText: '清空', danger: true })) return;
              if (mineTab === 'fav') store.set({ favorites: [] });
              else store.clearHistory();
              toast('已清空');
              updateFavButtons();
              syncFavRows();
              renderMine();
            },
          }, [icon('trash'), '清空']),
        ]),
      ]));
      // 客户端分页：收藏/历史可能上百条
      const { list, pager: pg } = paginatedTrackList(tracks, minePage, {
        onPlay: (all, i) => playCollection(all, i),
        onAddQueue: addQueueWithToast,
        onMenu: (t, i, pos) => openTrackMenu(t, i, pos, {
          scope: tracks,
          removeTitle: '移除',
          onRemove: (tt) => removeMineTrack(tt),
        }),
        onRemove: (all, i) => removeMineTrack(all[i]),
        removeTitle: '移除',
        onPage: (p) => { minePage = p; renderMine(); $('view').scrollTop = 0; },
      });
      out.appendChild(list);
      if (pg.pageCount > 1) out.appendChild(pg);
    }
  }
  revealIn();
}

/* ---------------- 本地命名歌单（落盘） ---------------- */
function removeMineTrack(t) {
  if (mineTab === 'fav') store.removeFav(t);
  else store.removeHistory(t);
  updateFavButtons();
  toast('已移除');
  renderMine();
}

function sheetCard(s) {
  const card = el('div', {
    class: 'pl-card reveal', role: 'button', tabindex: '0',
    'aria-label': `打开歌单 ${s.name}`,
    onclick: () => navigate('sheet', s.id),
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate('sheet', s.id); } },
    oncontextmenu: (e) => { e.preventDefault(); openSheetMenu(s, e.clientX, e.clientY); },
  });
  card.appendChild(cover(s.id, ''));
  card.querySelector('.pl-card__cover').appendChild(
    el('button', { class: 'pl-card__play', title: '打开歌单', 'aria-label': '打开歌单', onclick: (e) => { e.stopPropagation(); navigate('sheet', s.id); } }, [icon('play')]),
  );
  card.appendChild(el('div', { class: 'pl-card__name', text: s.name }));
  card.appendChild(el('div', { class: 'pl-card__meta', text: `${s.tracks.length} 首 · 本地歌单` }));
  return card;
}

function openSheetMenu(s, x, y) {
  openMenu(x, y, [
    { text: '打开', iconName: 'play', run: () => navigate('sheet', s.id) },
    { text: '播放全部', iconName: 'stage', run: () => playCollection(playableList(s.tracks), 0) },
    { text: '加入队列', iconName: 'plus', run: () => addAllToQueue(playableList(s.tracks)) },
    { sep: true },
    { text: '重命名', iconName: 'sheet', run: () => renameSheet(s) },
    { text: '删除歌单', iconName: 'trash', danger: true, run: () => deleteSheet(s) },
  ]);
}

async function createSheetInteractive() {
  const name = await promptText({ title: '新建歌单', label: '歌单名称', placeholder: '例如：深夜写代码', okText: '创建' });
  if (name === null) return null;
  if (!name.trim()) return toast('歌单名称不能为空');
  const sheet = store.createSheet(name);
  toast(`已创建歌单「${sheet.name}」`);
  if (currentRoute === 'mine') renderMine();
  return sheet;
}

async function renameSheet(s) {
  const name = await promptText({ title: '重命名歌单', label: '歌单名称', value: s.name, okText: '保存' });
  if (name === null || !name.trim()) return;
  store.updateSheet(s.id, { name });
  toast('已重命名');
  if (currentRoute === 'sheet' && location.hash.includes(s.id)) renderSheet(s.id, ++routeToken);
  else if (currentRoute === 'mine') renderMine();
}

async function deleteSheet(s) {
  const ok = await confirmModal({ title: '删除歌单', desc: `确定删除「${s.name}」？歌单里的 ${s.tracks.length} 首曲目记录会一起删除，收藏与本地曲库不受影响。`, okText: '删除', danger: true });
  if (!ok) return;
  store.removeSheet(s.id);
  toast('已删除歌单');
  if (currentRoute === 'sheet') navigate('mine');
  else renderMine();
}

// 「加入歌单」：右键菜单入口。没有歌单时先建一个，避免用户点了没反应
async function openAddToSheetDialog(track, pos = null) {
  const sheets = store.getSheets();
  const st = accountState();
  // 云端目标只对已登录、且是网易云曲目开放（QQ/酷狗的 id 写不进网易云歌单）
  const cloudEnabled = track.source !== 'local' && st.loggedIn && st.online;
  const cloudTargets = cloudEnabled ? await getOwnCloudPlaylists().catch(() => []) : [];
  if (!sheets.length && !cloudEnabled) {
    const sheet = await createSheetInteractive();
    if (sheet) addTrackToSheet(sheet.id, track, sheet.name);
    return;
  }
  const inSheets = new Set(store.sheetsOfTrack(track));
  const items = sheets.slice(0, 10).map((s) => ({
    text: s.name,
    iconName: 'sheet',
    on: inSheets.has(s.id),
    run: () => toggleSheetTrack(s.id, track, s.name),
  }));
  items.push({ sep: true });
  items.push({ text: '新建本地歌单…', iconName: 'plus', run: () => createAndAdd(track) });
  if (cloudEnabled) {
    items.push({ sep: true });
    items.push({ label: '云端歌单 · 写入网易云账号' });
    cloudTargets.slice(0, 8).forEach((p) => items.push({
      text: p.name, iconName: 'cloud', run: () => addTrackToCloudPlaylist(p, track),
    }));
    items.push({ text: '新建云端歌单…', iconName: 'plus', run: () => createCloudAndAdd(track) });
  }
  openMenu(pos?.x ?? Math.round(window.innerWidth / 2), pos?.y ?? 140, items);
}

async function createAndAdd(track) {
  const sheet = await createSheetInteractive();
  if (sheet) addTrackToSheet(sheet.id, track, sheet.name);
}

function addTrackToSheet(sheetId, track, sheetName) {
  if (!store.addSheetTrack(sheetId, track)) return toast('这首歌已经在歌单里了');
  toast(`已加入「${sheetName}」`);
  refreshSheetViews(sheetId);
}

function toggleSheetTrack(sheetId, track, sheetName) {
  if (store.sheetsOfTrack(track).includes(sheetId)) {
    store.removeSheetTrack(sheetId, trackKey(track));
    toast(`已从「${sheetName}」移除`);
  } else {
    return addTrackToSheet(sheetId, track, sheetName);
  }
  refreshSheetViews(sheetId);
}

// 歌单内容变了，只重绘正在显示的相关视图（侧栏计数 + 歌单页 / 我的页）
function refreshSheetViews(sheetId) {
  if (currentRoute === 'sheet' && location.hash.includes(sheetId)) renderSheet(location.hash.split('/')[2], ++routeToken);
  else if (currentRoute === 'mine' && mineTab === 'sheet') renderMine();
}

function renderMineSheets(out) {
  const sheets = store.getSheets();
  out.appendChild(el('div', { class: 'lib-toolbar' }, [
    (() => { const n = el('div', { class: 'lib-toolbar__info' }); tpl(n, '本机歌单 <b>{n}</b> 个 · 只存在这台设备上', { n: sheets.length }); return n; })(),
    el('div', { class: 'lib-toolbar__actions' }, [
      el('button', { class: 'btn btn--small', onclick: () => createSheetInteractive() }, [icon('plus'), '新建歌单']),
    ]),
  ]));
  if (!sheets.length) {
    out.appendChild(emptyState({
      iconName: 'sheet', title: '还没有本地歌单',
      desc: '在任何曲目上右键 → 加入歌单，就能把散落的歌收进一个袋子里；歌单只保存在本机，重启也在。',
      actions: [
        el('button', { class: 'btn btn--primary', onclick: () => createSheetInteractive() }, [icon('plus'), '新建第一个歌单']),
        el('button', { class: 'btn', onclick: () => navigate('discover') }, [icon('discover'), '去发现音乐']),
      ],
    }));
    return;
  }
  const grid = el('div', { class: 'grid' });
  sheets.forEach((s) => grid.appendChild(sheetCard(s)));
  grid.appendChild(el('div', {
    class: 'pl-card--new', role: 'button', tabindex: '0',
    'aria-label': '新建歌单', text: '',
    onclick: () => createSheetInteractive(),
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); createSheetInteractive(); } },
  }, [icon('plus'), el('span', { text: '新建歌单' })]));
  out.appendChild(grid);
}

/* ---------------- 视图：单个本地歌单 ---------------- */
let sheetPage = 1; // 本地歌单客户端分页页码
async function renderSheet(id, token) {
  view.innerHTML = '';
  view.appendChild(el('button', { class: 'backbtn', onclick: goBack }, [icon('chevron-left'), '返回']));
  const s = store.findSheet(id);
  if (!s) {
    view.appendChild(emptyState({
      iconName: 'sheet', title: '歌单不存在或已删除',
      actions: [el('button', { class: 'btn', onclick: () => navigate('mine') }, [icon('heart'), '回到我的'])],
    }));
    return;
  }
  if (token == null) token = routeToken;
  const tracks = playableList(s.tracks);
  const coverEl = el('div', { class: 'pl-hero__cover' });
  setCover(coverEl, s.id, '');
  // 本地歌单没有云端封面可取色，仍沿用同一套沉浸式结构：
  // 主色氛围光 + 底部暗渐变，保证本地/云端详情页的 hero 语汇一致。
  const backdrop = el('div', { class: 'pl-hero__backdrop' }, [
    el('div', { class: 'pl-hero__backdrop-tint pl-hero__backdrop-tint--local' }),
    el('div', { class: 'pl-hero__backdrop-fade' }),
  ]);
  const body = el('div', { class: 'pl-hero__body' }, [
    el('div', { class: 'kicker', text: 'LOCAL PLAYLIST' }),
    el('h1', { class: 'pl-hero__name', text: s.name }),
    el('div', { class: 'pl-hero__meta' }, [
      el('span', { class: 'meta-chip meta-chip--accent' }, [icon('music'), `${s.tracks.length} 首`]),
      s.desc ? el('span', { class: 'meta-chip' }, [icon('spark'), s.desc]) : null,
      el('span', { class: 'meta-chip' }, [icon('clock'), `更新于 ${new Date(s.updatedAt || s.createdAt).toLocaleDateString()}`]),
    ]),
    el('div', { class: 'pl-hero__cta' }, [
      el('button', { class: 'btn-primary', onclick: () => playCollection(tracks, 0) }, [icon('play'), '播放全部']),
      el('button', { class: 'btn-ghost', onclick: () => shuffleCollection(tracks) }, [icon('shuffle'), '随机播放']),
      el('button', { class: 'btn-ghost', onclick: () => addAllToQueue(tracks) }, [icon('plus'), '加入队列']),
      el('button', { class: 'btn-ghost', onclick: () => renameSheet(s) }, [icon('sheet'), '重命名']),
      el('button', { class: 'btn-ghost', onclick: () => deleteSheet(s) }, [icon('trash'), '删除']),
    ]),
  ]);
  view.appendChild(el('div', { class: 'pl-hero pl-hero--local reveal' }, [backdrop, coverEl, body]));

  if (!tracks.length) {
    view.appendChild(emptyState({
      iconName: s.tracks.length ? 'alert' : 'music',
      title: s.tracks.length ? '这些本地曲目已不在曲库' : '这个歌单还是空的',
      desc: s.tracks.length ? '本地文件被移动或删除后无法播放，可在「本地音乐」重新导入。' : '在任意曲目行右键 → 加入歌单，把歌收进来。',
      actions: [el('button', { class: 'btn', onclick: () => navigate('local') }, [icon('local'), '去本地音乐'])],
    }));
  } else {
    const { list, pager: pg } = paginatedTrackList(tracks, sheetPage, {
      onPlay: (all, i) => playCollection(all, i),
      onAddQueue: addQueueWithToast,
      onRemove: (all, i) => {
        store.removeSheetTrack(s.id, trackKey(all[i]));
        toast('已从歌单移除');
        renderSheet(s.id, ++routeToken);
      },
      removeTitle: '移出歌单',
      onMenu: (t, i, pos) => openTrackMenu(t, i, pos, { scope: tracks }),
      onPage: (p) => { sheetPage = p; renderSheet(s.id, ++routeToken); $('view').scrollTop = 0; },
    });
    view.appendChild(list);
    if (pg.pageCount > 1) view.appendChild(pg);
  }
  revealIn();
  applyLang(currentLang(), view);
}

/* ---------------- 曲目右键菜单 ---------------- */
function openTrackMenu(track, index, pos, { scope = null, onRemove = null, removeTitle = '移除', onReRender = null } = {}) {
  const faved = store.isFav(trackKey(track));
  const inSheets = new Set(store.sheetsOfTrack(track));
  const items = [
    { label: track.name },
    { text: '播放', iconName: 'play', run: () => (scope ? playCollection(scope, index) : player.playTrack(track, [track], 0)) },
    { text: '下一首播放', iconName: 'plus', run: () => addQueueWithToast(track) },
    { text: faved ? '取消收藏' : '收藏', iconName: faved ? 'heart-fill' : 'heart', on: faved, run: () => { store.toggleFav(track); window.dispatchEvent(new CustomEvent('guman:favchange')); if (onReRender) onReRender(); } },
    { sep: true },
    ...(track.source === 'local' ? [] : [{
      text: '换源播放 / 其他版本', iconName: 'refresh', run: () => openAlternativeMenu(track, index, pos, scope),
    }]),
    { text: '加入歌单…', iconName: 'sheet', run: () => openAddToSheetDialog(track, pos) },
  ];
  store.getSheets().slice(0, 6).forEach((s) => items.push({
    text: s.name, iconName: 'sheet', on: inSheets.has(s.id), run: () => toggleSheetTrack(s.id, track, s.name),
  }));
  if (track.source !== 'local' && store.get('downloadEnabled')) {
    const got = downloadedSet.has(dlKey(track));
    items.push({ sep: true }, got
      ? { text: '已下载，重新下载', iconName: 'refresh', run: () => downloadTrack(track, { overwrite: true }) }
      : { text: '下载这首歌', iconName: 'download', run: () => downloadTrack(track) });
  }
  if (onRemove) items.push({ sep: true }, { text: removeTitle, iconName: 'trash', danger: true, run: () => onRemove(track, index) });
  openMenu(pos.x, pos.y, items);
}

/** 换源菜单：先用行内 sources[]，没有再跨平台召回 */
async function openAlternativeMenu(track, index, pos, scope) {
  const selfKey = `${track.platform || ''}:${track.platformId || track.id || ''}`;
  let candidates = (Array.isArray(track.sources) ? track.sources : [])
    .filter((s) => s && `${s.platform || ''}:${s.platformId || s.id || ''}` !== selfKey);

  if (!candidates.length) {
    toast('正在查找其他平台的同一首歌…', 1800);
    try {
      const r = await api.platformAlternatives({
        platform: track.platform || 'wy',
        name: track.name,
        artist: track.artist,
        duration: track.duration,
      });
      candidates = r.list || [];
    } catch (e) {
      toast('查找失败：' + (e.message || '接口不可用'), 4000, 'error');
      return;
    }
  }
  if (!candidates.length) {
    toast('没有找到其他平台的同一首歌', 3000);
    return;
  }

  const items = [{ label: `${track.name} · 其他来源` }];
  candidates.slice(0, 12).forEach((c) => {
    const plat = PLATFORM_LABELS[c.platform] || c.platform || '未知平台';
    const ver = c.variant ? ` [${c.variant}]` : '';
    items.push({
      text: `${plat} · ${c.name}${ver} · ${fmtMs(c.duration || 0)}`,
      run: () => switchToSource(track, c),
    });
  });
  openMenu(pos.x, pos.y, items);
}

/** 切换到指定来源并立即播放；原曲与其他来源保留为兜底链 */
function switchToSource(track, cand) {
  const next = normalizePlatformTrack(cand);
  const seen = new Set();
  next.sources = [cand, ...(Array.isArray(track.sources) ? track.sources : []), track]
    .filter((s) => s && s.name)
    .filter((s) => {
      const k = `${s.platform || ''}:${s.platformId || s.id || ''}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((s) => (s === cand ? next : normalizePlatformTrack(s)));
  next.merged = next.sources.length > 1;
  next.sourceCount = next.sources.length;

  const queue = Array.isArray(player.queue) ? player.queue.slice() : [];
  const qi = queue.findIndex((q) => trackKey(q) === trackKey(track));
  if (qi >= 0) {
    queue[qi] = next;
    player.playTrack(next, queue, qi);
  } else {
    player.playTrack(next, [next], 0);
  }
  toast(`已切换到 ${PLATFORM_LABELS[next.platform] || next.platform} 音源`);
}

/* ---------------- 收藏的在线歌单 ---------------- */
// 来源标记：本机=只存在这台设备，云端=已在网易云收藏（换设备不丢），自建=云端里我自己创建的歌单
function pinBadge(p) {
  if (!p.cloud) return { text: '本机', cls: 'is-local' };
  return p.own ? { text: '自建', cls: 'is-own' } : { text: '云端', cls: 'is-cloud' };
}

function pinCard(p) {
  const badge = pinBadge(p);
  const card = el('div', {
    class: 'pl-card reveal', role: 'button', tabindex: '0',
    'aria-label': `打开歌单 ${p.name}`,
    onclick: () => openPlaylist(p),
    oncontextmenu: (e) => {
      e.preventDefault();
      const items = [
        { text: '打开', iconName: 'play', run: () => openPlaylist(p) },
      ];
      if (!p.cloud && accountState().loggedIn) {
        items.push({ text: '同步到网易云', iconName: 'upload', run: () => pushPinToCloud(p) });
      }
      items.push({ sep: true }, { text: '取消收藏', iconName: 'trash', danger: true, run: () => unpin(p) });
      openMenu(e.clientX, e.clientY, items);
    },
  });
  card.appendChild(cover(p.id, p.picUrl));
  card.querySelector('.pl-card__cover').appendChild(
    el('button', { class: 'pl-card__play', title: '打开歌单', 'aria-label': '打开歌单', onclick: (e) => { e.stopPropagation(); openPlaylist(p); } }, [icon('play')]),
  );
  card.querySelector('.pl-card__cover').appendChild(el('span', { class: 'pl-badge ' + badge.cls, text: badge.text }));
  card.appendChild(el('div', { class: 'pl-card__name', text: p.name }));
  card.appendChild(el('div', { class: 'pl-card__meta', text: [p.trackCount ? `${p.trackCount} 首` : '', p.creator || ''].filter(Boolean).join(' · ') }));
  return card;
}

// 收藏在线歌单：本机清单先落盘（保证离线也能看到），登录状态下再尽力同步到网易云
async function toggleSubscribe(pl) {
  const obj = { ...normalizePlaylist(pl), trackCount: pl.trackCount };
  const on = store.togglePin(obj);
  toast(on ? '已收藏歌单' : '已取消收藏歌单');
  if (accountState().loggedIn) {
    try {
      await api.subscribePlaylist(pl.id, on ? 1 : 0);
      store.markPin(pl.id, { cloud: on, own: false }); // 云端确认成功才改来源标记
    } catch (e) {
      toast('网易云端同步失败：' + (e.message || '接口不可用'), 4500, 'error');
    }
  }
  if (currentRoute === 'playlist') renderPlaylist(String(pl.id), routeToken);
  if (currentRoute === 'mine') renderMine();
}

async function pushPinToCloud(p) {
  try {
    await api.subscribePlaylist(p.id, 1);
    store.markPin(p.id, { cloud: true, own: false });
    toast(`已同步「${p.name}」到网易云收藏`);
    if (currentRoute === 'mine') renderMine();
  } catch (e) {
    toast('同步失败：' + (e.message || '接口不可用'), 5000, 'error');
  }
}

async function pullCloudPlaylists() {
  const st = accountState();
  if (!st.loggedIn) return toast('请先登录网易云账号');
  const uid = st.user?.userId;
  if (!uid) return toast('账号信息缺少 UID，请在账号菜单里退出后重新扫码');
  toast('正在拉取云端歌单…');
  try {
    const r = await api.userPlaylists(uid);
    const list = r?.playlist || [];
    if (!list.length) return toast('云端还没有歌单');
    let added = 0;
    list.forEach((p) => {
      // subscribed=true 是收藏的别人的歌单，false 是自己创建的
      if (store.upsertPin(normalizePlaylist(p), {
        trackCount: p.trackCount, playCount: p.playCount, cloud: true, own: !p.subscribed,
      })) added++;
    });
    toast(`云端 ${list.length} 个歌单已同步，新增 ${added} 个`);
    if (currentRoute === 'mine') renderMine();
  } catch (e) {
    toast('拉取失败：' + (e.message || '接口不可用'), 5000, 'error');
  }
}

async function unpin(p) {
  // 云端也有的条目要问一句，避免"以为取消了收藏，手机上网易云还在"
  let unlink = false;
  if (p.cloud && accountState().loggedIn) {
    unlink = await confirmModal({
      title: '取消收藏', okText: '同时取消云端', cancelText: '只删本机',
      desc: `「${p.name}」已同步在网易云端。要同时在网易云取消订阅吗？只删本机的话，下次拉取云端还会回来。`,
    });
  } else {
    unlink = false;
  }
  if (unlink) {
    try { await api.subscribePlaylist(p.id, 0); }
    catch (e) { toast('云端取消失败：' + (e.message || '接口不可用'), 5000, 'error'); return; }
  }
  if (store.isPinned(p.id)) store.togglePin(p);
  toast(unlink ? '已从本机与网易云取消收藏' : '已从本机取消收藏');
  renderMine();
}

async function importPlaylistByLink() {
  const raw = await promptText({
    title: '导入歌单', label: '网易云歌单链接或 ID',
    placeholder: 'https://music.163.com/#/playlist?id=xxxxxxx', okText: '收藏',
  });
  if (raw === null) return;
  const id = String(raw).match(/\d{5,}/)?.[0];
  if (!id) return toast('没有识别到歌单 ID');
  toast('正在读取歌单…');
  try {
    const r = await api.playlistDetail(id);
    const pl = r.playlist;
    if (!pl?.id) throw new Error('歌单不存在或无权访问');
    if (store.isPinned(pl.id)) { openPlaylist(pl); return; }
    store.togglePin(normalizePlaylist(pl));
    toast(`已收藏「${pl.name}」`);
    if (currentRoute === 'mine') renderMine();
  } catch (e) {
    toast('导入失败：' + (e.message || '歌单不存在'), 5000, 'error');
  }
}

/* ---------------- 我的：云歌单（直接读写网易云账号，不落本机） ---------------- */
const cloudCache = { uid: '', list: [], at: 0 };
const LIKED_ID = '__liked__';
// 右键「加入歌单」也要能写云端：单独缓存自建歌单，避免每次开菜单都拉一次 /user/playlist
const cloudOwnCache = { uid: '', list: [], at: 0 };

function invalidateCloud() {
  cloudCache.uid = '';
  cloudCache.list = [];
  cloudOwnCache.at = 0;
}

function cloudWritable() {
  const st = accountState();
  if (!st.loggedIn) { toast('请先登录网易云账号', 3500, 'error'); return false; }
  if (!st.online) { toast('网易云接口不可达，云端歌单暂时只能浏览', 4000, 'error'); return false; }
  return true;
}

async function getOwnCloudPlaylists() {
  const st = accountState();
  if (!st.loggedIn || !st.online) return [];
  const uid = String((st.user && st.user.userId) || '');
  if (!uid) return [];
  if (cloudOwnCache.uid === uid && cloudOwnCache.list.length && Date.now() - cloudOwnCache.at < 60000) {
    return cloudOwnCache.list;
  }
  const r = await api.userPlaylists(uid);
  const list = ((r && r.playlist) || [])
    .filter((p) => String((p.creator && p.creator.userId) || '') === uid)
    .map((p) => ({ id: String(p.id), name: p.name || '未命名歌单' }));
  cloudOwnCache.uid = uid;
  cloudOwnCache.list = list;
  cloudOwnCache.at = Date.now();
  return list;
}

/** 云歌单卡片「更多」：只对自建歌单开放写操作，「我喜欢的音乐」由网易云自身维护 */
function cloudCardMenu(pl) {
  if (!pl || !pl.own || pl.id === LIKED_ID) return [];
  return [
    { label: pl.name },
    { text: '打开', iconName: 'play', run: () => openPlaylist(pl) },
    { text: '重命名', iconName: 'sheet', run: () => renameCloudPlaylist(pl) },
    { sep: true },
    { text: '删除云端歌单', iconName: 'trash', danger: true, run: () => deleteCloudPlaylist(pl) },
  ];
}

async function createCloudPlaylist(after) {
  if (!cloudWritable()) return null;
  const name = await promptText({ title: '新建云端歌单', label: '歌单名称', placeholder: '例如：深夜写代码', okText: '创建', desc: '会直接创建到当前登录的网易云账号，手机端也能看到。' });
  if (name === null || !name.trim()) return null;
  try {
    const r = await api.cloudPlaylistCreate(name.trim());
    const id = String((r && (r.id || (r.playlist && r.playlist.id))) || '');
    invalidateCloud();
    toast(`已创建云端歌单「${name.trim()}」`);
    if (currentRoute === 'mine' && mineTab === 'cloud') renderMine();
    const created = { id, name: name.trim() };
    if (after) await after(created);
    return created;
  } catch (e) {
    toast('创建失败：' + (e.message || '接口不可用'), 5000, 'error');
    return null;
  }
}

async function renameCloudPlaylist(pl) {
  if (!cloudWritable()) return;
  const name = await promptText({ title: '重命名云端歌单', label: '歌单名称', value: pl.name, okText: '保存' });
  if (name === null || !name.trim() || name.trim() === pl.name) return;
  try {
    await api.cloudPlaylistUpdate(pl.id, name.trim());
    invalidateCloud();
    toast('已重命名云端歌单');
    if (currentRoute === 'mine') renderMine();
    else if (currentRoute === 'playlist') renderPlaylist(String(pl.id), ++routeToken);
  } catch (e) {
    toast('重命名失败：' + (e.message || '接口不可用'), 4500, 'error');
  }
}

async function deleteCloudPlaylist(pl) {
  if (!cloudWritable()) return;
  const ok = await confirmModal({
    title: '删除云端歌单', danger: true, okText: '删除',
    desc: `确定删除「${pl.name}」？这会同时从你的网易云账号里移除该歌单（含手机端），本机收藏与本地曲库不受影响。`,
  });
  if (!ok) return;
  try {
    await api.cloudPlaylistDelete(pl.id);
    invalidateCloud();
    toast('已删除云端歌单');
    if (currentRoute === 'playlist') navigate('mine', 'cloud');
    else renderMine();
  } catch (e) {
    toast('删除失败：' + (e.message || '接口不可用'), 5000, 'error');
  }
}

function isNeteaseTrackId(t) { return /^\d+$/.test(String((t && t.id) || '')); }

async function addTrackToCloudPlaylist(pl, track) {
  if (!cloudWritable()) return;
  if (!isNeteaseTrackId(track)) {
    toast('这首歌不是网易云曲目，无法写入云端歌单', 4000, 'error');
    return;
  }
  try {
    await api.cloudPlaylistTracks(pl.id, [track.id], 'add');
    invalidateCloud();
    toast(`已加入云端歌单「${pl.name}」`);
  } catch (e) {
    toast('加入云端歌单失败：' + (e.message || '接口不可用'), 4500, 'error');
  }
}

async function removeTrackFromCloudPlaylist(pid, track) {
  if (!cloudWritable()) return false;
  if (!isNeteaseTrackId(track)) {
    toast('这首歌不是网易云曲目，无法从云端歌单移除', 4000, 'error');
    return false;
  }
  try {
    await api.cloudPlaylistTracks(pid, [track.id], 'del');
    invalidateCloud();
    toast('已从云端歌单移除');
    return true;
  } catch (e) {
    toast('移除失败：' + (e.message || '接口不可用'), 4500, 'error');
    return false;
  }
}

async function createCloudAndAdd(track) {
  await createCloudPlaylist(async (created) => {
    if (created.id && isNeteaseTrackId(track)) {
      try {
        await api.cloudPlaylistTracks(created.id, [track.id], 'add');
        invalidateCloud();
      } catch (_) { /* 歌单已建好，加歌失败单独提示即可 */ }
    }
  });
}

function renderMineCloud(out) {
  const st = accountState();
  if (!st.loggedIn) {
    out.appendChild(emptyState({
      iconName: 'user', title: '登录后查看云端歌单',
      desc: '登录网易云账号后，这里会列出你在云端创建与收藏的全部歌单，还能直接播放「我喜欢的音乐」——换设备也不会丢。',
      actions: [
        el('button', { class: 'btn btn--primary', onclick: () => openLoginModal() }, [icon('user'), '登录网易云']),
        el('button', { class: 'btn', onclick: () => navigate('hall') }, [icon('hall'), '先去音乐馆']),
      ],
    }));
    return;
  }

  const uid = String((st.user && st.user.userId) || '');
  const info = el('div', { class: 'lib-toolbar__info' });
  const cnt = el('span', {});
  tpl(cnt, '云端歌单 <b>{n}</b> 个', { n: cloudCache.uid === uid ? cloudCache.list.length : 0 });
  info.appendChild(cnt);
  info.appendChild(el('span', {
    class: 'lib-toolbar__hint',
    text: '可新建、重命名、删除自建歌单，曲目增删直接写入网易云账号',
  }));
  out.appendChild(el('div', { class: 'lib-toolbar reveal' }, [
    info,
    el('div', { class: 'lib-toolbar__actions' }, [
      el('button', {
        class: 'btn btn--small btn--primary',
        onclick: () => createCloudPlaylist(),
      }, [icon('plus'), '新建云端歌单']),
      el('button', {
        class: 'btn btn--small',
        onclick: () => { invalidateCloud(); renderMine(); },
      }, [icon('refresh'), '刷新']),
    ]),
  ]));

  const grid = el('div', { class: 'grid' });
  out.appendChild(grid);

  if (!uid) {
    grid.appendChild(crossfadeIn(emptyState({
      iconName: 'alert', title: '未取到账号 UID',
      desc: '当前登录态缺少用户资料（多为游客态）。请在网易云 App 内登录主账号后重新扫码。',
    })));
    return;
  }

  if (cloudCache.uid === uid && cloudCache.list.length) {
    paintCloudLists(out, grid);
    return;
  }

  grid.appendChild(crossfadeIn(el('div', { class: 'search-loading' }, [el('span', { class: 'spinner' }), '正在同步云端歌单…'])));
  api.userPlaylists(uid).then((r) => {
    const raw = (r && r.playlist) || [];
    cloudCache.uid = uid;
    cloudCache.at = Date.now();
    cloudCache.list = raw.map((p) => ({
      id: p.id,
      name: p.name || '未命名歌单',
      picUrl: p.coverImgUrl || p.picUrl || '',
      playCount: p.playCount,
      creator: p.creator,
      trackCount: Number(p.trackCount || 0),
      own: String((p.creator && p.creator.userId) || '') === uid,
    }));
    // 顺手喂给「加入歌单」菜单，省掉右键时再拉一次 /user/playlist
    cloudOwnCache.uid = uid;
    cloudOwnCache.list = cloudCache.list.filter((p) => p.own)
      .map((p) => ({ id: String(p.id), name: p.name }));
    cloudOwnCache.at = Date.now();
    // 用户可能已经切走：只在仍停留在云歌单页时重绘
    if (currentRoute !== 'mine' || mineTab !== 'cloud') return;
    renderMine();
  }).catch((e) => {
    grid.innerHTML = '';
    grid.appendChild(crossfadeIn(emptyState({
      iconName: 'alert', title: '云端歌单加载失败',
      desc: e.message || '网络异常',
      actions: [el('button', { class: 'btn', onclick: () => renderMine() }, [icon('refresh'), '重试'])],
    })));
  });
}

function paintCloudLists(out, grid) {
  grid.remove();
  const own = cloudCache.list.filter((p) => p.own);
  const other = cloudCache.list.filter((p) => !p.own);

  const section = (title, hint, list, open, withMenu = false, index = 0) => {
    const sec = el('div', { class: 'cloud-section' });
    const head = el('div', { class: 'guide-head' }, [
      el('div', { class: 'guide-head__main' }, [icon('sheet'), el('span', { text: title })]),
      hint ? el('span', { class: 'guide-head__hint', text: hint }) : null,
    ]);
    sec.appendChild(head);
    const g = el('div', { class: 'grid' });
    renderPlaylistGrid(g, list, open, withMenu ? { menuFor: cloudCardMenu } : {});
    sec.appendChild(g);
    sec.style.setProperty('--xfade-delay', (index * 60) + 'ms');
    crossfadeIn(sec);
    return sec;
  };

  out.appendChild(section('我喜欢的音乐 / 我创建的歌单', `${own.length} 个 · 支持重命名与删除`, [
    { id: LIKED_ID, name: '我喜欢的音乐', picUrl: '', playCount: 0 },
    ...own.filter((p) => p.id !== LIKED_ID),
  ], (pl) => (pl.id === LIKED_ID ? playLikedSongs() : openPlaylist(pl)), true, 0));

  if (other.length) {
    out.appendChild(section('我收藏的歌单', `${other.length} 个`, other, openPlaylist, false, 1));
  }
}

// 「我喜欢的音乐」：likelist 只给 id，再批量取详情
let likedLoading = false;
async function playLikedSongs() {
  if (likedLoading) return;
  const st = accountState();
  const uid = String((st.user && st.user.userId) || '');
  if (!uid) return toast('未取到账号 UID，请重新登录');
  likedLoading = true;
  toast('正在读取「我喜欢的音乐」…');
  try {
    const r = await api.likeList(uid);
    const ids = (r && r.ids) || [];
    if (!ids.length) throw new Error('「我喜欢的音乐」还是空的');
    const tracks = [];
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const d = await api.songDetail(chunk.join(','));
      (d.songs || []).forEach((s) => tracks.push(normalizeTrack(s)));
    }
    if (!tracks.length) throw new Error('歌曲详情为空');
    playCollection(tracks, 0);
    toast(`已载入 ${tracks.length} 首喜欢的音乐`);
  } catch (e) {
    toast(e.message || '读取失败', 4500, 'error');
  } finally {
    likedLoading = false;
  }
}

/* ---------------- 我的：下载管理 ---------------- */
// 下载能力原来是「曲库行上的按钮 + 右下角浮层」，用户看不到总量、配额和已下载清单。
// 这里把后端 /api/download 的清单做成正式分区：容量条 + 进行中任务 + 已下载曲目，
// 与「本地音乐」共用同一批后端登记，点播放走 guman:playlibrary。
const dlFmt = (mb) => {
  const n = Number(mb) || 0;
  if (n >= 1024) return `${(n / 1024).toFixed(n >= 10240 ? 0 : 1)} GB`;
  if (n >= 10) return `${Math.round(n)} MB`;
  return `${n.toFixed(1)} MB`;
};

function renderMineDownloads(out, badge) {
  out.appendChild(el('div', { class: 'dlm reveal' }, [
    el('div', { class: 'dlm__cap' }, [
      el('div', { class: 'dlm__cap-rail' }, [el('i', { class: 'dlm__cap-fill' })]),
      el('div', { class: 'dlm__cap-legend' }, [
        el('span', { class: 'dlm__cap-main', text: '读取中…' }),
      ]),
    ]),
    el('div', { class: 'dlm__tasks', hidden: true }),
    el('div', { class: 'dlm__body' }),
  ]));

  const root = out.querySelector('.dlm');
  const rail = root.querySelector('.dlm__cap-rail');
  const fill = root.querySelector('.dlm__cap-fill');
  const legend = root.querySelector('.dlm__cap-legend');
  const taskBox = root.querySelector('.dlm__tasks');
  const body = root.querySelector('.dlm__body');
  const fail = (e) => {
    body.innerHTML = '';
    body.appendChild(emptyState({
      iconName: 'alert', title: '下载信息读取失败',
      desc: (e && e.message) || '后端未就绪，稍后再试。',
      actions: [el('button', { class: 'btn', onclick: () => renderMine() }, [icon('refresh'), '重试'])],
    }));
  };

  api.downloadList().then((d) => {
    if (!root.isConnected) return; // 用户已切走
    const cfg = d.config || {};
    const items = d.items || [];
    const tasks = d.tasks || [];
    dlCount = items.length;
    if (badge) {
      badge.textContent = String(items.length);
      badge.classList.toggle('is-zero', !items.length);
    }
    const quotaMb = Number(cfg.quotaMb) || 0;
    const usedMb = (Number(d.bytes) || 0) / 1048576;
    const ratio = quotaMb ? Math.min(1, usedMb / quotaMb) : 0;
    fill.style.width = (quotaMb ? Math.max(ratio * 100, usedMb > 0 ? 1.5 : 0) : items.length ? 100 : 0) + '%';
    rail.classList.toggle('is-near', !!quotaMb && ratio >= 0.85);
    rail.classList.toggle('is-full', !!quotaMb && ratio >= 0.995);
    rail.classList.toggle('is-unlimited', !quotaMb);
    legend.innerHTML = '';
    legend.append(
      el('span', { class: 'dlm__cap-main' }, [
        el('b', { text: String(items.length) }),
        ` 首 · ${dlFmt(usedMb)}`,
        quotaMb ? el('span', { class: 'dlm__cap-sub', text: ` / ${dlFmt(quotaMb)}` }) : el('span', { class: 'dlm__cap-sub', text: ' / 未设配额' }),
      ]),
      quotaMb
        ? el('span', { class: 'dlm__cap-pct', text: `${Math.round((usedMb / quotaMb) * 100)}%` })
        : el('span', { class: 'dlm__cap-pct', text: '不限量' }),
    );
    if (quotaMb && ratio >= 0.85) {
      legend.appendChild(el('span', {
        class: 'dlm__cap-warn',
        text: ratio >= 0.995 ? '配额已满，新下载会挤掉最早的歌曲' : '接近配额，最早的下载会被自动清理',
      }));
    }
    paintDownloadTasks(taskBox, tasks);
    body.innerHTML = '';
    if (!items.length) {
      body.appendChild(emptyState({
        iconName: 'download', title: '还没有下载的歌曲',
        desc: '在任意曲目行右键「下载这首歌」，或点播放条上的下载按钮；下载后会连同歌词与封面落盘，断网也能播。',
        actions: [
          el('button', { class: 'btn btn--primary', onclick: () => navigate('discover') }, [icon('discover'), '去发现音乐']),
          el('button', { class: 'btn', onclick: () => navigate('local') }, [icon('local'), '看看本地曲库']),
        ],
      }));
      return;
    }
    body.appendChild(el('div', { class: 'lib-toolbar' }, [
      (() => {
        const n = el('div', { class: 'lib-toolbar__info' });
        n.append(el('span', {}, [el('b', { text: String(items.length) }), ' 首已存到本机']));
        n.appendChild(el('span', {
          class: 'lib-toolbar__hint',
          text: cfg.activeDir ? `目录：${cfg.activeDir}` : '文件已登记进本地曲库，断网也能播放',
        }));
        return n;
      })(),
      el('div', { class: 'lib-toolbar__actions' }, [
        window.gm?.openDownloadDir
          ? el('button', {
            class: 'btn btn--small',
            onclick: async () => {
              const r = await window.gm.openDownloadDir();
              if (r && r.error) toast('打开目录失败：' + r.error, 3500, 'error');
            },
          }, [icon('folder'), '打开目录'])
          : null,
        el('button', {
          class: 'btn btn--small',
          onclick: () => refreshDownloadsView(),
        }, [icon('refresh'), '刷新']),
        el('button', {
          class: 'btn btn--small btn--danger',
          onclick: () => clearDownloads(items.length),
        }, [icon('trash'), '清空']),
      ]),
    ]));

    const pageCount = Math.max(1, Math.ceil(items.length / LIST_PAGE_SIZE));
    const page = Math.min(Math.max(1, dlPage), pageCount);
    const start = (page - 1) * LIST_PAGE_SIZE;
    const list = el('div', { class: 'tracklist dl-tracklist' });
    items.slice(start, start + LIST_PAGE_SIZE).forEach((it, i) => {
      list.appendChild(downloadRow(it, start + i));
    });
    body.appendChild(list);
    if (pageCount > 1) {
      body.appendChild(pager({
        page, pageCount, total: items.length, unit: '首',
        onChange: (p) => { dlPage = p; refreshDownloadsView(); $('view').scrollTop = 0; },
      }));
    }
  }).catch(fail);
}

function downloadRow(it, index) {
  const sizeMb = (Number(it.size) || 0) / 1048576;
  const when = it.at ? new Date(it.at) : null;
  const row = el('div', {
    class: 'track track--noalbum dl-track', role: 'button', tabindex: '0',
    dataset: { dlId: String(it.id) },
    'aria-label': `${it.name}${it.artist ? ' - ' + it.artist : ''}`,
  }, [
    el('div', { class: 'track__idx' }, [
      el('span', { class: 'track__num', text: String(index + 1).padStart(2, '0') }),
      el('span', { class: 'track__playicon' }, [icon('play')]),
      el('span', { class: 'track__eq' }, [el('span'), el('span'), el('span')]),
    ]),
    el('div', { class: 'track__main' }, [
      el('div', { class: 'track__title' }, [
        document.createTextNode(it.name || '未知曲目'),
        it.hasLyric ? el('span', { class: 'dl-tag', text: 'LRC' }) : null,
        it.hasCover ? el('span', { class: 'dl-tag', text: '封面' }) : null,
      ]),
      el('div', { class: 'track__artist', text: it.artist || '未知艺人' }),
    ]),
    el('div', { class: 'dl-track__meta' }, [
      el('span', { class: 'dl-track__size', text: dlFmt(sizeMb) }),
      when ? el('span', { class: 'dl-track__when', text: when.toLocaleDateString() }) : null,
    ]),
    el('div', { class: 'track__actions' }, [
      el('button', {
        class: 'iconbtn', title: '播放', 'aria-label': '播放',
        onclick: (e) => {
          e.stopPropagation();
          window.dispatchEvent(new CustomEvent('guman:playlibrary', { detail: { id: it.id } }));
        },
      }, [icon('play')]),
      el('button', {
        class: 'iconbtn', title: '删除本地文件', 'aria-label': '删除本地文件',
        onclick: async (e) => {
          e.stopPropagation();
          const ok = await confirmModal({
            title: '删除本地文件', desc: `确定删除《${it.name}》的本地音频、歌词与封面？删除后需重新下载。`,
            okText: '删除', danger: true,
          });
          if (!ok) return;
          try {
            await api.downloadRemove(it.id);
            downloadedSet.delete(it.key || '');
            await library.reload().catch(() => {});
            window.dispatchEvent(new CustomEvent('guman:librarychange'));
            toast('已删除本地文件');
            refreshDownloadsView();
          } catch (e2) { toast('删除失败：' + (e2.message || ''), 4000, 'error'); }
        },
      }, [icon('trash')]),
    ]),
  ]);
  row.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('guman:playlibrary', { detail: { id: it.id } }));
  });
  row.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    window.dispatchEvent(new CustomEvent('guman:playlibrary', { detail: { id: it.id } }));
  });
  return row;
}

function paintDownloadTasks(box, tasks) {
  const active = tasks.filter((t) => t.state === 'queued' || t.state === 'downloading');
  const failed = tasks.filter((t) => t.state === 'error');
  const show = active.length ? active : failed.slice(0, 2);
  box.innerHTML = '';
  box.hidden = !show.length;
  if (!show.length) return;
  box.appendChild(el('div', { class: 'dlm__tasks-head' }, [
    icon(active.length ? 'download' : 'alert'),
    el('span', {
      text: active.length ? `正在下载 ${active.length} 首` : `${failed.length} 首下载失败`,
    }),
  ]));
  show.slice(0, 4).forEach((t) => {
    const ratio = t.total ? Math.min(1, t.received / t.total) : 0;
    const row = el('div', { class: `dlm__task is-${t.state}` }, [
      el('div', { class: 'dlm__task-main' }, [
        el('span', { class: 'dlm__task-name', text: t.name || '' }),
        el('span', { class: 'dlm__task-state', text: dlStateText(t) }),
      ]),
      el('div', { class: 'dlm__task-bar' }, [el('i', { style: `transform:scaleX(${ratio.toFixed(4)})` })]),
    ]);
    if (t.state === 'downloading' || t.state === 'queued') {
      row.appendChild(el('button', {
        class: 'dlm__task-cancel', type: 'button', text: '取消',
        onclick: () => api.downloadCancel(t.id).catch(() => {}),
      }));
    }
    box.appendChild(row);
  });
}

function refreshDownloadsView() {
  if (currentRoute === 'mine' && mineTab === 'down') renderMine();
}

async function clearDownloads(count) {
  const ok = await confirmModal({
    title: '清空下载', desc: `确定删除全部 ${count} 首下载的本地文件？收藏与歌单里的在线记录不受影响。`,
    okText: '全部删除', danger: true,
  });
  if (!ok) return;
  try {
    // 后端没有「一键清空文件」接口：逐个删除，保证曲库登记与磁盘一起清理
    const d = await api.downloadList();
    for (const it of d.items || []) await api.downloadRemove(it.id);
    downloadedSet.clear();
    await library.reload().catch(() => {});
    window.dispatchEvent(new CustomEvent('guman:librarychange'));
    dlPage = 1;
    toast('下载已全部清空');
    refreshDownloadsView();
  } catch (e) { toast('清空失败：' + (e.message || ''), 4000, 'error'); }
}

function renderMinePins(out) {
  const pins = store.getPins();
  const cloud = pins.filter((p) => p.cloud).length;
  const loggedIn = accountState().loggedIn;
  out.appendChild(el('div', { class: 'lib-toolbar reveal' }, [
    (() => {
      // tpl 的节点会被 applyLang 重写 innerHTML，附加内容必须放在它的兄弟节点里
      const n = el('div', { class: 'lib-toolbar__info' });
      const cnt = el('span', {});
      tpl(cnt, '收藏歌单 <b>{n}</b> 个', { n: pins.length });
      n.appendChild(cnt);
      n.appendChild(el('span', {
        class: 'lib-toolbar__hint',
        text: cloud ? `其中 ${cloud} 个已在网易云端，换设备可拉回` : (loggedIn ? '全部只存在本机，点「拉取云端」合并账号里的歌单' : '登录后可与网易云收藏互相同步'),
      }));
      return n;
    })(),
    el('div', { class: 'lib-toolbar__actions' }, [
      loggedIn
        ? el('button', { class: 'btn btn--small', onclick: () => pullCloudPlaylists() }, [icon('refresh'), '拉取云端歌单'])
        : null,
      el('button', { class: 'btn btn--small', onclick: () => importPlaylistByLink() }, [icon('link'), '导入歌单链接']),
    ].filter(Boolean),
    ),
  ]));
  if (pins.length) {
    const grid = crossfadeIn(el('div', { class: 'grid' }));
    pins.forEach((p) => grid.appendChild(pinCard(p)));
    out.appendChild(grid);
  } else {
    out.appendChild(crossfadeIn(emptyState({
      iconName: 'heart', title: '还没有收藏在线歌单',
      desc: loggedIn
        ? '点「拉取云端歌单」把你网易云账号里的歌单一次搬进来；也可以粘贴链接或去音乐馆收藏。'
        : '在歌单详情页点「收藏歌单」，或粘贴网易云歌单链接导入。登录后可以与网易云互相同步。',
      actions: [
        loggedIn
          ? el('button', { class: 'btn btn--primary', onclick: () => pullCloudPlaylists() }, [icon('refresh'), '拉取云端歌单'])
          : el('button', { class: 'btn btn--primary', onclick: () => openLoginModal() }, [icon('user'), '登录网易云']),
        el('button', { class: 'btn', onclick: () => importPlaylistByLink() }, [icon('link'), '导入歌单链接']),
        el('button', { class: 'btn', onclick: () => navigate('hall') }, [icon('hall'), '去音乐馆']),
      ],
    })));
  }
  revealIn();
}

/* ---------------- 视图：设置 ---------------- */
async function renderSettings() {
  view.innerHTML = '';
  if (!settingsView) settingsView = new SettingsView(view, toast);
  await settingsView.init();
  revealIn();
  applyLang(currentLang(), view); // 重建出来的节点是中文原文，要按当前语言再套一次
}

/* ---------------- 列表分页（客户端切片） ---------------- */
// 全量数据保留（播放队列上下文用全量），页面只展示当前页切片。
// opts: { onPlay(all, globalIndex), onPage(page), showAlbum, onAddQueue, onFav, onRemove(all, globalIndex), removeTitle }
const LIST_PAGE_SIZE = 50;
function paginatedTrackList(all, page, opts = {}) {
  const pageCount = Math.max(1, Math.ceil(all.length / LIST_PAGE_SIZE));
  const p = Math.max(1, Math.min(page, pageCount));
  const start = (p - 1) * LIST_PAGE_SIZE;
  const list = el('div', { class: 'tracklist' });
  renderTrackList(list, all.slice(start, start + LIST_PAGE_SIZE), {
    onPlay: (t, i) => opts.onPlay?.(all, start + i),
    currentId: player.current?.id,
    currentSource: player.current?.source,
    showAlbum: opts.showAlbum,
    onAddQueue: opts.onAddQueue,
    onFav: opts.onFav,
    onRemove: opts.onRemove ? (t, i) => opts.onRemove(all, start + i) : null,
    removeTitle: opts.removeTitle,
    onMenu: opts.onMenu ? (t, i, pos) => opts.onMenu(t, start + i, pos) : null,
    showSource: !!store.get('showSourceTag'),
    onDownload: store.get('downloadEnabled') ? (t) => downloadTrack(t) : null,
  });
  const pg = pager({
    page: p, pageCount, total: all.length, unit: '首',
    onChange: (np) => opts.onPage?.(Math.max(1, Math.min(pageCount, np))),
  });
  return { list, pager: pg, page: p, pageCount };
}

/* ---------------- 视图：歌单详情 ---------------- */
function openPlaylist(pl) { navigate('playlist', pl.id); }
let plPage = 1; // 歌单详情客户端分页页码
async function renderPlaylist(id, token) {
  view.innerHTML = '';
  view.appendChild(el('button', { class: 'backbtn', onclick: goBack }, [icon('chevron-left'), '返回']));
  const loading = skeletonRows(10);
  view.appendChild(loading);
  try {
    const [detail, tracksR] = await Promise.all([api.playlistDetail(id), api.playlistTracks(id)]);
    if (token !== routeToken) return;
    const pl = detail.playlist || {};
    const songs = (tracksR.songs || []).map(normalizeTrack);
    // 自己创建的云端歌单：允许直接改名、删除歌单、增删曲目（写回网易云账号）
    const st = accountState();
    const uid = String((st.user && st.user.userId) || '');
    const isOwnCloud = !!(st.loggedIn && st.online && uid && pl.creator
      && String(pl.creator.userId) === uid);
    view.innerHTML = '';
    view.appendChild(el('button', { class: 'backbtn', onclick: goBack }, [icon('chevron-left'), '返回']));

    // 详情页沉浸式背景：借鉴 Coda DetailArtworkBackground ——
    // 封面模糊层 + 封面主色氛围光 + 底部暗渐变，让歌单详情「沉进」封面色里。
    // 封面主色直接用动态主题写入的 --pal-*，切歌单时整页氛围一起换。
    const backdrop = el('div', { class: 'pl-hero__backdrop' });
    const cover = pl.coverImgUrl || pl.picUrl;
    if (cover) {
      const blur = el('div', { class: 'pl-hero__backdrop-img' });
      blur.style.backgroundImage = `url("${proxyUrl(cover)}")`;
      backdrop.appendChild(blur);
    }
    backdrop.appendChild(el('div', { class: 'pl-hero__backdrop-tint' }));
    backdrop.appendChild(el('div', { class: 'pl-hero__backdrop-fade' }));

    const coverEl = el('div', { class: 'pl-hero__cover' });
    setCover(coverEl, pl.id || pl.name, pl.coverImgUrl || pl.picUrl);
    // 用歌单封面自身取色给氛围光上色（作用域限本层，不覆盖正在播放的全局动态主题）
    const tint = backdrop.querySelector('.pl-hero__backdrop-tint');
    const plCover = pl.coverImgUrl || pl.picUrl;
    if (plCover) {
      paletteFor(proxyUrl(plCover)).then((pal) => {
        if (tint && pal) {
          const [r1, g1, b1] = pal.primary;
          const [r2, g2, b2] = pal.secondary;
          tint.style.background =
            `radial-gradient(120% 110% at 18% 12%, rgb(${r1} ${g1} ${b1} / .34), transparent 62%),` +
            `radial-gradient(110% 100% at 90% 96%, rgb(${r2} ${g2} ${b2} / .4), transparent 60%)`;
        }
      });
    }
    const body = el('div', { class: 'pl-hero__body' }, [
      el('div', { class: 'kicker', text: 'PLAYLIST' }),
      el('h1', { class: 'pl-hero__name', text: pl.name || '歌单' }),
      el('div', { class: 'pl-hero__meta' }, [
        pl.creator?.nickname ? el('span', { class: 'meta-chip' }, [icon('music'), pl.creator.nickname]) : null,
        (() => { const n = el('span', { class: 'meta-chip meta-chip--accent' }, [icon('music')]); tpl(n, '{n} 首', { n: songs.length }); return n; })(),
        pl.playCount != null ? el('span', { class: 'meta-chip' }, [icon('stage'), `${playCountText(pl.playCount)} 播放`]) : null,
        ...(pl.tags || []).slice(0, 3).map((tag) => el('span', { class: 'meta-chip', text: `# ${tag}` })),
      ]),
      pl.description ? el('p', { class: 'pl-hero__desc', text: pl.description }) : null,
      el('div', { class: 'pl-hero__cta' }, [
        el('button', { class: 'btn-primary', onclick: () => playCollection(songs, 0) }, [icon('play'), '播放全部']),
        el('button', { class: 'btn-ghost', onclick: () => shuffleCollection(songs) }, [icon('shuffle'), '随机播放']),
        el('button', { class: 'btn-ghost', onclick: () => addAllToQueue(songs) }, [icon('plus'), '加入队列']),
        el('button', { class: 'btn-ghost' + (store.isPinned(pl.id) ? ' is-on' : ''), onclick: () => toggleSubscribe(pl) },
          [icon(store.isPinned(pl.id) ? 'heart-fill' : 'heart'), store.isPinned(pl.id) ? '已收藏歌单' : '收藏歌单']),
        ...(isOwnCloud ? [
          el('button', { class: 'btn-ghost', onclick: () => renameCloudPlaylist({ id, name: pl.name || '歌单', own: true }) },
            [icon('sheet'), '重命名']),
          el('button', { class: 'btn-ghost', onclick: () => deleteCloudPlaylist({ id, name: pl.name || '歌单', own: true }) },
            [icon('trash'), '删除歌单']),
        ] : []),
      ]),
    ]);
    view.appendChild(el('div', { class: 'pl-hero reveal' }, [backdrop, coverEl, body]));

    if (!songs.length) {
      view.appendChild(emptyState({ iconName: 'music', title: '这个歌单还没有歌曲', desc: '试试其他歌单。' }));
    } else {
      view.appendChild(el('div', { class: 'pl-toolbar reveal' }, [
        el('div', { class: 'pl-toolbar__left' }, [icon('queue'), (() => { const n = el('span'); tpl(n, '共 {n} 首', { n: songs.length }); return n; })()]),
        el('button', { class: 'linkbtn', onclick: () => navigate('search') }, '继续搜索'),
      ]));
      // 客户端分页：队列上下文用全量 songs，页面展示当前页
      const removeFromCloud = async (track) => {
        if (await removeTrackFromCloudPlaylist(id, track)) renderPlaylist(id, ++routeToken);
      };
      const { list, pager: pg } = paginatedTrackList(songs, plPage, {
        onPlay: (all, i) => playCollection(all, i),
        showAlbum: songs.some((s) => s.album),
        onAddQueue: addQueueWithToast,
        onMenu: (t, i, pos) => openTrackMenu(t, i, pos, {
          scope: songs,
          ...(isOwnCloud ? { onRemove: removeFromCloud, removeTitle: '从云端歌单移除' } : {}),
        }),
        ...(isOwnCloud ? {
          onRemove: (all, i) => removeFromCloud(all[i]),
          removeTitle: '从云端歌单移除',
        } : {}),
        onPage: (p) => { plPage = p; renderPlaylist(id, ++routeToken); $('view').scrollTop = 0; },
      });
      view.appendChild(list);
      if (pg.pageCount > 1) view.appendChild(pg);
    }
  } catch (e) {
    if (token !== routeToken) return;
    view.innerHTML = '';
    view.appendChild(el('button', { class: 'backbtn', onclick: goBack }, [icon('chevron-left'), '返回']));
    view.appendChild(emptyState({
      iconName: 'alert', title: '歌单加载失败', desc: e.message,
      actions: [el('button', { class: 'btn', onclick: () => renderPlaylist(id, ++routeToken) }, [icon('refresh'), '重试'])],
    }));
  }
  revealIn();
}

/* ---------------- 视图：歌手 / 专辑详情 ----------------
 * 与歌单详情共用一套 hero 语汇（沉浸背景 + 封面 + kicker + meta 胶囊 + CTA），
 * 差异只在封面形状（歌手圆形、专辑方形）和下方区块的内容。
 * 两个页面都能互相跳转：歌手页有专辑货架，专辑页能回到歌手。
 */
let artistPage = 1;
let albumPage = 1;

function detailBack() {
  return el('button', { class: 'backbtn', onclick: goBack }, [icon('chevron-left'), '返回']);
}

// 沉浸式背景：有图就模糊封面 + 取色，没有图就用当前主色铺一层氛围光。
function detailBackdrop(pic) {
  const backdrop = el('div', { class: 'pl-hero__backdrop' });
  if (pic) {
    const blur = el('div', { class: 'pl-hero__backdrop-img' });
    blur.style.backgroundImage = `url("${proxyUrl(pic)}")`;
    backdrop.appendChild(blur);
    backdrop.appendChild(el('div', { class: 'pl-hero__backdrop-tint' }));
    const tint = backdrop.querySelector('.pl-hero__backdrop-tint');
    paletteFor(proxyUrl(pic)).then((pal) => {
      if (!tint || !pal) return;
      const [r1, g1, b1] = pal.primary;
      const [r2, g2, b2] = pal.secondary;
      tint.style.background =
        `radial-gradient(120% 110% at 18% 12%, rgb(${r1} ${g1} ${b1} / .34), transparent 62%),` +
        `radial-gradient(110% 100% at 90% 96%, rgb(${r2} ${g2} ${b2} / .4), transparent 60%)`;
    });
  } else {
    backdrop.appendChild(el('div', { class: 'pl-hero__backdrop-tint pl-hero__backdrop-tint--local' }));
  }
  backdrop.appendChild(el('div', { class: 'pl-hero__backdrop-fade' }));
  return backdrop;
}

// 专辑卡片：与歌单卡片同一套骨架，右下角的「播放」改成「打开专辑」语义。
function albumCard(al, onOpen) {
  const card = el('div', {
    class: 'pl-card album-card reveal',
    role: 'button',
    tabindex: '0',
    'aria-label': `打开专辑 ${al.name}`,
  });
  const cv = el('div', { class: 'pl-card__cover' });
  setCover(cv, al.id || al.name, al.picUrl, 'disc');
  if (al.size != null) {
    cv.appendChild(el('div', { class: 'pl-card__count' }, [icon('disc'), el('span', { text: `${al.size} 首` })]));
  }
  card.appendChild(cv);
  card.appendChild(el('div', { class: 'pl-card__name', text: al.name || '未命名专辑' }));
  const year = al.publishTime ? new Date(al.publishTime).getFullYear() : '';
  card.appendChild(el('div', {
    class: 'pl-card__meta',
    text: [year, al.artist?.name || al.artists?.[0]?.name || ''].filter(Boolean).join(' · '),
  }));
  const go = () => onOpen(al);
  card.addEventListener('click', go);
  card.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    go();
  });
  return card;
}

function albumShelf(albums) {
  const wrap = shelf();
  const track = wrap.querySelector('.shelf__track');
  albums.forEach((al) => track.appendChild(albumCard(al, (a) => navigate('album', a.id))));
  return wrap;
}

function sectionBlock(title, sub, extra, body) {
  return el('section', { class: 'section reveal' }, [
    el('div', { class: 'section__head' }, [
      el('div', { class: 'section__title' }, [title, sub ? el('span', { class: 'section__sub', text: sub }) : null]),
      extra || null,
    ]),
    body,
  ]);
}

async function renderArtist(id, token) {
  view.innerHTML = '';
  view.appendChild(detailBack());
  view.appendChild(skeletonRows(8));
  artistPage = 1;
  try {
    const [top, albumsR] = await Promise.all([
      api.artistTop(id),
      api.artistAlbums(id, 50, 0).catch(() => ({ hotAlbums: [] })),
    ]);
    if (token !== routeToken) return;
    const info = top.artist || {};
    const songs = (top.hotSongs || []).map(normalizeTrack);
    const albums = albumsR.hotAlbums || [];
    const pic = info.picUrl || info.img1v1Url || '';
    view.innerHTML = '';
    view.appendChild(detailBack());

    const avatar = el('div', { class: 'artist-hero__avatar' });
    setCover(avatar, info.id || info.name, pic, 'mic');
    const body = el('div', { class: 'pl-hero__body' }, [
      el('div', { class: 'kicker', text: 'ARTIST' }),
      el('h1', { class: 'pl-hero__name', text: info.name || '未知歌手' }),
      el('div', { class: 'pl-hero__meta' }, [
        el('span', { class: 'meta-chip meta-chip--accent' }, [icon('music'), `${songs.length} 首热门`]),
        albums.length ? el('span', { class: 'meta-chip' }, [icon('disc'), `${albums.length} 张专辑`]) : null,
        info.fansCount != null ? el('span', { class: 'meta-chip' }, [icon('user'), `${playCountText(info.fansCount)} 关注`]) : null,
        info.musicSize != null ? el('span', { class: 'meta-chip' }, [icon('stage'), `${playCountText(info.musicSize)} 首作品`]) : null,
      ]),
      info.briefDesc ? el('p', { class: 'pl-hero__desc', text: info.briefDesc }) : null,
      el('div', { class: 'pl-hero__cta' }, [
        el('button', { class: 'btn-primary', onclick: () => playCollection(songs, 0) }, [icon('play'), '播放全部']),
        el('button', { class: 'btn-ghost', onclick: () => shuffleCollection(songs) }, [icon('shuffle'), '随机播放']),
        el('button', { class: 'btn-ghost', onclick: () => addAllToQueue(songs) }, [icon('plus'), '加入队列']),
        albums.length ? el('button', {
          class: 'btn-ghost',
          onclick: () => {
            const node = view.querySelector('.artist-albums');
            if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
          },
        }, [icon('disc'), '全部专辑']) : null,
      ]),
    ]);
    view.appendChild(el('div', { class: 'pl-hero artist-hero reveal' }, [
      detailBackdrop(pic), avatar, body,
    ]));

    if (!songs.length) {
      view.appendChild(emptyState({
        iconName: 'mic', title: '这位歌手还没有可播放的作品', desc: '换一位歌手或去音乐馆逛逛。',
        actions: [el('button', { class: 'btn', onclick: () => navigate('hall') }, [icon('hall'), '去音乐馆'])],
      }));
    } else {
      const { list, pager: pg } = paginatedTrackList(songs, artistPage, {
        onPlay: (all, i) => playCollection(all, i),
        showAlbum: true,
        onAddQueue: addQueueWithToast,
        onMenu: (t, i, pos) => openTrackMenu(t, i, pos, { scope: songs }),
        onPage: (p) => { artistPage = p; renderArtist(id, ++routeToken); $('view').scrollTop = 0; },
      });
      view.appendChild(sectionBlock('热门歌曲', `${songs.length} 首`, null, list));
      if (pg.pageCount > 1) view.appendChild(pg);
    }

    if (albums.length) {
      const sec = sectionBlock('专辑', `${albums.length} 张`, null, albumShelf(albums));
      sec.classList.add('artist-albums');
      view.appendChild(sec);
    }
  } catch (e) {
    if (token !== routeToken) return;
    view.innerHTML = '';
    view.appendChild(detailBack());
    view.appendChild(emptyState({
      iconName: 'alert', title: '歌手信息加载失败', desc: e.message,
      actions: [el('button', { class: 'btn', onclick: () => renderArtist(id, ++routeToken) }, [icon('refresh'), '重试'])],
    }));
  }
  revealIn();
  applyLang(currentLang(), view);
}

async function renderAlbum(id, token) {
  view.innerHTML = '';
  view.appendChild(detailBack());
  view.appendChild(skeletonRows(8));
  albumPage = 1;
  try {
    const r = await api.album(id);
    if (token !== routeToken) return;
    const al = r.album || {};
    const songs = (r.songs || []).map(normalizeTrack);
    const artist = al.artist || (al.artists && al.artists[0]) || {};
    const pic = al.picUrl || '';
    view.innerHTML = '';
    view.appendChild(detailBack());

    const coverEl = el('div', { class: 'album-hero__cover' });
    setCover(coverEl, al.id || al.name, pic, 'disc');
    const year = al.publishTime ? new Date(al.publishTime).getFullYear() : '';
    const body = el('div', { class: 'pl-hero__body' }, [
      el('div', { class: 'kicker', text: 'ALBUM' }),
      el('h1', { class: 'pl-hero__name', text: al.name || '未命名专辑' }),
      el('div', { class: 'pl-hero__meta' }, [
        artist.name ? el('button', {
          class: 'meta-chip meta-chip--link',
          onclick: () => artist.id && navigate('artist', artist.id),
        }, [icon('mic'), artist.name]) : null,
        el('span', { class: 'meta-chip meta-chip--accent' }, [icon('music'), `${songs.length} 首`]),
        year ? el('span', { class: 'meta-chip' }, [icon('clock'), String(year)]) : null,
        al.company ? el('span', { class: 'meta-chip', text: al.company }) : null,
      ]),
      al.description ? el('p', { class: 'pl-hero__desc', text: al.description }) : null,
      el('div', { class: 'pl-hero__cta' }, [
        el('button', { class: 'btn-primary', onclick: () => playCollection(songs, 0) }, [icon('play'), '播放全部']),
        el('button', { class: 'btn-ghost', onclick: () => shuffleCollection(songs) }, [icon('shuffle'), '随机播放']),
        el('button', { class: 'btn-ghost', onclick: () => addAllToQueue(songs) }, [icon('plus'), '加入队列']),
        artist.id ? el('button', {
          class: 'btn-ghost', onclick: () => navigate('artist', artist.id),
        }, [icon('user'), '歌手主页']) : null,
      ]),
    ]);
    view.appendChild(el('div', { class: 'pl-hero album-hero reveal' }, [
      detailBackdrop(pic), coverEl, body,
    ]));

    if (!songs.length) {
      view.appendChild(emptyState({ iconName: 'disc', title: '这张专辑没有可播放的曲目' }));
    } else {
      const { list, pager: pg } = paginatedTrackList(songs, albumPage, {
        onPlay: (all, i) => playCollection(all, i),
        onAddQueue: addQueueWithToast,
        onMenu: (t, i, pos) => openTrackMenu(t, i, pos, { scope: songs }),
        onPage: (p) => { albumPage = p; renderAlbum(id, ++routeToken); $('view').scrollTop = 0; },
      });
      view.appendChild(sectionBlock('曲目', `${songs.length} 首`, null, list));
      if (pg.pageCount > 1) view.appendChild(pg);
    }

    // 同歌手其他专辑：只在确实还有别的专辑时出现，避免单专辑歌手出现一条孤零零的货架
    if (artist.id) {
      const others = await api.artistAlbums(artist.id, 50, 0)
        .then((x) => (x.hotAlbums || []).filter((a) => String(a.id) !== String(al.id)))
        .catch(() => []);
      if (token !== routeToken) return;
      if (others.length) {
        view.appendChild(sectionBlock('同歌手专辑', artist.name || '', null, albumShelf(others)));
      }
    }
  } catch (e) {
    if (token !== routeToken) return;
    view.innerHTML = '';
    view.appendChild(detailBack());
    view.appendChild(emptyState({
      iconName: 'alert', title: '专辑加载失败', desc: e.message,
      actions: [el('button', { class: 'btn', onclick: () => renderAlbum(id, ++routeToken) }, [icon('refresh'), '重试'])],
    }));
  }
  revealIn();
  applyLang(currentLang(), view);
}

/* ---------------- 播放辅助 ---------------- */
function playCollection(songs, index = 0) {
  if (!songs || !songs.length) return toast('这里还没有可播放的歌曲');
  const i = Math.max(0, Math.min(index, songs.length - 1));
  player.playTrack(songs[i], songs, i);
}

function shuffleCollection(songs) {
  if (!songs || !songs.length) return toast('这里还没有可播放的歌曲');
  store.set({ shuffle: true });
  applyShuffleUI();
  const i = Math.floor(Math.random() * songs.length);
  player.playTrack(songs[i], songs, i);
}

function addAllToQueue(songs) {
  let added = 0;
  songs.forEach((t) => { if (player.addToQueue(t)) added++; });
  toast(added ? `已加入队列 ${added} 首` : '这些歌曲已在队列中');
  renderQueue();
}

function addQueueWithToast(t) {
  const ok = player.addToQueue(t);
  toast(ok ? `已加入队列：${t.name}` : '已在播放队列中');
  renderQueue();
}

async function playRandom() {
  try {
    const r = await api.personalized();
    const list = r.result || [];
    if (!list.length) return toast('暂无可播放内容');
    const pl = list[Math.floor(Math.random() * list.length)];
    const tr = await api.playlistTracks(pl.id);
    const songs = (tr.songs || []).map(normalizeTrack);
    if (!songs.length) return toast('暂无可播放内容');
    const i = Math.floor(Math.random() * songs.length);
    store.set({ shuffle: true });
    applyShuffleUI();
    player.playTrack(songs[i], songs, i);
    toast(`随机播放 · ${songs[i].name}`);
  } catch (e) {
    toast('随机播放失败：' + e.message);
  }
}

/* ---------------- 播放器事件 → UI ---------------- */
let beatAnalysisKey = '';
function scheduleBeatAnalysis() {
  const track = player.current;
  if (!track) return;
  const key = trackKey(track);
  if (key === beatAnalysisKey || track.source === 'local') return;
  const url = player.audio.currentSrc || player.audio.src;
  if (!url) return;
  beatAnalysisKey = key;
  analyzeTrack(track, url, { enabled: !!store.get('beatAnalysis') }).then((result) => {
    if (!result.ok || player.current !== track) return;
    window.dispatchEvent(new CustomEvent('guman:beat', {
      detail: { key, track, data: result.data, cached: !!result.cached },
    }));
  }).catch(() => { /* 后台分析失败静默，不影响播放 */ });
}

// 插件事件：曲目与歌词只做只读分发，插件异常不能打断播放、歌词或其它事件处理
async function dispatchPlugins(event, payload) {
  try {
    const r = await api.pluginDispatch(event, payload);
    for (const n of r?.notifications || []) {
      toast(`${n.pluginName || '插件'}：${n.text}`, 3600);
      window.gm?.notifySystem?.(n.pluginName || '孤男音乐插件', n.text);
    }
  } catch (_) {
    // 插件失败不影响播放
  }
}

player.on('trackchange', (t) => {
  beatAnalysisKey = '';
  updateNowPlaying(t);
  updateActiveRows();
  renderQueue();
  updateStageLive(!player.audio.paused);
  // 托盘菜单顶部展示当前曲目 + 托盘悬浮提示（曲目为空时回落成「未在播放」）
  window.gm?.reportTrack?.(t?.name || '', t?.artist || '');
  dispatchPlugins('trackChange', { track: t });
  const src = $('pbSource');
  if (src) src.textContent = ''; // 新歌取链完成前不显示上一首的来源
  if ($('np').classList.contains('open')) {
    lastLyricIdx = -1;
    updateLyric(player.audio.currentTime || 0);
  }
});
player.on('playstate', (playing) => {
  setIcon($('btnPlay'), playing ? 'pause' : 'play');
  setIcon($('npPlay'), playing ? 'pause' : 'play');
  $('pbCover').classList.toggle('is-playing', playing);
  $('titleNp').classList.toggle('is-playing', playing);
  updateStageLive(playing);
  if (queueOpen) paintQueueNow();
  window.gm?.reportPlaying?.(playing);   // 同步给系统托盘菜单，联动「播放/暂停」文案
});
player.on('time', (cur, dur) => {
  const pct = dur ? Math.min(100, (cur / dur) * 100) : 0;
  ['seek', 'npSeek'].forEach((id) => {
    const root = $(id);
    if (!root) return;
    const fill = root.querySelector('.seek__fill');
    const knob = root.querySelector('.seek__knob');
    if (fill) fill.style.width = pct + '%';
    if (knob) knob.style.left = pct + '%';
    root.setAttribute('aria-valuenow', String(Math.round(pct)));
  });
  const curText = fmtTime(cur), durText = fmtTime(dur);
  $('curTime').textContent = curText;
  $('durTime').textContent = durText;
  $('npCurTime').textContent = curText;
  $('npDurTime').textContent = durText;
  updateLyric(cur);
  if (queueOpen) paintQueueNow();
  updateTaskbarProgress(cur, dur);
  scheduleBeatAnalysis();
});
player.on('lyric', (lines) => {
  renderLyrics(lines);
  dispatchPlugins('lyric', {
    text: (lines || []).map((line) => line.text || '').join('\n'),
  });
});
// 取链降级提示（QQ → 酷狗同曲）：轻提示，不打断播放
player.on('notice', (m) => { if (m && m.text) toast(m.text, 4200); });
// 实际播放来源：播放条小字，透明化「点的是 A 平台，实际用了哪个源」
player.on('resolved', (info) => updatePlaySource(info));

const RESOLVE_PLATFORM_LABELS = { wy: '网易云', tx: 'QQ 音乐', kg: '酷狗', kw: '酷我', mg: '咪咕', qs: '汽水' };
const RESOLVE_KIND_LABELS = {
  source: '自定义音源',
  'kugou-native': '原生', 'kuwo-native': '原生', 'qq-native': '原生', 'wy-native': '原生',
  'kugou-fallback': '同曲兜底', 'kugou-loose': '同曲兜底', 'kugou-alt': '同曲兜底',
  'kuwo-fallback': '同曲兜底', 'wy-fallback': '同曲兜底',
};
function updatePlaySource(info) {
  const elSrc = $('pbSource');
  if (!elSrc || !info) return;
  const plat = RESOLVE_PLATFORM_LABELS[info.sourcePlatform] || '';
  const kind = RESOLVE_KIND_LABELS[info.from] || '';
  const text = [plat, kind].filter(Boolean).join(' · ');
  elSrc.textContent = text ? `实际播放：${text}` : '';
  if (info.matched && info.matched.name) {
    elSrc.title = `实际播放：${info.matched.name} · ${info.matched.artist || '未知艺人'}`;
  } else {
    elSrc.title = '实际播放来源';
  }
}
player.on('error', (m) => {
  toast('⚠ ' + m, 6500, 'error');
  // 播放条同步进入错误态（标题变红），错过 toast 也能看见
  ['pbTitle', 'titleNp'].forEach((id) => {
    const n = $(id);
    if (!n) return;
    n.classList.add('is-error');
    clearTimeout(n._errTimer);
    n._errTimer = setTimeout(() => n.classList.remove('is-error'), 6500);
  });
});
player.on('queueend', () => toast('播放列表已结束'));
player.on('queuechange', () => { renderQueue(); });
player.on('volume', (v, muted) => updateVolumeUI(v, muted));
player.on('loading', (loading) => {
  $('titleNp').classList.toggle('is-loading', !!loading);
});
player.on('sleepend', () => {
  resetSleepUI('已淡出并暂停');
  toast('睡眠定时结束，音乐已淡出');
});

/* ---------- AutoMix 徽章 ---------- */
let automixBadgeTimer = null;
let automixBadgeRaf = 0;
function hideAutomixBadge(animate = false) {
  const badge = $('automixBadge');
  if (!badge) return;
  if (automixBadgeRaf) { cancelAnimationFrame(automixBadgeRaf); automixBadgeRaf = 0; }
  clearTimeout(automixBadgeTimer);
  automixBadgeTimer = null;
  if (!animate) {
    badge.hidden = true;
    badge.classList.remove('is-hiding');
    return;
  }
  badge.classList.add('is-hiding');
  automixBadgeTimer = setTimeout(() => {
    badge.hidden = true;
    badge.classList.remove('is-hiding');
    automixBadgeTimer = null;
  }, 320);
}
function showAutomixBadge(detail) {
  const badge = $('automixBadge');
  if (!badge) return;
  clearTimeout(automixBadgeTimer);
  const bpm = Math.round(Number(detail?.bpm) || 0);
  const text = $('automixBadgeText');
  if (text) text.textContent = bpm > 0 ? `AUTO MIX · ${bpm} BPM` : 'AUTO MIX';
  badge.classList.remove('is-hiding');
  badge.hidden = false;
  // 重触发入场动画，让连续两次混音也有明确的视觉反馈
  badge.style.animation = 'none';
  if (automixBadgeRaf) cancelAnimationFrame(automixBadgeRaf);
  automixBadgeRaf = requestAnimationFrame(() => {
    automixBadgeRaf = 0;
    badge.style.animation = '';
  });
  automixBadgeTimer = setTimeout(() => hideAutomixBadge(true), 6000);
}
window.addEventListener('guman:automix', (e) => showAutomixBadge(e.detail));
player.on('trackchange', () => hideAutomixBadge());
{
  const badge = $('automixBadge');
  badge?.addEventListener('click', () => {
    store.set({ automix: false });
    player.cancelAutoMix();
    hideAutomixBadge();
    toast('已关闭 AutoMix', 2200);
    window.dispatchEvent(new CustomEvent('guman:setting', { detail: { key: 'automix', value: false } }));
    if (currentRoute === 'settings') renderSettings();
  });
}

function updateNowPlaying(t) {
  const key = trackKey(t);
  setCover($('pbCover'), key, t.albumPic);
  $('pbTitle').textContent = t.name;
  $('pbArtist').textContent = t.artist || '未知艺人';
  paintTitlebar();
  setCover($('npCover'), key, t.albumPic);
  applyLyricBg(t);
  updateAppBackdrop(t);
  applyDynamicTheme(t);
  $('npTitle').textContent = t.name;
  $('npArtist').textContent = t.artist || '未知艺人';
  if (t.album) tpl($('npAlbum'), '专辑 · {album}', { album: t.album });
  else $('npAlbum').textContent = '';
  // 正在播放信息也是详情页入口：有 id 才点亮，避免平台曲目出现点不动的假链接
  markNowPlayingLink($('pbArtist'), 'artist', t.artistIds?.[0]);
  markNowPlayingLink($('npArtist'), 'artist', t.artistIds?.[0]);
  markNowPlayingLink($('npAlbum'), 'album', t.albumId);
  updateFavButtons();
  updateHeroNow(t);
}

function paintTitlebar() {
  const node = $('titleNp');
  if (!node) return;
  const st = radio.activeStation();
  const t = player.current;
  if (st) node.textContent = t ? `${st.name} · ${t.name} — ${t.artist || '未知艺人'}` : `FM ${st.freq.toFixed(1)} ${st.name}`;
  else node.textContent = t ? `${t.name} — ${t.artist || '未知艺人'}` : '未在播放';
}

function syncRadioChrome() {
  const st = radio.activeStation();
  const chip = $('pbStation');
  const chipText = $('pbStationText');
  const chipCover = $('pbStationCover');
  if (chip && chipText) {
    chip.hidden = !st;
    if (st) {
      chipText.textContent = `FM ${st.freq.toFixed(1)} · ${st.name}`;
      if (chipCover) {
        const coverSrc = radio.stationCoverUrl(st);
        if (chipCover.getAttribute('src') !== coverSrc) chipCover.src = coverSrc;
      }
      chip.style.setProperty('--st-a', st.a);
      chip.style.setProperty('--st-b', st.b);
      chip.title = `打开电台 · ${st.name}`;
    }
  }
  const npStation = $('npStation');
  if (npStation) {
    npStation.hidden = !st;
    npStation.textContent = st ? `FM ${st.freq.toFixed(1)} · ${st.name}` : '';
    if (st) {
      npStation.style.setProperty('--st-a', st.a);
      npStation.style.setProperty('--st-b', st.b);
    }
  }
  document.body.classList.toggle('is-radio-mode', !!st);
  document.body.style.setProperty('--radio-a', st ? st.a : '');
  document.body.style.setProperty('--radio-b', st ? st.b : '');
  const nav = document.querySelector('.nav__item[data-route="radio"]');
  if (nav) nav.classList.toggle('is-live', !!st && radio.isRadioPlaying());
  radio.paintQuickPresets();
  paintTitlebar();
}

function markNowPlayingLink(node, kind, id) {
  if (!node) return;
  const on = !!id;
  node.classList.toggle('is-link', on);
  if (on) node.dataset.openKind = kind;
  else delete node.dataset.openKind;
  if (on) node.dataset.openId = String(id);
  else delete node.dataset.openId;
}

/* ---------------- 动态主题：封面即房间 ----------------
 * 借鉴 Coda：正在播放页从封面取色，背景随旋律流动。
 * 这里把同一组颜色写进 --pal-*，让侧栏高光、播放条、歌词页背景、
 * 标题栏徽标一起变色 —— 每首歌都有自己的房间。
 */
let paletteToken = 0;
async function applyDynamicTheme(t) {
  const token = ++paletteToken;
  if (!store.get('dynamicTheme') || !t) { clearPalette(); return; }
  // 无封面时用曲目名做种子渐变，仍有「换了首歌」的感觉
  if (!t.albumPic) {
    const seed = trackKey(t);
    const hue = hashHue(seed);
    applyPalette({
      primary: hslToRgbArr(hue, 0.5, 0.34),
      secondary: hslToRgbArr((hue + 22) % 360, 0.45, 0.16),
      hue,
    });
    return;
  }
  const pic = proxyUrl(t.albumPic);
  const pal = await paletteFor(pic);
  if (token !== paletteToken) return; // 期间又切歌了，旧结果直接丢弃
  applyPalette(pal);
}

function hashHue(str) {
  let h = 2166136261;
  for (const c of String(str)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 360;
}

function hslToRgbArr(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const seg = Math.floor(h / 60) % 6;
  const tbl = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][seg];
  return tbl.map((v) => Math.round((v + m) * 255));
}

// 歌词页背景：app=应用背景 / blur=封面模糊 / color=封面主色（设置页可切，立即生效）
// 「封面主色」直接消费动态主题写入的 --pal-*，与侧栏/播放条共用同一组颜色，
// 不再各自取一次色（既省一次解码，也不会出现「背景是一个色、按钮是另一个色」）。
function applyLyricBg(t) {
  const npBg = $('npBg');
  if (!npBg) return;
  const mode = store.get('lyricBg') || 'blur';
  npBg.dataset.mode = mode;
  npBg.style.background = '';
  npBg.style.backgroundImage = '';
  const seed = t ? trackKey(t) : 'guman';
  if (mode === 'app') return; // 应用背景：npBg 透明，露出应用底色
  if (mode === 'color') {
    // 动态主题开启时跟随 --pal-*；关闭时退回按曲目名生成的渐变
    if (store.get('dynamicTheme') && document.documentElement.dataset.palette === 'on') {
      npBg.style.background =
        'radial-gradient(120% 90% at 20% 15%, var(--pal-primary-soft), transparent 62%),' +
        'radial-gradient(90% 80% at 88% 92%, var(--pal-secondary-soft), transparent 60%)';
    } else {
      npBg.style.background = gradientText(seed);
    }
    return;
  }
  if (!t || !t.albumPic) { npBg.style.background = gradientText(seed); return; }
  npBg.style.backgroundImage = `url("${proxyUrl(t.albumPic)}")`;
}

function gradientText(seed) {
  // 与 ui.gradientFor 保持一致的封面渐变，用于浮层背景
  let h = 2166136261;
  for (const c of String(seed)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  h = h >>> 0;
  return `linear-gradient(135deg, hsl(${h % 360} 66% 46%), hsl(${(h * 7 + 130) % 360} 60% 28%))`;
}

function updateHeroNow(t) {
  const title = $('heroNowTitle');
  if (title) title.textContent = t ? t.name : '等待第一首歌';
  const artist = $('heroNowArtist');
  if (artist) artist.textContent = t ? (t.artist || '未知艺人') : '随机来一首，点亮声场';
}

/* 全屏封面环境光：把当前封面铺满窗口并重度模糊，作为所有页面的「房间底色」。
   先预载再换图，避免切歌瞬间背景闪白；无封面时退回按曲目名生成的渐变。 */
let backdropToken = 0;
function updateAppBackdrop(t) {
  const node = $('appBackdrop');
  if (!node) return;
  const token = ++backdropToken;
  const seed = t ? trackKey(t) : 'guman';
  const showFallback = () => {
    if (token !== backdropToken) return;
    node.style.backgroundImage = gradientText(seed);
    node.classList.add('is-ready');
  };
  if (!t || !t.albumPic) { showFallback(); return; }
  const url = proxyUrl(t.albumPic, 640);
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    if (token !== backdropToken) return;
    node.style.backgroundImage = `url("${url}")`;
    node.classList.add('is-ready');
  };
  img.onerror = showFallback;
  img.src = url;
}

function updateActiveRows() {
  const cur = player.current;
  document.querySelectorAll('.track').forEach((row) => {
    const same = cur
      && row.dataset.trackId === String(cur.id)
      && (!row.dataset.trackSource || row.dataset.trackSource === cur.source);
    row.classList.toggle('is-active', !!same);
  });
}

function updateFavButtons() {
  const on = !!(player.current && store.isFav(trackKey(player.current)));
  ['btnFav', 'npFav'].forEach((id) => {
    const btn = $(id);
    if (!btn) return;
    btn.classList.toggle('is-on', on);
    btn.innerHTML = '';
    btn.appendChild(icon(on ? 'heart-fill' : 'heart'));
    if (on) btn.querySelector('svg').style.fill = 'currentColor';
    btn.title = on ? '取消收藏' : '收藏';
  });
}

// 列表内每行的收藏心形与播放条保持同步
function syncFavRows() {
  document.querySelectorAll('.track__actions [data-fav-for]').forEach((btn) => {
    const on = store.isFav(btn.dataset.favFor);
    btn.classList.toggle('is-on', on);
    btn.innerHTML = '';
    btn.appendChild(icon(on ? 'heart-fill' : 'heart'));
    if (on) btn.querySelector('svg').style.fill = 'currentColor';
    btn.title = on ? '取消收藏' : '收藏';
  });
}

// 收藏/历史里的本地曲目只有仍在曲库清单中才可播放（文件被移动或删除后 url 已失效）
function playableList(list) {
  return (list || []).filter((t) => t.source !== 'local' || library.containsUrl(t.url));
}

/* ---------------- 歌词 ---------------- */
// 歌词显示语言：off 只看原文 / trans 只看译文 / both 双语对照
function lyricLangMode() {
  const v = store.get('lyricLang');
  return v === 'trans' || v === 'both' ? v : 'off';
}
// 译文目标语言跟随界面语言
function lyricTransTarget() {
  const l = currentLang();
  return l === 'en' ? 'en' : l === 'zh-TW' ? 'zh-TW' : 'zh';
}

function renderLyrics(lines) {
  const box = $('npLyrics');
  if (!box) return;
  box.innerHTML = '';
  lyricEls = [];
  lastLyricIdx = -1;
  if (!lines || !lines.length) {
    box.appendChild(el('div', { class: 'lyric-empty' }, [icon('lyric'), player.current?.source === 'local' ? '本地音乐暂无歌词' : '暂无歌词 · 请欣赏旋律']));
    return;
  }
  const mode = lyricLangMode();
  const hasTrans = lines.some((l) => l.trans);
  // 译文没有字符级时间轴，逐字高亮只对原文成立
  const karaoke = !!store.get('karaokeLyric') && mode !== 'trans';
  const dragSeek = !!store.get('lyricDragSeek');
  lines.forEach((l) => {
    const words = Array.isArray(l.words) ? l.words : [];
    const timed = karaoke && words.length > 0;
    const d = el('div', {
      class: 'lyric-line'
        + (karaoke ? ' is-karaoke' : '')
        + (timed ? ' has-timed-words' : '')
        + (dragSeek ? ' is-grabbable' : ''),
      title: dragSeek ? '上下拖拽调整播放进度' : '点击跳转',
    });
    d.__words = words;
    d.__timed = timed;
    const main = mode === 'trans' && l.trans ? l.trans : l.text;
    // 逐字歌词有真实时间轴时按词切 span（KRC/LRCX/YRC/QRC/TTML），
    // 否则退回按字拆分，用整行进度近似扫过。
    if (timed) {
      words.forEach((w) => {
        d.appendChild(el('span', { class: 'lyric-word', text: w.text }));
      });
    } else if (karaoke) {
      main.split('').forEach((ch) => {
        const s = el('span', { class: 'lyric-word', text: ch });
        d.appendChild(s);
      });
    } else {
      d.textContent = main;
    }
    if (mode === 'both' && l.trans && l.trans !== main) {
      d.appendChild(el('div', { class: 'lyric-line__trans', text: l.trans }));
    }
    // 只看译文时原文不再显示，罗马音注音也随之隐藏，避免读音和译文错位
    if (mode !== 'trans' && store.get('lyricRoman') && l.roman) {
      d.appendChild(el('div', { class: 'lyric-line__roman', text: l.roman }));
    }
    if (dragSeek) bindLyricDrag(d, l.time);
    else d.addEventListener('click', () => { player.seek(l.time + 0.02); });
    lyricEls.push(d);
    box.appendChild(d);
  });
  if (mode !== 'off' && !hasTrans) box.appendChild(translateAsk());
  updateLyric(player.audio.currentTime || 0);
}

// 网易云没给译文时，由用户点一下才去请求翻译服务（不自动产生外部调用）
function translateAsk() {
  const btn = el('button', { class: 'lyric-trans-ask', text: tr('翻译这首歌') });
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = tr('正在翻译…');
    try {
      const ok = await player.requestTranslation(lyricTransTarget());
      if (ok) { toast(tr('译文已就绪')); renderLyrics(player.lyricLines); }
      else { btn.disabled = false; btn.textContent = tr('翻译失败，点此重试'); toast(tr('未配置翻译服务或翻译失败')); }
    } catch (e) {
      btn.disabled = false;
      btn.textContent = tr('翻译失败，点此重试');
      toast(tr('翻译失败'));
    }
  });
  return btn;
}

// 拖拽歌词行调整播放进度：上下拖拽 → ±秒（每 40px ≈ 10 秒）
function bindLyricDrag(node, lineTime) {
  let startY = 0;
  let startTime = 0;
  let hint = null;
  node.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    node.classList.add('is-grabbing');
    try { node.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    startY = e.clientY;
    startTime = player.audio.currentTime || 0;
    hint = el('div', { class: 'lyric-line__drag-hint' });
    document.body.appendChild(hint);
    const move = (ev) => {
      const dy = ev.clientY - startY;
      const target = Math.max(0, Math.min(player.duration || 0, startTime + dy * 0.25));
      if (hint) {
        hint.textContent = fmtTime(target);
        hint.style.left = ev.clientX + 'px';
        hint.style.top = ev.clientY + 'px';
      }
    };
    const up = (ev) => {
      node.classList.remove('is-grabbing');
      const dy = (ev.clientY ?? startY) - startY;
      const target = Math.max(0, Math.min(player.duration || 0, startTime + dy * 0.25));
      player.seek(target);
      hint?.remove();
      hint = null;
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', up);
    };
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
  });
}

// 当前行的扫过进度（0..1）：有逐字时间轴按真实首尾词算，否则按行时长均分。
// 单独抽出来是因为氛围层每帧都要读一次，只算不写 DOM。
function lyricProgressAt(cur) {
  const lines = player.lyricLines;
  if (!lines || !lines.length || !lyricEls.length) return 0;
  const idx = activeLine(lines, cur);
  if (idx < 0) return 0;
  const node = lyricEls[idx];
  const timedWords = node?.__timed ? node.__words : null;
  return lineProgress(cur, lines[idx], timedWords);
}

function paintKaraoke(cur) {
  // 逐字擦除：有逐字时间轴时按真实词时间算进度（跳过间奏也不会抢拍），
  // 没有时间轴才退回整行均分。进度写进行内 --p，由 CSS 渐变裁字消费。
  const lines = player.lyricLines;
  if (store.get('karaokeLyric') && lines && lyricEls.length) {
    const idx = activeLine(lines, cur);
    if (idx < 0) return;
    const node = lyricEls[idx];
    if (!node) return;
    const timedWords = node?.__timed ? node.__words : null;
    const frac = lyricProgressAt(cur);
    if (timedWords && timedWords.length) {
      // 每个词按自己的时间轴点亮：字多的词占的扫过时间也长，跟唱不会错位
      const spans = node.querySelectorAll('.lyric-word');
      timedWords.forEach((w, i) => {
        const el2 = spans[i];
        if (!el2) return;
        const p = wordProgress(cur, w);
        el2.style.setProperty('--wp', p.toFixed(3));
        el2.classList.toggle('is-sung', p >= 0.999);
        el2.classList.toggle('is-current', p > 0 && p < 0.999);
      });
    }
    node.style.setProperty('--p', frac.toFixed(4));
    // 无逐字时间轴时仍用逐字 opacity 兜底；有真实时间轴则交给渐变扫光
    if (!timedWords) {
      const words = node?.querySelectorAll('.lyric-word') || [];
      const n = words.length;
      words.forEach((w, i) => {
        const t = Math.max(0, Math.min(1, frac * n - i));
        w.style.opacity = (0.42 + 0.58 * t).toFixed(3);
        w.classList.toggle('is-sung', t >= 0.5);
      });
    }
  }
}

function updateLyric(cur) {
  const lines = player.lyricLines;
  if (!lines || !lines.length || !lyricEls.length) return;
  const idx = activeLine(lines, cur);
  if (idx !== lastLyricIdx) {
    lastLyricIdx = idx;
    lyricEls.forEach((e, i) => {
      e.classList.toggle('is-active', i === idx);
      // 扫过进度只属于当前行，离开时归零，避免上一句整行残留高亮
      if (i !== idx) e.style.setProperty('--p', '0');
    });
  }
  paintKaraoke(cur);
  const active = lyricEls[idx];
  if (active && $('np').classList.contains('open')) {
    if (store.get('delayLyricScroll')) {
      // 延迟滚动：等 350ms 让用户先看到新行出现
      clearTimeout(active._scrollTimer);
      active._scrollTimer = setTimeout(() => {
        if (lyricEls[idx] === active) active.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 350);
    } else {
      active.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }
  pushDesktopLyric();
}

/* ---------------- 队列 ---------------- */
function renderQueue() {
  const list = $('queueList');
  updateQueueBadge();
  paintQueueNow();
  if (!list) return;
  list.innerHTML = '';
  if (!player.queue.length) {
    list.appendChild(emptyState({ iconName: 'queue', title: '队列是空的', desc: '播放歌曲或点击曲目行的＋加入队列。' }));
    return;
  }
  player.queue.forEach((t, i) => {
    const active = player.current
      && String(t.id) === String(player.current.id)
      && t.source === player.current.source;
    const removeBtn = el('button', { class: 'iconbtn', title: '移出队列', 'aria-label': '移出队列' }, [icon('trash')]);
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      player.removeFromQueue(i);
      toast('已从队列移除');
    });
    const row = el('div', {
      class: 'queue-row' + (active ? ' is-active' : ''),
      role: 'button', tabindex: '0',
      onclick: () => { player.playAt(i); },
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); player.playAt(i); } },
    }, [
      el('div', { class: 'queue-row__idx', text: String(i + 1).padStart(2, '0') }),
      el('div', { class: 'queue-row__main' }, [
        el('div', { class: 'queue-row__title', text: t.name }),
        el('div', { class: 'queue-row__artist', text: t.artist || '未知艺人' }),
      ]),
      el('div', { class: 'queue-row__actions' }, [removeBtn]),
    ]);
    list.appendChild(row);
  });
  applyLang(currentLang(), view);
}

function updateQueueBadge() {
  const badge = $('queueCount');
  if (!badge) return;
  const n = player.queue.length;
  badge.textContent = String(n);
  badge.classList.toggle('is-zero', n === 0);
}

// 队列头部的当前曲目 + 进度：队列面板打开时才有意义，关闭时不做无用写入
function paintQueueNow() {
  const box = $('queueNow');
  if (!box) return;
  const t = player.current;
  if (!t) { box.hidden = true; return; }
  box.hidden = false;
  box.classList.toggle('is-paused', player.audio.paused);
  const title = $('queueNowTitle');
  if (title) title.textContent = t.name + (t.artist ? ' · ' + t.artist : '');
  const fill = $('queueNowFill');
  if (fill) {
    const dur = player.duration || 0;
    const pct = dur ? Math.min(100, ((player.audio.currentTime || 0) / dur) * 100) : 0;
    fill.style.transform = `scaleX(${pct / 100})`;
  }
}

function openQueue() {
  queueOpen = true;
  if ($('np').classList.contains('open')) closeNp();
  $('queuePanel').classList.add('open');
  $('queuePanel').setAttribute('aria-hidden', 'false');
  $('queueBackdrop').classList.add('open');
  renderQueue();
}
function closeQueue() {
  queueOpen = false;
  $('queuePanel').classList.remove('open');
  $('queuePanel').setAttribute('aria-hidden', 'true');
  $('queueBackdrop').classList.remove('open');
}
function toggleQueue() { queueOpen ? closeQueue() : openQueue(); }

/* ---------------- 声场面板 ---------------- */
function eqLabel(name) {
  if (name === 'custom') return '自定义';
  return EQ_PRESET_LABELS[name] || name;
}

function buildEQ() {
  const eq = $('eq');
  eq.innerHTML = '';
  const gains = store.get('eqGains').slice();
  EQ_FREQS.forEach((f, i) => {
    const val = el('span', { class: 'eq__val', text: '0' });
    const rail = el('div', { class: 'eq__rail' });
    const fill = el('div', { class: 'eq__fill' });
    const thumb = el('div', { class: 'eq__thumb' });
    const input = el('input', {
      type: 'range', min: '-12', max: '12', step: '1', value: String(gains[i] || 0),
      'aria-label': `${f} Hz 增益`,
      oninput: (e) => {
        gains[i] = +e.target.value;
        paintEQBand(band, gains[i]);
        player.setEQ(gains);
        $('eqPresetName').textContent = '自定义';
        markPresetActive(null);
      },
      // 拖动过程只做实时生效，松手再落盘，避免每帧序列化整份 store
      onchange: () => store.set({ eqPreset: 'custom', eqGains: gains.slice() }),
    });
    const band = el('div', { class: 'eq__band' }, [
      el('div', { class: 'eq__slider' }, [rail, fill, thumb, input]),
      el('div', { class: 'eq__labels' }, [
        el('span', { class: 'eq__freq', text: f >= 1000 ? f / 1000 + 'k' : String(f) }),
        val,
      ]),
    ]);
    paintEQBand(band, gains[i] || 0);
    eq.appendChild(band);
  });
  const presetName = store.get('eqPreset') || 'flat';
  $('eqPresetName').textContent = eqLabel(presetName);
  const presets = $('eqPresets');
  presets.innerHTML = '';
  Object.keys(EQ_PRESETS).forEach((name) => {
    presets.appendChild(el('button', {
      class: 'eqp', text: eqLabel(name), 'data-preset': name,
      onclick: () => applyPreset(name),
    }));
  });
  markPresetActive(presetName === 'custom' ? null : presetName);
  player.setEQ(gains);
}

// 0 dB 在轨道正中：向上为正增益（填充向上生长），向下为负增益
function paintEQBand(band, gain) {
  const g = Math.max(-12, Math.min(12, Number(gain) || 0));
  const pct = ((12 - g) / 24) * 100;   // 滑块位置：0dB → 50%
  const fill = band.querySelector('.eq__fill');
  const thumb = band.querySelector('.eq__thumb');
  const val = band.querySelector('.eq__val');
  if (thumb) thumb.style.top = pct + '%';
  if (fill) {
    if (g >= 0) {
      fill.style.top = pct + '%';
      fill.style.height = (50 - pct) + '%';
    } else {
      fill.style.top = '50%';
      fill.style.height = (pct - 50) + '%';
    }
  }
  if (val) val.textContent = (g > 0 ? '+' : '') + g;
  band.classList.toggle('is-flat', g === 0);
  band.title = `${(g > 0 ? '+' : '') + g} dB`;
}

function applyPreset(name) {
  const gains = EQ_PRESETS[name].slice();
  store.set({ eqPreset: name, eqGains: gains.slice() });
  player.setEQ(gains);
  const inputs = $('eq').querySelectorAll('input');
  const bands = $('eq').querySelectorAll('.eq__band');
  gains.forEach((g, i) => {
    if (inputs[i]) inputs[i].value = String(g);
    if (bands[i]) paintEQBand(bands[i], g);
  });
  $('eqPresetName').textContent = eqLabel(name);
  markPresetActive(name);
}

function markPresetActive(name) {
  $('eqPresets').querySelectorAll('.eqp').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.preset === name);
  });
}

let sleepTimer = null;
let sleepDeadline = 0;
function paintSleepBar(ratio) {
  const bar = $('sleepBar');
  const fill = $('sleepBarFill');
  if (!bar || !fill) return;
  const on = ratio != null;
  bar.hidden = !on;
  if (on) fill.style.transform = `scaleX(${Math.max(0, Math.min(1, ratio))})`;
}
function resetSleepUI(status = '播放结束淡出关闭') {
  if (sleepTimer) { clearInterval(sleepTimer); sleepTimer = null; }
  $('sleepStatus').textContent = status;
  $('sleepBadge').textContent = '';
  $('sleepRow').querySelectorAll('.chip').forEach((x) => x.classList.toggle('is-active', x.dataset.min === '0'));
  paintSleepBar(null);
  $('sleepStatus').classList.remove('is-timed');
  if (store.get('sleepMin') !== 0) store.set({ sleepMin: 0 });
}

function applySleep(min) {
  player.setSleep(min);
  $('sleepRow').querySelectorAll('.chip').forEach((x) => x.classList.toggle('is-active', Number(x.dataset.min) === min));
  if (sleepTimer) { clearInterval(sleepTimer); sleepTimer = null; }
  if (min <= 0) {
    $('sleepBadge').textContent = '';
    $('sleepStatus').textContent = '播放结束淡出关闭';
    $('sleepStatus').classList.remove('is-timed');
    paintSleepBar(null);
    return;
  }
  sleepDeadline = Date.now() + min * 60000;
  const total = min * 60000;
  $('sleepStatus').classList.add('is-timed');
  const tick = () => {
    const remain = Math.max(0, sleepDeadline - Date.now());
    $('sleepBadge').textContent = 'ON';
    $('sleepStatus').textContent = `还剩 ${fmtTime(Math.ceil(remain / 1000))} · 到点淡出并暂停`;
    paintSleepBar(remain / total);
    if (remain <= 0 && sleepTimer) { clearInterval(sleepTimer); sleepTimer = null; }
  };
  tick();
  sleepTimer = setInterval(tick, 1000);
}

function setupStage() {
  buildEQ();
  updateStageLive(false);
  $('sleepRow').querySelectorAll('.chip').forEach((c) => {
    c.addEventListener('click', () => applySleep(Number(c.dataset.min)));
  });
  const savedSleep = Number(store.get('sleepMin') || 0);
  if (savedSleep > 0) applySleep(savedSleep); else resetSleepUI();

  const accent = store.get('accent') || 'iris';
  document.documentElement.setAttribute('data-accent', accent);
  $('accents').querySelectorAll('.swatch').forEach((s) => {
    s.classList.toggle('is-active', s.dataset.accent === accent);
    s.addEventListener('click', () => {
      store.set({ accent: s.dataset.accent });
      document.documentElement.setAttribute('data-accent', s.dataset.accent);
      $('accents').querySelectorAll('.swatch').forEach((x) => x.classList.toggle('is-active', x === s));
    });
  });

  const stageOpen = !!store.get('stageOpen');
  setStage(stageOpen, false);
  $('btnStage').addEventListener('click', () => setStage(!$('app').classList.contains('stage-open')));
  $('stageClose').addEventListener('click', () => setStage(false));
}

function setStage(open, persist = true) {
  $('app').classList.toggle('stage-open', open);
  document.body.classList.toggle('stage-open', open);
  $('stage').setAttribute('aria-hidden', open ? 'false' : 'true');
  $('btnStage').classList.toggle('is-active', open);
  // 频谱只在可见时跑：声场关闭后不再让画布空转
  if (viz) viz.setActive(open || $('np').classList.contains('open'));
  if (persist) store.set({ stageOpen: open });
}

// 声场状态：待机 / 播放中 / 已暂停。频谱停止时也保留画布，只压暗并浮出说明
function updateStageLive(playing) {
  const box = document.querySelector('.stage__viz');
  const badge = $('stageLive');
  const idle = $('stageIdle');
  if (!box || !badge || !idle) return;
  const hasTrack = !!player.current;
  const live = hasTrack && playing;
  const state = !hasTrack ? 'idle' : live ? 'live' : 'paused';
  box.classList.toggle('is-live', live);
  box.classList.toggle('is-idle', !live);
  badge.classList.toggle('is-live', live);
  badge.classList.toggle('is-paused', state === 'paused');
  $('stageLiveText').textContent = state === 'live' ? 'LIVE' : state === 'paused' ? '暂停' : '待机';
  idle.classList.toggle('is-hidden', live);
  $('stageIdleTitle').textContent = state === 'paused' ? '已暂停' : '静候声场';
  $('stageIdleText').textContent = state === 'paused'
    ? '继续播放，频谱会重新亮起'
    : '播放任意歌曲，频谱会在这里点亮';
}

/* ---------------- 播放条控件 ---------------- */
function applyShuffleUI() {
  const on = !!store.get('shuffle');
  $('btnShuffle').classList.toggle('is-on', on);
  $('btnShuffle').title = on ? '随机播放：开' : '随机播放：关';
  $('btnShuffle').setAttribute('aria-pressed', on ? 'true' : 'false');
}

function applyRepeatUI() {
  const mode = store.get('repeat') || 'all';
  $('btnRepeat').classList.toggle('is-on', mode !== 'none');
  setIcon($('btnRepeat'), mode === 'one' ? 'repeat-one' : 'repeat');
  $('btnRepeat').title = { all: '列表循环', one: '单曲循环', none: '顺序播放' }[mode];
  $('btnRepeat').setAttribute('aria-label', $('btnRepeat').title);
}

function cycleRepeat() {
  const order = ['all', 'one', 'none'];
  const cur = store.get('repeat');
  const next = order[(order.indexOf(cur) + 1) % 3];
  store.set({ repeat: next });
  applyRepeatUI();
  toast({ all: '列表循环', one: '单曲循环', none: '顺序播放' }[next]);
}

function updateVolumeUI(v = store.get('volume'), muted = store.get('muted')) {
  const vol = Math.max(0, Math.min(1, Number(v) || 0));
  const eff = muted ? 0 : vol;
  $('volFill').style.width = (eff * 100) + '%';
  $('volSlider').setAttribute('aria-valuenow', String(Math.round(eff * 100)));
  const name = muted || vol <= 0.001 ? 'volume-x' : vol < 0.45 ? 'volume-1' : 'volume';
  setIcon($('btnVol'), name);
  $('btnVol').title = muted ? '取消静音' : '静音';
}

function togglePlay() {
  if (!player.current) {
    if (player.queue.length) player.playAt(0);
    else toast('先选择一首歌曲');
    return;
  }
  player.toggle();
}

function toggleCurrentFav() {
  if (!player.current) return toast('先播放一首歌曲');
  const on = store.toggleFav(player.current);
  updateFavButtons();
  syncFavRows();
  toast(on ? '已收藏' : '已取消收藏');
}

function bindRange(node, onRatio, { keyboard = null } = {}) {
  if (!node) return;
  let dragging = false;
  const ratioFrom = (e) => {
    const r = node.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
  };
  const apply = (e) => onRatio(ratioFrom(e));
  node.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragging = true;
    node.classList.add('is-dragging');
    try { node.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    apply(e);
  });
  node.addEventListener('pointermove', (e) => { if (dragging) apply(e); });
  const end = () => { dragging = false; node.classList.remove('is-dragging'); };
  node.addEventListener('pointerup', end);
  node.addEventListener('pointercancel', end);
  node.addEventListener('lostpointercapture', end);
  node.addEventListener('keydown', (e) => {
    if (!keyboard) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); keyboard(1); }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); keyboard(-1); }
  });
}

function bindControls() {
  $('btnPlay').onclick = togglePlay;
  $('npPlay').onclick = togglePlay;
  $('btnNext').onclick = () => { if (!player.queue.length) return toast('播放队列为空'); player.next(); };
  $('npNext').onclick = $('btnNext').onclick;
  $('btnPrev').onclick = () => { if (!player.queue.length) return toast('播放队列为空'); player.prev(); };
  $('npPrev').onclick = $('btnPrev').onclick;

  $('btnShuffle').onclick = () => {
    const v = !store.get('shuffle');
    store.set({ shuffle: v });
    applyShuffleUI();
    toast(v ? '随机播放已开启' : '随机播放已关闭');
  };
  $('btnRepeat').onclick = cycleRepeat;

  bindRange($('seek'), (r) => player.seekRatio(r), { keyboard: (dir) => player.seek(player.audio.currentTime + dir * 5) });
  bindRange($('npSeek'), (r) => player.seekRatio(r), { keyboard: (dir) => player.seek(player.audio.currentTime + dir * 5) });
  bindRange($('volSlider'), (r) => player.setVolume(r), {
    keyboard: (dir) => player.setVolume(Math.max(0, Math.min(1, store.get('volume') + dir * 0.05))),
  });
  $('btnVol').onclick = () => player.toggleMute();

  $('btnFav').onclick = toggleCurrentFav;
  $('npFav').onclick = toggleCurrentFav;
  $('npDownload').onclick = () => {
    if (!player.current) return toast('先播放一首歌曲');
    if (!store.get('downloadEnabled')) return toast('下载功能已在设置 → 下载设置中关闭');
    downloadTrack(player.current);
  };

  $('btnLyric').onclick = openNp;
  $('npClose').onclick = closeNp;
  $('np').addEventListener('click', (e) => {
    if (e.target === $('np') || e.target.id === 'npBg') closeNp();
  });
  $('pbCover').onclick = openNp;

  $('btnQueue').onclick = toggleQueue;
  $('npQueue').onclick = openQueue;
  $('queueClose').onclick = closeQueue;
  $('queueBackdrop').onclick = closeQueue;
  $('queueClear').onclick = () => {
    if (!player.queue.length) return toast('队列已经是空的');
    player.clearQueue();
    toast('队列已清空');
    renderQueue();
    if (currentRoute === 'mine' && mineTab === 'queue') renderMine();
  };

  $('btnMini').onclick = toggleMini;
  $('btnMini2').onclick = toggleMini;
  $('pbMode').onclick = () => {
    const next = nextMode(store.get('listeningMode'));
    store.set({ listeningMode: next });
    window.dispatchEvent(new CustomEvent('guman:setting', { detail: { key: 'listeningMode', value: next } }));
    toast(`听歌模式：${resolveMode(next).label}`);
  };
  $('brandBtn').onclick = () => navigate('discover');
  $('titleNp').onclick = openNp;

  if (window.gm) {
    $('btnMin').onclick = () => window.gm.minimize();
    $('btnMax').onclick = async () => { await window.gm.maximize(); setTimeout(syncMaxIcon, 120); };
    $('btnClose').onclick = () => window.gm.close();
    $('titlebarDrag').addEventListener('dblclick', () => window.gm.maximize());
    window.gm.onControl?.((action) => {
      if (action === 'toggle') togglePlay();
      else if (action === 'next') player.next();
      else if (action === 'prev') player.prev();
    });
    window.gm.onMaxState?.((max) => setMaxIcon(max));
    syncMaxIcon();
  }

  document.querySelectorAll('.nav__item').forEach((b) => b.addEventListener('click', () => navigate(b.dataset.route)));
  document.querySelectorAll('.preset[data-station]').forEach((b) => b.addEventListener('click', () => radio.toggleStation(b.dataset.station)));
  $('radioAllBtn')?.addEventListener('click', () => navigate('radio'));
  $('pbStation')?.addEventListener('click', () => navigate('radio'));

  // 侧边栏账号：未登录时点击 = 打开扫码登录，已登录时点击 = 账号菜单
  const accountBtn = $('accountBtn');
  if (accountBtn) {
    accountBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const r = accountBtn.getBoundingClientRect();
      openAccountMenu(r.right + 8, r.top);
    });
  }
  // 账号菜单里的项目通过事件回传（account.js 不依赖 app.js，避免循环引用）
  window.addEventListener('guman:navigate', (e) => {
    const { name, param } = e.detail || {};
    if (name) navigate(name, param);
  });

  // 曲目行里的歌手 / 专辑链接通过事件回传（ui.js 不依赖 app.js，避免循环引用）
  window.addEventListener('guman:open', (e) => {
    const { kind, id } = e.detail || {};
    if (kind && id) navigate(kind, id);
  });

  // 播放条 / 正在播放页的歌手、专辑名：有 id 时（markNowPlayingLink 打的标记）可点回详情页
  ['pbArtist', 'npArtist', 'npAlbum'].forEach((idName) => {
    const node = $(idName);
    if (!node) return;
    node.addEventListener('click', (e) => {
      const kind = node.dataset.openKind;
      const id = node.dataset.openId;
      if (!kind || !id) return;
      e.stopPropagation();
      navigate(kind, id);
    });
  });

  // 拖拽文件时阻止浏览器打开
  ['dragover', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => {
    if (!e.target.closest?.('.dropzone')) e.preventDefault();
  }));

  // 首次交互时解锁 AudioContext
  const unlock = () => { if (player.ctx && player.ctx.state === 'suspended') player.ctx.resume(); };
  document.addEventListener('pointerdown', unlock, { passive: true });

  updateVolumeUI();
  applyShuffleUI();
  applyRepeatUI();
  updateQueueBadge();
}

async function syncMaxIcon() {
  if (!window.gm?.isMaximized) return;
  try { setMaxIcon(await window.gm.isMaximized()); } catch (_) { /* ignore */ }
}
function setMaxIcon(max) {
  setIcon($('btnMax'), max ? 'restore' : 'max');
  $('btnMax').title = max ? '还原' : '最大化';
  $('btnMax').setAttribute('aria-label', max ? '还原' : '最大化');
}

/* ---------------- 正在播放浮层 ---------------- */
function openNp() {
  if (!player.current) return toast('先播放一首歌曲');
  if (document.body.classList.contains('mini')) {
    toggleMini().then(() => setTimeout(openNp, 320));
    return;
  }
  closeQueue();
  $('np').classList.add('open');
  $('np').setAttribute('aria-hidden', 'false');
  if (viz) viz.setActive(true);
  lastLyricIdx = -1;
  updateLyric(player.audio.currentTime || 0);
  const active = lyricEls.find((e) => e.classList.contains('is-active'));
  if (active) requestAnimationFrame(() => active.scrollIntoView({ block: 'center' }));
  // 氛围层：正在播放页背景随声场能量柔和流动（Coda NowPlayingFluidBackground 思路）
  // 同一条 rAF 兼管逐字歌词进度：timeupdate 只有 4Hz，逐字扫光要跟唱必须按帧刷新
  startAmbient(
    $('npBg'),
    () => (viz && viz.energy ? viz.energy : 0),
    () => lyricProgressAt(player.audio.currentTime || 0),
    () => paintKaraoke(player.audio.currentTime || 0),
  );
}
function closeNp() {
  $('np').classList.remove('open');
  $('np').setAttribute('aria-hidden', 'true');
  stopAmbient();
  if (viz) viz.setActive($('app').classList.contains('stage-open'));
}

async function toggleMini() {
  closeNp();
  closeQueue();
  if (window.gm?.toggleMini) {
    try {
      const isMini = await window.gm.toggleMini();
      document.body.classList.toggle('mini', !!isMini);
      return;
    } catch (_) { /* fall through */ }
  }
  document.body.classList.toggle('mini');
}

/* ---------------- 快捷键 ---------------- */
function bindKeys() {
  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName || '';
    const typing = /INPUT|TEXTAREA|SELECT/.test(tag) || document.activeElement?.isContentEditable;
    const onSlider = document.activeElement?.getAttribute('role') === 'slider';
    const onButton = tag === 'BUTTON';

    if (e.key === 'Escape') {
      if ($('np').classList.contains('open')) { closeNp(); return; }
      if (queueOpen) { closeQueue(); return; }
      if (document.body.classList.contains('mini')) { toggleMini(); return; }
      if ($('app').classList.contains('stage-open')) { setStage(false); return; }
    }
    if (typing || onSlider) return;

    if (e.key === ' ' && !onButton) { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); player.seek(player.audio.currentTime + 5); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); player.seek(player.audio.currentTime - 5); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); player.setVolume(Math.min(1, store.get('volume') + 0.05)); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); player.setVolume(Math.max(0, store.get('volume') - 0.05)); }
    else if (e.key.toLowerCase() === 'l') openNp();
    else if (e.key.toLowerCase() === 'm') toggleMini();
    else if (e.key.toLowerCase() === 'q') toggleQueue();
    else if (e.key === '/') { e.preventDefault(); navigate('search'); }
  });
}

/* ---------------- 系统媒体键 ---------------- */
function bindMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const handlers = {
    play: () => { if (player.audio.paused) togglePlay(); },
    pause: () => player.audio.pause(),
    previoustrack: () => player.prev(),
    nexttrack: () => player.next(),
    seekbackward: () => player.seek(player.audio.currentTime - 10),
    seekforward: () => player.seek(player.audio.currentTime + 10),
    seekto: (d) => player.seek(d.seekTime),
  };
  Object.entries(handlers).forEach(([action, fn]) => {
    try { navigator.mediaSession.setActionHandler(action, fn); } catch (_) { /* unsupported */ }
  });
}

/* ---------------- 工具 ---------------- */
function revealIn() {
  const scope = document.getElementById('view') || document;
  const nodes = scope.querySelectorAll('.reveal');
  if (!nodes.length) return;
  // .reveal 本身默认可见，CSS keyframes 只负责视觉入场。
  // 同步补 .in 既能让关闭动画时立即显示，也避免下一帧被长任务拖住。
  nodes.forEach((e) => e.classList.add('in'));
}

/* 借鉴 Coda ContentCrossfade：把新节点淡入而不是硬切。
   可见性由 CSS 动画自动兜底，这里同步标记完成态即可。 */
function crossfadeIn(node) {
  node.classList.add('xfade', 'is-in');
  return node;
}

/* 借鉴 Coda 的 ScrollAwareHover：内容滚动时指针静止，会让每个从其下方掠过的卡片/行
   各自触发 hover 抬升、阴影、按钮浮现，造成一路闪烁。这里在滚动进行（含惯性停歇的
   短暂余量）期间给 <html> 加 is-scrolling，CSS 据此抑制这些逐元素 hover 效果；
   指针真正停下、滚动平息后再恢复。指针从未移动（触摸端）则不参与抑制。 */
function scrollAwareHover() {
  const html = document.documentElement;
  let lastX = -1;
  let lastY = -1;
  let timer = 0;
  window.addEventListener('pointermove', (e) => { lastX = e.clientX; lastY = e.clientY; }, { passive: true });
  document.addEventListener('scroll', () => {
    if (lastX < 0) return; // 触摸端无指针移动，不抑制，保持触屏正常高亮
    html.classList.add('is-scrolling');
    clearTimeout(timer);
    timer = setTimeout(() => html.classList.remove('is-scrolling'), 180);
  }, { passive: true, capture: true });
}

/* 借鉴 Coda GlassSurface spotlight：指针在播放栏上移动时，柔和聚光跟随指针照亮附近区域，
   指针离开后淡出。仅桌面端、动画开启时生效；触摸端与无障碍降级下不启用。 */
function playerbarSpotlight() {
  // 无障碍降级与用户关闭动画时不启用
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (document.documentElement.getAttribute('data-anim') === 'off') return;
  const bar = document.getElementById('playerbar');
  if (!bar) return;
  let timer = 0;
  let rect = bar.getBoundingClientRect();
  let raf = 0;
  let px = 0;
  let py = 0;
  const setSpot = (x, y, on) => {
    bar.style.setProperty('--spot-x', x + 'px');
    bar.style.setProperty('--spot-y', y + 'px');
    bar.classList.toggle('is-spotting', on);
  };
  const refreshRect = () => { rect = bar.getBoundingClientRect(); };
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(refreshRect);
    ro.observe(bar);
  }
  window.addEventListener('resize', refreshRect, { passive: true });
  bar.addEventListener('pointermove', (e) => {
    // 指针事件频率远高于屏幕刷新率，合并到一帧里写一次 CSS 变量
    px = e.clientX - rect.left;
    py = e.clientY - rect.top;
    if (!raf) {
      raf = requestAnimationFrame(() => {
        raf = 0;
        setSpot(px, py, true);
      });
    }
    clearTimeout(timer);
    timer = setTimeout(() => setSpot(-400, -400, false), 900);
  }, { passive: true });
  bar.addEventListener('pointerleave', () => {
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    raf = 0;
    setSpot(-400, -400, false);
  }, { passive: true });
}

/* ---------------- 设置应用 ----------------
 * 设置页（settings.js）改任意选项都会广播 guman:setting { key, value }，
 * 这里统一应用到 UI / 播放器 / 主进程，做到即时生效无需重启。 */
function applySetting(key, value) {
  switch (key) {
    case 'animations':
      document.documentElement.setAttribute('data-anim', value ? 'on' : 'off');
      break;
    case 'fontScale':
      document.documentElement.setAttribute('data-fontsize', value);
      break;
    case 'accent':
      document.documentElement.setAttribute('data-accent', value);
      break;
    case 'dynamicTheme':
      paletteEnabled(value);
      if (value && player.current) applyDynamicTheme(player.current);
      else { clearPalette(); applyLyricBg(player.current); }
      break;
    case 'lyricBg':
      applyLyricBg(player.current);
      break;
    case 'lyricAlign':
      if ($('npLyrics')) $('npLyrics').dataset.align = value;
      break;
    case 'scaleActiveLyric':
      if ($('npLyrics')) $('npLyrics').classList.toggle('is-scale', !!value);
      break;
    case 'karaokeLyric':
    case 'lyricDragSeek':
    case 'lyricRoman':
      if (player.lyricLines.length) renderLyrics(player.lyricLines);
      break;
    case 'lyricLang':
      if (player.lyricLines.length) renderLyrics(player.lyricLines);
      pushDesktopLyric();
      break;
    case 'showSourceTag':
      document.body.classList.toggle('no-srctag', !value);
      if (currentRoute) router(); // 重渲染当前列表，刷新来源标签
      break;
    case 'fxScene':
    case 'fxWidth':
    case 'fxReverb':
      player.applyFx(viz ? viz.energy : 0); // 音效链参数即时生效
      break;
    case 'listeningMode':
      // 模式只改 FX 参数与可视化表现，不重建 AudioContext、不打断播放
      player.applyFx(viz ? viz.energy : 0);
      paintModeBadge();
      break;
    case 'automix':
    case 'automixMinConfidence':
      // 关掉 AutoMix 或调整可信度阈值时，作废当前曲目的拍点计划
      player.cancelAutoMix();
      break;
    case 'crossfadeSec':
      if (!(Number(value) > 0)) player.cancelAutoMix();
      break;
    case 'downloadEnabled':
      if ($('npDownload')) $('npDownload').style.display = value ? '' : 'none';
      if (currentRoute) router();
      break;
    case 'desktopLyric':
      if (value) { window.gm?.lyricOpen?.().then(() => pushDesktopLyric()); }
      else window.gm?.lyricClose?.();
      break;
    case 'dLyricColors':
    case 'dLyricAlign':
    case 'dLyricBold':
    case 'dLyricSize':
    case 'dLyricLocked':
      pushDesktopLyricSettings();
      break;
    case 'preventSleep':
      if (!value) window.gm?.preventSleep?.(false);
      else if (!player.audio.paused) window.gm?.preventSleep?.(true);
      break;
    case 'taskbarProgress':
      if (!value) window.gm?.taskbarProgress?.(-1);
      else if (player.current) updateTaskbarProgress(player.audio.currentTime, player.duration);
      break;
    case 'windowSize':
      window.gm?.setWindowSize?.(value);
      break;
    case 'lang':
      applyLang(value);
      // 设置页由 SettingsView 一次性构建，新节点没走 revealIn() 会停在 opacity:0 看起来像整页空白
      if (currentRoute === 'settings') renderSettings();
      break;
    default:
      break;
  }
}

function applyAllSettings() {
  document.documentElement.setAttribute('data-anim', store.get('animations') ? 'on' : 'off');
  document.documentElement.setAttribute('data-fontsize', store.get('fontScale') || 'md');
  document.documentElement.setAttribute('data-accent', store.get('accent') || 'iris');
  paletteEnabled(store.get('dynamicTheme') !== false);
  document.body.classList.toggle('no-srctag', !store.get('showSourceTag'));
  if ($('npLyrics')) {
    $('npLyrics').dataset.align = store.get('lyricAlign') || 'center';
    $('npLyrics').classList.toggle('is-scale', store.get('scaleActiveLyric') !== false);
  }
  if ($('npDownload')) $('npDownload').style.display = store.get('downloadEnabled') ? '' : 'none';
  // 窗口尺寸预设：启动时应用（仅 Electron 环境）
  if (window.gm?.setWindowSize) window.gm.setWindowSize(store.get('windowSize') || 'md');
}

window.addEventListener('guman:setting', (e) => applySetting(e.detail?.key, e.detail?.value));

/* ---------- 任务栏进度 ---------- */
function updateTaskbarProgress(cur, dur) {
  if (!store.get('taskbarProgress') || !window.gm?.taskbarProgress) return;
  if (!dur || !isFinite(dur) || !player.current) { window.gm.taskbarProgress(-1); return; }
  window.gm.taskbarProgress(Math.max(0, Math.min(1, cur / dur)));
}

/* ---------- 桌面歌词 ---------- */
function pushDesktopLyricSettings() {
  if (!store.get('desktopLyric')) return;
  // 歌词窗口与主窗口同源共享 localStorage，设置变更后推一次当前行使样式生效
  pushDesktopLyric();
}
function pushDesktopLyric() {
  if (!store.get('desktopLyric') || !window.gm?.lyricUpdate) return;
  const lines = player.lyricLines;
  let text = '';
  let sub = '';
  if (player.current) text = player.current.name + ' — ' + (player.current.artist || '');
  if (lines.length) {
    const mode = lyricLangMode();
    const idx = activeLine(lines, player.audio.currentTime || 0);
    const cur = idx >= 0 ? lines[idx] : null;
    if (cur) { text = (mode === 'trans' && cur.trans) ? cur.trans : (cur.text || text); }
    if (cur && mode === 'both' && cur.trans) sub = cur.trans;
    else {
      const next = lines[idx + 1];
      if (next) sub = next.text || '';
    }
  }
  window.gm.lyricUpdate({ text, sub });
}

/* ---------- 下载 ---------- */
// 托管下载：交给你后端落盘（音频 + 歌词 + 封面）并登记进本地曲库，断网也能播。
// 渲染层只负责三件事：解析出播放用的候选地址交给后端、轮询进度、把结果画出来。
const downloadedSet = new Set();
const dlKey = (t) => `${t.platform || 'wy'}:${t.id || t.platformId || ''}`;
// 交给后端的歌词要落回 LRC 时间轴，否则下载后只剩一堆纯文本行
const lrcStamp = (sec) => `${String(Math.floor((sec || 0) / 60)).padStart(2, '0')}:${String(Math.floor((sec || 0) % 60)).padStart(2, '0')}.${String(Math.round(((sec || 0) % 1) * 100)).padStart(2, '0')}`;
let dlPanel = null;
let dlTimer = null;
let dlHideTimer = null;
// 只有本次会话里真正跟进过的任务才上浮层。历史下载记录在每次启动时都会被 list() 带回来，
// 若照单全收，右下角会常驻一块浮层挡住页面内容（设置页分组、下载清单都点不到）。
const dlSeen = new Set();

function ensureDlPanel() {
  if (dlPanel && document.body.contains(dlPanel)) return dlPanel;
  dlPanel = el('div', { class: 'dlpanel', role: 'status', 'aria-live': 'polite' });
  document.body.appendChild(dlPanel);
  return dlPanel;
}

/** 收起浮层并把已结束的任务移出「本次会话」，避免下一次刷新又把它弹回来 */
function hideDlPanel() {
  if (dlHideTimer) { clearTimeout(dlHideTimer); dlHideTimer = null; }
  if (!dlPanel) return;
  dlPanel.hidden = true;
  dlSeen.clear();
}

async function refreshDownloaded() {
  try {
    const d = await api.downloadList();
    downloadedSet.clear();
    (d.items || []).forEach((it) => downloadedSet.add(it.key || ''));
    applyDownloadTasks(d.tasks || []);
    return d;
  } catch (_) { return null; }
}

/** 任务态写进面板；全部结束时顺带刷新「已下载」标记 */
function applyDownloadTasks(tasks) {
  const panel = ensureDlPanel();
  const all = tasks || [];
  all.filter((t) => t.state === 'queued' || t.state === 'downloading').forEach((t) => dlSeen.add(t.id));
  const active = all.filter((t) => (t.state === 'queued' || t.state === 'downloading') && dlSeen.has(t.id));
  const recent = all
    .filter((t) => t.state !== 'queued' && t.state !== 'downloading' && dlSeen.has(t.id))
    .slice(0, 3);
  if (!active.length && !recent.length) { panel.hidden = true; return; }
  if (dlHideTimer) { clearTimeout(dlHideTimer); dlHideTimer = null; }
  panel.hidden = false;
  panel.innerHTML = '';
  panel.appendChild(el('div', { class: 'dlpanel__head' }, [
    el('span', { text: active.length ? tr(`正在下载 ${active.length} 首`) : tr('下载完成') }),
    el('button', {
      class: 'dlpanel__close', type: 'button', 'aria-label': tr('关闭'), title: tr('关闭'),
      onclick: () => hideDlPanel(),
    }, '×'),
  ]));
  all.slice(0, 6).forEach((t) => {
    const ratio = t.total ? Math.min(1, t.received / t.total) : 0;
    const row = el('div', { class: `dlrow is-${t.state}` }, [
      el('div', { class: 'dlrow__main' }, [
        el('span', { class: 'dlrow__name', text: t.name }),
        el('span', { class: 'dlrow__state', text: dlStateText(t) }),
      ]),
      el('div', { class: 'dlrow__bar' }, [el('i', { style: `width:${Math.round(ratio * 100)}%` })]),
    ]);
    if (t.state === 'downloading' || t.state === 'queued') {
      row.appendChild(el('button', {
        class: 'dlrow__cancel', type: 'button', title: tr('取消'), onclick: () => api.downloadCancel(t.id).catch(() => {}),
      }, tr('取消')));
    }
    panel.appendChild(row);
  });
  // 全部完成后留 6 秒给人看清结果，然后自己收起，不长期占着右下角
  if (!active.length) dlHideTimer = setTimeout(hideDlPanel, 6000);
}

function dlStateText(t) {
  const mb = (n) => (n / 1048576).toFixed(1);
  if (t.state === 'downloading') return t.total ? `${Math.round((t.received / t.total) * 100)}% · ${mb(t.received)}/${mb(t.total)} MB` : `${mb(t.received)} MB`;
  if (t.state === 'queued') return tr('排队中');
  if (t.state === 'done') return t.exists ? tr('已在下载目录') : tr('已保存到本地，可离线播放');
  if (t.state === 'canceled') return tr('已取消');
  return t.error || tr('下载失败');
}

function pollDownloadTasks() {
  if (dlTimer) return;
  dlTimer = setInterval(async () => {
    const d = await api.downloadList().catch(() => null);
    if (!d) { clearInterval(dlTimer); dlTimer = null; return; }
    applyDownloadTasks(d.tasks || []);
    const active = (d.tasks || []).some((t) => t.state === 'queued' || t.state === 'downloading');
    if (!active) {
      clearInterval(dlTimer);
      dlTimer = null;
      await refreshDownloaded();
      // 下载完的歌已进本地曲库：清单要强制回源，列表里的「本地」标记也要跟着变
      await library.reload().catch(() => {});
      window.dispatchEvent(new CustomEvent('guman:librarychange'));
      if (currentRoute === 'mine') renderMine();
    }
  }, 700);
}

async function downloadTrack(track, { overwrite = false } = {}) {
  if (!track) return;
  if (!store.get('downloadEnabled')) return toast(tr('下载功能已在设置 → 下载设置中关闭'), 3000, 'error');
  if (track.source === 'local') return toast(tr('这首已经在本地了'), 2600);
  let url = '';
  try {
    // 用播放器正在走的那条链（带缓存，命中时几乎瞬时），不重复解析一次
    url = await player._resolveUrl(track, player._token, { quiet: true });
  } catch (e) {
    return toast(tr('下载失败：') + (e.message || tr('无法获取该歌曲的下载地址')), 5000, 'error');
  }
  if (!url) return toast(tr('无法获取该歌曲的下载地址'), 3500, 'error');
  toast(tr('已加入下载队列'), 1600);
  try {
    const started = await api.downloadStart({
      quality: store.get('sourceQuality') === 'flac' ? 'flac' : (store.get('sourceQuality') || '320'),
      overwrite,
      // 歌词文本随曲目一起交给后端：后端取不到歌词时（离线示例/无音源）仍有这一份可落
      track: {
        id: track.id,
        name: track.name,
        artist: track.artist,
        album: track.album || '',
        duration: track.duration || 0,
        platform: track.platform || 'wy',
        musicInfo: track.musicInfo || null,
        albumPic: track.albumPic || '',
        lyricText: (player.current && trackKey(player.current) === trackKey(track) && player.lyricLines.length)
          ? player.lyricLines.map((l) => `[${lrcStamp(l.time)}]${l.text}`).join('\n') : '',
      },
      candidates: [url],
    });
    // 后端可能在第一次轮询前就跑完：先登记任务 id，浮层才能显示「已完成」而不是直接消失
    if (started?.id) dlSeen.add(started.id);
    pollDownloadTasks();
    await api.downloadList().then((d) => applyDownloadTasks(d.tasks || [])).catch(() => {});
  } catch (e) {
    toast(tr('下载失败：') + (e.message || tr('服务器拒绝了下载请求')), 5000, 'error');
  }
}

/* ---------- 启动 ---------------- */
// 模式徽标：NCM 子进程探测最多需要 90s，启动时查一次会永远停在"离线示例"，
// 因此短轮询刷新，探测完成后自动变为"在线曲库"（绿点）。
let lastOnline = null;
let modeTicks = 0;
async function refreshMode() {
  const m = await api.mode().catch(() => null);
  const badge = $('apiMode');
  if (!badge || !m) return;
  badge.textContent = m.online ? '在线曲库' : '离线示例';
  badge.classList.toggle('is-online', !!m.online);
  badge.title = m.online ? '已连接网易云曲库' : '网易云接口暂不可达，使用内置示例曲库';
  // 上游从不可达变为可达时，账号登录态与「能否登录」都要跟着刷新
  if (lastOnline !== m.online) {
    lastOnline = m.online;
    // 首屏由 boot() 统一取一次账号，这里不再重复请求
    if (appReady) refreshAccount();
  }
  // 平台健康借这条已经在跑的轮询顺带刷新，不另开定时器（3s × 10 = 30s）
  if (++modeTicks % 10 === 0) refreshHealth();
}

/* ---------------- 音源更新提醒 ---------------- */
// 音源脚本可通过 lx.send('updateAlert', { log, updateUrl }) 提示更新。
// 每次运行只生效一次（服务端已保证），前端再按 key 记一份「不再提示」。
const ALERT_IGNORED_KEY = 'guman.alertIgnored';

function alertIgnored() {
  try {
    const v = JSON.parse(localStorage.getItem(ALERT_IGNORED_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

function ignoreAlertKey(key) {
  if (!key) return;
  const list = alertIgnored();
  if (list.includes(key)) return;
  list.push(key);
  try { localStorage.setItem(ALERT_IGNORED_KEY, JSON.stringify(list.slice(-50))); } catch { /* 配额满时忽略 */ }
}

function dismissAlertDock() {
  const dock = $('alertDock');
  if (dock) { dock.remove(); }
  document.body.classList.remove('has-alertdock');
}

async function showUpdateAlerts() {
  let list = [];
  try {
    const r = await api.sources();
    list = (r.list || []).filter((s) => s.updateAlert && s.updateAlert.log);
  } catch { return; }
  if (!list.length) return;

  const ignored = alertIgnored();
  const show = list.filter((s) => !s.updateAlertKey || !ignored.includes(s.updateAlertKey));
  if (!show.length) return;

  dismissAlertDock();
  const dock = el('div', { class: 'alertdock', id: 'alertDock', role: 'status' });
  show.slice(0, 3).forEach((s) => {
    const card = el('div', { class: 'alertcard' });
    card.appendChild(el('div', { class: 'alertcard__icon', 'aria-hidden': 'true' }, [icon('cloud')]));
    card.appendChild(el('div', { class: 'alertcard__main' }, [
      el('div', { class: 'alertcard__title', text: `${s.name} 有更新` }),
      el('div', { class: 'alertcard__body', text: s.updateAlert.log }),
    ]));

    const foot = el('div', { class: 'alertcard__foot' });
    const url = s.updateAlert.updateUrl || s.homepage || '';
    if (/^https?:\/\//i.test(url)) {
      foot.appendChild(el('a', {
        class: 'btn btn--small', href: url, target: '_blank', rel: 'noopener noreferrer',
      }, [icon('link'), '前往更新']));
    }
    foot.appendChild(el('button', {
      class: 'btn btn--small btn--ghost',
      type: 'button',
      onclick: () => { location.hash = '#/settings'; dismissAlertDock(); },
    }, '音源设置'));
    card.appendChild(foot);

    const close = el('button', {
      class: 'btn btn--icon btn--ghost alertcard__close',
      type: 'button',
      title: '关闭',
      'aria-label': `关闭 ${s.name} 的更新提示`,
    }, [icon('close')]);
    close.addEventListener('click', () => {
      if (s.updateAlertKey) ignoreAlertKey(s.updateAlertKey);
      card.remove();
      if (!dock.children.length) dismissAlertDock();
    });
    card.appendChild(close);
    dock.appendChild(card);
  });
  document.body.appendChild(dock);
  document.body.classList.add('has-alertdock');
}

async function boot() {
  hydrateIcons();
  paintModeBadge();
  initScrollMemory();

  await refreshMode();
  setInterval(refreshMode, 3000);
  // 先恢复本地曲库清单，否则收藏/历史里的本地曲目会在首屏被误判为已失效
  await library.load();
  // 「已下载」标记与平台健康横幅先取一帧数据，否则首屏菜单/横幅会慢半拍
  refreshDownloaded().catch(() => {});
  document.title = '孤男音乐 · 桌面声场';

  // 初始封面：没有播放内容时也保持视觉完整
  setCover($('pbCover'), 'guman', '');
  setCover($('npCover'), 'guman', '');
  applyLyricBg(null);
  updateAppBackdrop(player.current);

  applyAllSettings();
  // 设置页切换歌词背景后立即生效
  window.addEventListener('guman:lyricbgchange', () => applyLyricBg(player.current));
  // 桌面歌词窗口被用户关闭 → 同步设置开关
  window.gm?.onLyricClosedByUser?.(() => {
    store.set({ desktopLyric: false });
    if (settingsView) settingsView.load?.();
  });
  // 设置页下载清单里的「播放」：按曲库 id 找回本地曲目直接播
  window.addEventListener('guman:playlibrary', async (e) => {
    const id = String((e.detail || {}).id || '');
    if (!id) return;
    await library.reload();
    const t = library.find(id);
    if (!t) return toast(tr('这个文件已经不在本地曲库里了'), 3500, 'error');
    player.playTrack(t, [t], 0);
  });
  // 桌面歌词点击跳转
  window.gm?.onSeek?.((t) => {
    if (typeof t === 'number' && t >= 0) player.seek(t);
  });

  setupStage();
  radio.initRadio({ player });
  window.addEventListener('guman:radiochange', syncRadioChrome);
  window.addEventListener('guman:playmodechange', () => { applyShuffleUI(); applyRepeatUI(); });
  bindControls();
  syncRadioChrome();
  scrollAwareHover();
  playerbarSpotlight();
  bindKeys();
  bindMediaSession();
  renderQueue();
  updateFavButtons();
  updateVolumeUI(store.get('volume'), store.get('muted'));
  window.addEventListener('guman:favchange', () => { updateFavButtons(); syncFavRows(); });
  // 登录/退出后重画首屏：每日推荐的数据源与侧栏文案都依赖登录态
  window.addEventListener('guman:accountchange', () => {
    paintAccount();
    localStorage.removeItem(DAILY_KEY);
    if (!appReady) return;
    if (currentRoute === 'discover') renderDiscover(routeToken);
    if (currentRoute === 'mine' && mineTab === 'pin') renderMine();
  });

  // 可视化（分析器在首次播放时创建）
  player.on('trackchange', () => {
    if (player.analyser && !viz) {
      viz = createVisualizer($('viz'), player.analyser, {
        getPulse: listeningPulse,
        getGlow: listeningGlow,
      });
      viz.start();
      viz.setActive($('app').classList.contains('stage-open') || $('np').classList.contains('open'));
    }
    player.applyFx(viz ? viz.energy : 0);
  });

  // 桌面歌词：设置开启时随启动打开
  if (store.get('desktopLyric')) {
    window.gm?.lyricOpen?.().then(() => pushDesktopLyric()).catch(() => {});
  }

  // 启动自动播放：接着播放上次的歌曲（记住播放进度开启时恢复到原位置）
  if (store.get('autoPlay')) {
    const last = store.getLastTrack();
    if (last && last.source !== 'local') {
      setTimeout(() => player.playTrack(last, [last], 0), 600);
    }
  }

  if (!location.hash) history.replaceState(null, '', '#/discover');
  // 登录态与平台健康决定首屏数据源：先全部取回来，再一次性渲染，
  // 避免「先画游客视图 → 事件回来又整页重画」造成首屏卡顿。
  await Promise.all([
    refreshAccount().catch(() => {}),
    refreshHealth().catch(() => {}),
  ]);
  appReady = true;
  await router();
  // 音源更新提醒放在最后：不阻塞首屏，且此时音源脚本已初始化完成
  setTimeout(() => { showUpdateAlerts().catch(() => {}); }, 1200);
}

// 列表滚动位置记忆（列表设置 → 记住播放列表滚动位置）
const SCROLL_KEY = 'guman.scroll.v1';
let scrollMemory = {};
let scrollRouteKey = '';
let scrollY = 0;
let scrollRaf = 0;
let scrollWriteTimer = 0;
let scrollRestoring = false;
let scrollPrimed = false;
let scrollRestoreToken = 0;

function scrollMemoryKey() {
  const h = location.hash.replace(/^#\/?/, '') || 'discover';
  return h;
}

function flushScrollMemory() {
  try { sessionStorage.setItem(SCROLL_KEY, JSON.stringify(scrollMemory)); } catch (_) { /* ignore */ }
}

function scheduleScrollWrite() {
  if (scrollWriteTimer) return;
  // 滚动过程中只更新内存，停止滚动后再落盘，避免每次滚动都做序列化
  scrollWriteTimer = setTimeout(() => {
    scrollWriteTimer = 0;
    flushScrollMemory();
  }, 180);
}

function initScrollMemory() {
  try { scrollMemory = JSON.parse(sessionStorage.getItem(SCROLL_KEY) || '{}') || {}; } catch (_) { scrollMemory = {}; }
  // passive 监听 + rAF 采样：切页时不再同步读取 scrollTop 触发强制布局
  view.addEventListener('scroll', () => {
    // scrollRouteKey 为空表示正在切页渲染，此时的滚动都是容器被清空引起的
    if (scrollRestoring || !scrollRouteKey || !store.get('rememberScroll') || scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      if (scrollRestoring || !scrollRouteKey) return;
      scrollY = view.scrollTop;
      scrollMemory[scrollRouteKey] = scrollY;
      scheduleScrollWrite();
    });
  }, { passive: true });
}

// 路由开始：把当前滚动位置记到「旧路由」名下并冻结采样。
// 渲染会清空容器触发 scroll=0，不冻结就会把旧位置覆盖成 0。
function beginRouteScroll() {
  scrollRestoreToken += 1; // 作废上一轮还没执行的恢复
  if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
  if (!scrollPrimed) {
    // 首屏还没有可记忆的位置，交给 finishRouteScroll 恢复上次退出时的位置
    scrollPrimed = true;
    scrollRouteKey = '';
    view.scrollTop = 0;
    return;
  }
  if (store.get('rememberScroll') && scrollRouteKey) {
    // 正常情况下用 rAF 采样到的位置，避免同步读 scrollTop 触发整页重排；
    // 只有滚动采样还没落地（同一帧内滚动后立刻切页）才补读一次。
    if (scrollRaf) {
      cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
      scrollY = view.scrollTop;
    }
    scrollMemory[scrollRouteKey] = scrollY;
    flushScrollMemory();
  }
  scrollRouteKey = '';
  scrollY = 0;
  // 同一任务里「清空 + 重建」不会让容器真正塌陷，旧滚动位置会残留；
  // 统一回到顶部，再由 finishRouteScroll 恢复目标路由记住的位置。
  view.scrollTop = 0;
}

// 路由渲染完成：绑定新路由的 key，并在下一帧恢复它上次的位置
function finishRouteScroll(token) {
  if (token !== routeToken) return; // 已有更新的路由接管，交给它恢复
  const restoreToken = ++scrollRestoreToken;
  scrollRestoring = false;
  if (!store.get('rememberScroll')) {
    scrollRouteKey = '';
    return;
  }
  const key = scrollMemoryKey();
  scrollRouteKey = key;
  const y = scrollMemory[key];
  if (typeof y !== 'number' || y <= 0) {
    scrollY = 0;
    return;
  }
  scrollRestoring = true;
  requestAnimationFrame(() => {
    if (restoreToken !== scrollRestoreToken) return;
    view.scrollTop = y;
    scrollY = y;
    // scroll 事件在本次渲染更新里派发，等它结束后再恢复采样
    setTimeout(() => {
      if (restoreToken === scrollRestoreToken) scrollRestoring = false;
    }, 0);
  });
}
boot();

// 调试/自动化测试钩子（控制台与 Playwright 可用）
// 调试钩子：仅开发模式（npm start / GUMAN_DEBUG=1）或无 Electron 的浏览器测试环境暴露；
// 生产打包后 window.gm.devMode === false，player/store/api 句柄不再挂到 window 上。
if (!window.gm || window.gm.devMode) window.__guman = { player, store, api, radio };
