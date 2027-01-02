// 电台中心：主题频率、连续收听、收藏 / 历史与“私人漫游” FM
import { api, normalizeTrack } from './api.js';
import { store } from './store.js';
import { applyLang, currentLang, tr } from './i18n.js';
import {
  el, icon, setIcon, toast, renderTrackList, skeletonRows, emptyState, markAnimated, trackKey,
} from './ui.js';

const LS_KEY = 'guman.radio.v1';
const TRACK_TTL = 5 * 60 * 1000;
const TRACK_LIMIT = 40;
const PREVIEW_LIMIT = 15;

export const RADIO_CATS = ['全部', '情绪', '场景', '风格', '我的收藏'];

export const STATIONS = [
  {
    id: 'heal', name: '治愈频率', freq: 98.6, category: '情绪',
    tagline: '把世界调小声一点', desc: '温柔的人声与轻缓旋律，留给需要喘口气的时刻。',
    host: '晚安电台', listeners: '2.4 万', icon: 'heartbeat',
    a: '#5eead4', b: '#0284c7', queries: ['治愈', '温柔', '慢慢喜欢你'],
  },
  {
    id: 'night', name: '深夜电波', freq: 92.4, category: '情绪',
    tagline: '失眠的人，这里有人陪', desc: '夜曲、慢歌与低频鼓点，陪你熬过凌晨三点。',
    host: '零点之后', listeners: '1.8 万', icon: 'moon',
    a: '#818cf8', b: '#312e81', queries: ['夜曲', '深夜', '晚安'],
  },
  {
    id: 'rock', name: '摇滚现场', freq: 106.8, category: '情绪',
    tagline: '把音量推到失真', desc: '鼓点、吉他与人声嘶吼，通勤路上的第一针肾上腺素。',
    host: '失真俱乐部', listeners: '1.1 万', icon: 'flame',
    a: '#fb7185', b: '#be123c', queries: ['摇滚', '海阔天空', '光辉岁月'],
  },
  {
    id: 'personal', name: '私人漫游', freq: 99.9, category: '情绪',
    tagline: '只放你此刻想听的歌', desc: '基于网易云私人 FM；未登录时自动退回到编辑精选。',
    host: '为你定制', listeners: '3.2 万', icon: 'spark', personal: true,
    a: '#c084fc', b: '#7c3aed', queries: ['每日推荐', '晴天', '少年'],
  },
  {
    id: 'commute', name: '通勤回血', freq: 104.2, category: '场景',
    tagline: '地铁到公司的十五分钟', desc: '明亮、有推进感的旋律，让早晨不再昏沉。',
    host: '早高峰计划', listeners: '2.9 万', icon: 'road',
    a: '#fbbf24', b: '#ea580c', queries: ['通勤', '晴天', '少年'],
  },
  {
    id: 'folk', name: '民谣散步', freq: 90.1, category: '场景',
    tagline: '背着吉他去吹晚风', desc: '木吉他、口琴与故事感，适合一个人慢慢走。',
    host: '晚风收集者', listeners: '9,600', icon: 'sun',
    a: '#86efac', b: '#15803d', queries: ['民谣', '南方姑娘', '成都'],
  },
  {
    id: 'jazz', name: '爵士小馆', freq: 96.2, category: '场景',
    tagline: '慢一点，再慢一点', desc: '松弛的切分与暖色灯光，把夜晚拉得很长。',
    host: '午夜蓝调', listeners: '6,400', icon: 'disc',
    a: '#fcd34d', b: '#92400e', queries: ['爵士', '月光边境', '余温'],
  },
  {
    id: 'cafe', name: '咖啡午后', freq: 94.7, category: '场景',
    tagline: '一杯拿铁，一段不被打扰的时间', desc: '不抢注意力的背景声，适合阅读与专注。',
    host: '慢生活频道', listeners: '8,100', icon: 'clock',
    a: '#fdba74', b: '#9a3412', queries: ['咖啡', '午后', '遇见'],
  },
  {
    id: 'chinese', name: '华语时光', freq: 88.8, category: '风格',
    tagline: '从晴天听到后来', desc: '一整个青春的华语金曲，随机循环也不腻。',
    host: '金曲留声机', listeners: '3.6 万', icon: 'mic',
    a: '#f9a8d4', b: '#be185d', queries: ['华语', '后来', '遇见'],
  },
  {
    id: 'light', name: '轻音漫游', freq: 95.5, category: '风格',
    tagline: '把耳机变成一片海', desc: '钢琴、弦乐与氛围电子，不打扰思绪。',
    host: '无人岛屿', listeners: '1.5 万', icon: 'stage',
    a: '#67e8f9', b: '#0e7490', queries: ['轻音乐', '海岸线', '宁静'],
  },
  {
    id: 'western', name: '欧美潮流', freq: 101.7, category: '风格',
    tagline: '今天的热单都在这里', desc: 'R&B、流行与说唱，接住每一次节奏落点。',
    host: 'Billboard 速递', listeners: '1.9 万', icon: 'activity',
    a: '#a78bfa', b: '#4c1d95', queries: ['欧美', 'R&B', '开口沦陷'],
  },
  {
    id: 'anime', name: '日语次元', freq: 97.3, category: '风格',
    tagline: '点开就停不下来的日系旋律', desc: '动画、潮流与高能神曲，给大脑换个频道。',
    host: '次元入口', listeners: '1.3 万', icon: 'star',
    a: '#fda4af', b: '#c026d3', queries: ['日语', '次元', '扩次元'],
  },
];

export function stationById(id) {
  return STATIONS.find((s) => s.id === id) || null;
}

export function stationCoverUrl(st) {
  return `./assets/radio/${st.id}.svg`;
}

function readSaved() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch (_) {
    return {};
  }
}
const saved = readSaved();
const state = {
  favorites: Array.isArray(saved.favorites) ? saved.favorites.filter((id) => stationById(id)) : [],
  history: Array.isArray(saved.history) ? saved.history.filter((id) => stationById(id)).slice(0, 6) : [],
  selectedId: stationById(saved.selectedId) ? saved.selectedId : STATIONS[0].id,
  activeId: null,
  activeTracks: [],
  index: 0,
  previewId: null,
  previewTracks: [],
  previewLoading: false,
  previewError: '',
  tuningId: null,
  buffering: false,
  prevModes: null,
};
export { state as radioState };

function saveState() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({
      favorites: state.favorites,
      history: state.history,
      selectedId: state.selectedId,
    }));
  } catch (_) { /* 本地存储不可用时仅保留内存状态 */ }
}

function hashSeed(str) {
  let h = 2166136261;
  for (const c of String(str)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function seededShuffle(list, seed) {
  const arr = list.slice();
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  const rand = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function normalizeList(raw) {
  return (Array.isArray(raw) ? raw : [])
    .filter((t) => t && t.id != null && t.name)
    .map(normalizeTrack)
    .filter((t) => t && t.id);
}

function dedupeTracks(list) {
  const seenId = new Set();
  const seenName = new Set();
  const out = [];
  for (const t of list) {
    const idKey = String(t.id);
    const nameKey = `${t.name}|${t.artist || ''}`.toLowerCase();
    if (seenId.has(idKey) || seenName.has(nameKey)) continue;
    seenId.add(idKey);
    seenName.add(nameKey);
    out.push(t);
  }
  return out;
}

/* ---------------- 电台曲目加载 ---------------- */
const trackCache = new Map();
const trackInflight = new Map();

async function fetchStationTracks(station) {
  let songs = [];
  if (station.personal) {
    try {
      const r = await api.personalFm();
      const raw = r?.data || r?.result || r?.songs || [];
      songs.push(...normalizeList(raw));
    } catch (_) { /* 未登录或接口不可用时退回关键词选曲 */ }
  }

  if (songs.length < 14) {
    const rs = await Promise.allSettled(station.queries.map((q) =>
      api.search(q, 1, 12, 0, { timeout: 12000 })));
    for (const r of rs) {
      if (r.status !== 'fulfilled') continue;
      const raw = r.value?.result?.songs || r.value?.songs || [];
      songs.push(...normalizeList(raw));
    }
  }
  songs = dedupeTracks(songs);

  if (songs.length < 14) {
    try {
      const p = await api.personalized();
      const playlists = (p?.result || []).slice(0, 3);
      const lists = await Promise.allSettled(playlists.map((pl) => api.playlistTracks(pl.id)));
      for (const r of lists) {
        if (r.status === 'fulfilled') songs.push(...normalizeList(r.value?.songs || []));
      }
    } catch (_) { /* 兜底也失败时交给下方统一报错 */ }
  }
  songs = dedupeTracks(songs);

  if (songs.length < 8) {
    try {
      const n = await api.personalizedNewsong();
      songs.push(...normalizeList(n?.result || []));
    } catch (_) { /* ignore */ }
  }
  songs = dedupeTracks(songs);
  if (!songs.length) throw new Error('这个频率暂时没有可播放的歌曲');

  const seed = hashSeed(`${station.id}:${Date.now()}`);
  return seededShuffle(songs, seed).slice(0, TRACK_LIMIT);
}

async function getTracks(station, { force = false } = {}) {
  const hit = trackCache.get(station.id);
  if (!force && hit && Date.now() - hit.at < TRACK_TTL) return hit.tracks;
  if (!force && trackInflight.has(station.id)) return trackInflight.get(station.id);

  if (force) {
    trackCache.delete(station.id);
    trackInflight.delete(station.id);
  }
  const p = fetchStationTracks(station)
    .then((tracks) => {
      trackCache.set(station.id, { at: Date.now(), tracks });
      trackInflight.delete(station.id);
      return tracks;
    })
    .catch((e) => {
      trackInflight.delete(station.id);
      throw e;
    });
  trackInflight.set(station.id, p);
  return p;
}

/* ---------------- 状态查询 ---------------- */
let playerRef = null;
let stationSeq = 0;
let tuneSeq = 0;
let activeCat = '全部';

export function activeStation() {
  return state.activeId ? stationById(state.activeId) : null;
}
export function selectedStation() {
  return stationById(state.selectedId) || STATIONS[0];
}
export function isRadioPlaying() {
  return !!(state.activeId && playerRef?.current && !playerRef.audio.paused);
}
export function isFavoriteStation(id) {
  return state.favorites.includes(id);
}
export function recentStations() {
  return state.history.map(stationById).filter(Boolean);
}

function setRadioModes() {
  if (!state.activeId && !state.prevModes) {
    state.prevModes = { shuffle: !!store.get('shuffle'), repeat: store.get('repeat') || 'all' };
  }
  store.set({ shuffle: false, repeat: 'all' });
  window.dispatchEvent(new CustomEvent('guman:playmodechange'));
}

function restoreModes() {
  const prev = state.prevModes;
  if (!prev) return;
  state.prevModes = null;
  const patch = {};
  if (prev.shuffle && store.get('shuffle') === false) patch.shuffle = true;
  if (prev.repeat && prev.repeat !== 'all' && store.get('repeat') === 'all') patch.repeat = prev.repeat;
  if (Object.keys(patch).length) {
    store.set(patch);
    window.dispatchEvent(new CustomEvent('guman:playmodechange'));
  }
}

function pushHistory(id) {
  state.history = [id, ...state.history.filter((x) => x !== id)].slice(0, 6);
  saveState();
}

function emit(type) {
  window.dispatchEvent(new CustomEvent('guman:radiochange', {
    detail: {
      type,
      activeId: state.activeId,
      selectedId: state.selectedId,
      playing: isRadioPlaying(),
      tuningId: state.tuningId,
    },
  }));
  paintAllCards();
  paintQuickPresets();
  scheduleRefresh();
}

export function leaveRadio({ silent = false } = {}) {
  if (!state.activeId) return;
  state.activeId = null;
  state.activeTracks = [];
  state.index = 0;
  state.tuningId = null;
  state.buffering = false;
  restoreModes();
  if (!silent) toast('已离开电台，继续播放当前歌曲');
  emit('leave');
}

/* ---------------- 对外操作 ---------------- */
export function toggleFavorite(id) {
  if (!stationById(id)) return;
  const i = state.favorites.indexOf(id);
  if (i >= 0) state.favorites.splice(i, 1);
  else state.favorites.unshift(id);
  saveState();
  emit('favorite');
  toast(i >= 0 ? '已取消收藏电台' : '已收藏电台');
}

export function selectStation(id) {
  const st = stationById(id);
  if (!st || state.selectedId === id) return;
  state.selectedId = id;
  saveState();
  if (state.activeId === id && state.activeTracks.length) {
    state.previewId = id;
    state.previewTracks = state.activeTracks.slice();
    state.previewLoading = false;
    state.previewError = '';
    emit('select');
    return;
  }
  const seq = ++stationSeq;
  state.previewId = id;
  state.previewTracks = [];
  state.previewLoading = true;
  state.previewError = '';
  emit('select');
  loadPreview(id, false, seq);
}

async function loadPreview(id, force = false, seq = ++stationSeq) {
  const st = stationById(id);
  if (!st) return;
  state.previewLoading = true;
  state.previewError = '';
  emit('preview-loading');
  try {
    const tracks = await getTracks(st, { force });
    if (seq !== stationSeq || state.selectedId !== id) return;
    state.previewId = id;
    state.previewTracks = tracks;
    state.previewLoading = false;
    state.previewError = '';
    emit('preview');
  } catch (e) {
    if (seq !== stationSeq || state.selectedId !== id) return;
    state.previewLoading = false;
    state.previewError = e.message || '加载失败';
    emit('preview');
  }
}

export async function tuneStation(id, { force = false, index = 0 } = {}) {
  const st = stationById(id);
  if (!st || !playerRef) return;
  const seq = ++stationSeq;
  const token = ++tuneSeq;
  state.selectedId = id;
  saveState();

  let tracks = (!force && state.previewId === id && state.previewTracks.length) ? state.previewTracks : null;
  if (tracks && state.activeId === id && !force) {
    const at = Math.max(0, Math.min(index, tracks.length - 1));
    emit('tune');
    await playerRef.playAt(at);
    return;
  }

  state.tuningId = id;
  state.previewLoading = !tracks;
  state.previewError = '';
  if (!tracks) {
    state.previewId = id;
    state.previewTracks = [];
  }
  emit('tuning');
  try {
    if (!tracks) {
      tracks = await getTracks(st, { force });
      if (seq !== stationSeq || token !== tuneSeq) return;
    }
    const at = Math.max(0, Math.min(index, tracks.length - 1));
    state.selectedId = id;
    saveState();
    setRadioModes();
    state.activeId = id;
    state.activeTracks = tracks;
    state.index = at;
    state.previewId = id;
    state.previewTracks = tracks;
    state.previewLoading = false;
    state.previewError = '';
    state.tuningId = null;
    pushHistory(id);
    emit('tune');
    playerRef.playTrack(tracks[at], tracks, at);
    toast(`正在收听 · FM ${st.freq.toFixed(1)} ${st.name}`);
  } catch (e) {
    if (seq !== stationSeq || token !== tuneSeq) return;
    state.tuningId = null;
    state.previewLoading = false;
    state.previewError = e.message || '加载失败';
    emit('preview');
    toast('电台调频失败：' + state.previewError, 3200, 'error');
  }
}

export function toggleStation(id) {
  const st = stationById(id);
  if (!st || !playerRef) return;
  const activeSame = state.activeId === id
    && playerRef.current
    && state.activeTracks.some((t) => trackKey(t) === trackKey(playerRef.current));
  if (activeSame) {
    playerRef.toggle();
    emit('state');
    return;
  }
  return tuneStation(id);
}

export function tuneNext(dir = 1) {
  const cur = selectedStation();
  const i = STATIONS.findIndex((s) => s.id === cur.id);
  const next = STATIONS[(i + dir + STATIONS.length) % STATIONS.length];
  return tuneStation(next.id);
}

export function tuneRandom() {
  const cur = selectedStation();
  const pool = STATIONS.filter((s) => s.id !== cur.id);
  const next = pool[Math.floor(Math.random() * pool.length)];
  return tuneStation(next.id);
}

export function playStationTrack(i) {
  if (!playerRef) return;
  const st = selectedStation();
  const tracks = (state.previewId === st.id ? state.previewTracks : state.activeTracks) || [];
  if (!tracks.length) return tuneStation(st.id, { index: i });
  const at = Math.max(0, Math.min(i, tracks.length - 1));
  if (state.activeId !== st.id) {
    setRadioModes();
    state.activeId = st.id;
    state.activeTracks = tracks;
    state.index = at;
    pushHistory(st.id);
    emit('tune');
    playerRef.playTrack(tracks[at], tracks, at);
    return;
  }
  playerRef.playAt(at);
}

export function refreshStation() {
  const st = selectedStation();
  if (state.activeId === st.id) return tuneStation(st.id, { force: true });
  state.previewId = st.id;
  state.previewTracks = [];
  state.previewError = '';
  return loadPreview(st.id, true);
}

/* ---------------- 播放器事件同步 ---------------- */
function onTrackChange(track) {
  if (!state.activeId) return;
  // 只有仍在使用电台队列时才属于电台播放；外部列表即使点到同一首歌也应退出电台
  if (playerRef?.queue !== state.activeTracks) {
    leaveRadio({ silent: true });
    return;
  }
  const idx = state.activeTracks.findIndex((t) => trackKey(t) === trackKey(track));
  if (idx < 0) {
    leaveRadio({ silent: true });
    return;
  }
  state.index = idx;
  emit('track');
}

export function initRadio({ player }) {
  if (playerRef) return;
  playerRef = player;
  player.on('trackchange', onTrackChange);
  player.on('loading', (loading) => {
    state.buffering = !!loading;
    if (state.activeId) emit('state');
  });
  player.on('playstate', () => { if (state.activeId) emit('state'); });
  player.on('queuechange', () => {
    if (!state.activeId) return;
    if (!player.queue.length || player.queue !== state.activeTracks) {
      leaveRadio({ silent: true });
    }
  });
  paintQuickPresets();
  paintAllCards();
}

/* ---------------- 卡片与快捷入口 ---------------- */
function paintCard(card, st) {
  const active = state.activeId === st.id;
  const playing = active && isRadioPlaying();
  const fav = state.favorites.includes(st.id);
  card.classList.toggle('is-active', active);
  card.classList.toggle('is-playing', playing);
  card.classList.toggle('is-fav', fav);
  card.classList.toggle('is-loading', state.tuningId === st.id);
  const favBtn = card.querySelector('[data-act="fav"]');
  if (favBtn) {
    favBtn.classList.toggle('is-on', fav);
    favBtn.title = tr(fav ? '取消收藏电台' : '收藏电台');
    favBtn.setAttribute('aria-pressed', fav ? 'true' : 'false');
  }
  const playBtn = card.querySelector('[data-act="play"]');
  if (playBtn) {
    setIcon(playBtn, playing ? 'pause' : 'play');
    playBtn.title = tr(active ? (playing ? '暂停' : '继续收听') : '开始收听');
    playBtn.setAttribute('aria-label', playBtn.title);
  }
  const live = card.querySelector('.station-card__live');
  if (live) live.hidden = !active;
}

function paintAllCards() {
  document.querySelectorAll('.station-card[data-station]').forEach((card) => {
    const st = stationById(card.dataset.station);
    if (st) paintCard(card, st);
  });
}

export function paintQuickPresets() {
  document.querySelectorAll('.preset[data-station]').forEach((btn) => {
    const st = stationById(btn.dataset.station);
    if (!st) return;
    const active = state.activeId === st.id;
    const playing = active && isRadioPlaying();
    btn.classList.toggle('is-active', active);
    btn.classList.toggle('is-playing', playing);
    btn.classList.toggle('is-loading', state.tuningId === st.id);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function buildStationCard(st, { compact = false, onCard, onPlay, onFav } = {}) {
  const card = el('article', {
    class: 'station-card' + (compact ? ' station-card--compact' : ''),
    role: 'button',
    tabindex: '0',
    dataset: { station: st.id },
    'aria-label': `${tr(st.name)} · FM ${st.freq.toFixed(1)}`,
  });
  card.style.setProperty('--st-a', st.a);
  card.style.setProperty('--st-b', st.b);

  const wave = el('span', { class: 'station-card__wave', 'aria-hidden': 'true' },
    Array.from({ length: 5 }, () => el('i')));
  const coverImg = el('img', {
    class: 'station-card__cover', src: stationCoverUrl(st), alt: '',
    decoding: 'async', draggable: 'false',
  });
  coverImg.addEventListener('error', () => coverImg.remove());
  const art = el('div', { class: 'station-card__art' }, [
    coverImg,
    el('div', { class: 'station-card__freq', text: `FM ${st.freq.toFixed(1)}` }),
    el('div', { class: 'station-card__wave-wrap', 'aria-hidden': 'true' }, [wave]),
    el('button', {
      class: 'station-card__fav', type: 'button', title: tr('收藏电台'), 'aria-label': tr('收藏电台'),
      dataset: { act: 'fav' },
    }, [icon('star')]),
    el('button', {
      class: 'station-card__play', type: 'button', title: tr('开始收听'), 'aria-label': tr('开始收听'),
      dataset: { act: 'play' },
    }, [icon('play')]),
  ]);

  const body = el('div', { class: 'station-card__body' }, [
    el('div', { class: 'station-card__name' }, [
      el('span', { class: 'station-card__title', text: tr(st.name) }),
      el('span', { class: 'station-card__live', text: 'LIVE', hidden: true }),
    ]),
    el('div', { class: 'station-card__tagline', text: tr(st.tagline) }),
    el('div', { class: 'station-card__meta' }, [
      el('span', { class: 'station-card__cat', text: tr(st.category) }),
      el('span', { text: `${st.listeners} ${tr('人在听')}` }),
    ]),
  ]);
  card.append(art, body);

  const hitAct = (e) => {
    const btn = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn || !card.contains(btn)) return false;
    e.stopPropagation();
    e.preventDefault();
    if (btn.dataset.act === 'fav') onFav?.();
    else onPlay?.();
    return true;
  };
  card.addEventListener('click', (e) => {
    if (hitAct(e)) return;
    onCard?.();
  });
  card.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target !== card) return;
    e.preventDefault();
    onCard?.();
  });
  paintCard(card, st);
  return card;
}

export function renderDiscoverStations(container, { navigate } = {}) {
  container.innerHTML = '';
  const picks = ['heal', 'night', 'commute', 'chinese'].map(stationById).filter(Boolean);
  picks.forEach((st, i) => {
    const card = buildStationCard(st, {
      compact: true,
      onCard: () => { tuneStation(st.id); navigate?.('radio'); },
      onPlay: () => toggleStation(st.id),
      onFav: () => toggleFavorite(st.id),
    });
    if (!markAnimated(`radio-discover:${st.id}`)) card.classList.add('reveal');
    card.style.setProperty('--reveal-delay', `${i * 45}ms`);
    container.appendChild(card);
  });
}

/* ---------------- 电台页面 ---------------- */
let mounted = null;
let mountToken = 0;
let refreshScheduled = false;

function matchesCat(st, cat) {
  if (cat === '全部') return true;
  if (cat === '我的收藏') return state.favorites.includes(st.id);
  return st.category === cat;
}

function scheduleRefresh() {
  if (!mounted || refreshScheduled) return;
  refreshScheduled = true;
  const run = () => { refreshScheduled = false; refreshMounted(); };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  else setTimeout(run, 0);
}

function buildTuner() {
  const station = selectedStation();
  const bars = Array.from({ length: 7 }, () => el('i'));
  const dial = el('div', { class: 'dial' }, [
    el('div', { class: 'dial__halo', 'aria-hidden': 'true' }),
    el('div', { class: 'dial__ticks', 'aria-hidden': 'true' }),
    el('div', { class: 'dial__core' }, [
      el('div', { class: 'dial__wave', 'aria-hidden': 'true' }, bars),
      el('div', { class: 'dial__freq', text: station.freq.toFixed(1) }),
      el('div', { class: 'dial__unit', text: 'FM MHz' }),
    ]),
  ]);
  const presets = el('div', { class: 'tuner__presets', role: 'tablist', 'aria-label': '频率预设' });
  STATIONS.slice().sort((a, b) => a.freq - b.freq).forEach((st) => {
    presets.appendChild(el('button', {
      class: 'tuner__preset', type: 'button', role: 'tab', dataset: { preset: st.id },
      title: `${st.name} · FM ${st.freq.toFixed(1)}`,
      'aria-label': `${st.name} FM ${st.freq.toFixed(1)}`,
      onclick: () => tuneStation(st.id),
    }, [
      el('b', { text: st.freq.toFixed(1) }),
      el('small', { text: st.name }),
    ]));
  });

  const statusText = el('span', { text: 'STANDBY · 待机' });
  const status = el('div', { class: 'tuner__status' }, [
    el('span', { class: 'tuner__ondot', 'aria-hidden': 'true' }),
    statusText,
  ]);
  const freqNum = el('span', { class: 'tuner__num', text: station.freq.toFixed(1) });
  const name = el('h2', { class: 'tuner__name', text: station.name });
  const tagline = el('p', { class: 'tuner__tagline', text: station.tagline });
  const meta = el('div', { class: 'tuner__meta', text: '' });
  const nowLabel = el('div', { class: 'tuner__now-label', text: '即将播出' });
  const nowTitle = el('div', { class: 'tuner__now-title', text: '正在搜索这个频率的好歌…' });
  const nowArtist = el('div', { class: 'tuner__now-artist', text: '' });
  const playLabel = el('span', { text: '开始收听' });
  const playBtn = el('button', {
    class: 'btn-primary tuner__play', type: 'button',
    onclick: () => toggleStation(selectedStation().id),
  }, [icon('play'), playLabel]);
  const favBtn = el('button', {
    class: 'iconbtn tuner__fav', type: 'button', title: '收藏电台', 'aria-label': '收藏电台',
    onclick: () => toggleFavorite(selectedStation().id),
  }, [icon('star')]);
  const nextBtn = el('button', {
    class: 'btn-ghost tuner__next', type: 'button', title: '换到下一个频率',
    onclick: () => tuneNext(1),
  }, [icon('next'), '换台']);

  const main = el('div', { class: 'tuner__main' }, [
    status,
    el('div', { class: 'tuner__freq' }, [
      el('span', { class: 'tuner__band', text: 'FM' }),
      freqNum,
      el('span', { class: 'tuner__mhz', text: 'MHz' }),
    ]),
    name,
    tagline,
    meta,
    el('div', { class: 'tuner__now' }, [nowLabel, nowTitle, nowArtist]),
    el('div', { class: 'tuner__cta' }, [playBtn, nextBtn, favBtn]),
  ]);
  const visual = el('div', { class: 'tuner__visual' }, [
    el('div', { class: 'tuner__dialwrap' }, [dial]),
    presets,
  ]);
  const node = el('section', { class: 'tuner reveal', style: `--st-a:${station.a};--st-b:${station.b};--st-cover:url("${stationCoverUrl(station)}")` }, [
    el('div', { class: 'tuner__bg', 'aria-hidden': 'true' }),
    el('div', { class: 'tuner__glow', 'aria-hidden': 'true' }),
    main,
    visual,
  ]);
  return {
    node, freqNum, name, tagline, meta, statusText, nowLabel, nowTitle, nowArtist,
    playBtn, playLabel, favBtn, dial, presets,
  };
}

function paintTuner(t) {
  const st = selectedStation();
  const active = state.activeId === st.id;
  const playing = active && isRadioPlaying();
  const buffering = active && state.buffering;
  const loading = state.previewLoading || state.tuningId === st.id || buffering;
  const tracks = state.previewId === st.id
    ? state.previewTracks
    : (active ? state.activeTracks : []);
  const cur = active && playerRef?.current ? playerRef.current : tracks[0];

  t.node.style.setProperty('--st-a', st.a);
  t.node.style.setProperty('--st-b', st.b);
  t.node.style.setProperty('--st-cover', `url("${stationCoverUrl(st)}")`);
  t.node.classList.toggle('is-live', active);
  t.node.classList.toggle('is-playing', playing);
  t.node.classList.toggle('is-loading', loading);
  t.freqNum.textContent = st.freq.toFixed(1);
  t.name.textContent = tr(st.name);
  t.tagline.textContent = tr(st.tagline);
  t.meta.textContent = `${st.host} · ${st.listeners} ${tr('人在听')}`;
  t.statusText.textContent = active
    ? (buffering ? 'TUNING · 正在缓冲' : (playing ? 'ON AIR · 正在播出' : 'PAUSED · 已暂停'))
    : (loading ? 'TUNING · 正在调频' : 'STANDBY · 待机');
  t.nowLabel.textContent = active ? tr('正在播出') : (loading ? tr('正在调频') : tr('即将播出'));
  if (loading && !tracks.length) {
    t.nowTitle.textContent = tr('正在搜索这个频率的好歌…');
    t.nowArtist.textContent = st.desc;
  } else if (cur) {
    t.nowTitle.textContent = cur.name;
    t.nowArtist.textContent = active
      ? `${cur.artist || '未知艺人'} · 第 ${state.index + 1} / ${state.activeTracks.length} 首`
      : `${cur.artist || '未知艺人'} · 共 ${tracks.length} 首`;
  } else if (state.previewError) {
    t.nowTitle.textContent = tr('暂时没有信号');
    t.nowArtist.textContent = state.previewError;
  } else {
    t.nowTitle.textContent = tr('点击开始收听');
    t.nowArtist.textContent = st.desc;
  }
  setIcon(t.playBtn, active && playing ? 'pause' : 'play');
  t.playLabel.textContent = active
    ? (buffering ? tr('缓冲中…') : (playing ? tr('暂停') : tr('继续收听')))
    : (loading ? tr('调频中…') : tr('开始收听'));
  t.playBtn.disabled = buffering || (loading && !active);
  t.playBtn.classList.toggle('is-loading', loading && (buffering || !active));
  const fav = state.favorites.includes(st.id);
  t.favBtn.classList.toggle('is-on', fav);
  t.favBtn.title = tr(fav ? '取消收藏电台' : '收藏电台');
  t.favBtn.setAttribute('aria-label', t.favBtn.title);
  t.favBtn.setAttribute('aria-pressed', fav ? 'true' : 'false');
  const dialFreq = t.dial.querySelector('.dial__freq');
  if (dialFreq) dialFreq.textContent = st.freq.toFixed(1);
  t.dial.classList.toggle('is-playing', playing);
  t.dial.classList.toggle('is-loading', loading);
  t.presets.querySelectorAll('[data-preset]').forEach((b) => {
    const on = b.dataset.preset === st.id;
    b.classList.toggle('is-active', on);
    b.classList.toggle('is-live', b.dataset.preset === state.activeId);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
}

function paintCats() {
  if (!mounted) return;
  const sig = `${activeCat}|${state.favorites.length}`;
  if (sig === mounted.catSig) return;
  mounted.catSig = sig;
  mounted.cats.innerHTML = '';
  RADIO_CATS.forEach((c) => {
    const count = c === '我的收藏' && state.favorites.length ? ` ${state.favorites.length}` : '';
    mounted.cats.appendChild(el('button', {
      class: 'cat' + (activeCat === c ? ' is-active' : ''),
      type: 'button',
      dataset: { cat: c },
      'aria-pressed': activeCat === c ? 'true' : 'false',
      text: tr(c) + count,
    }));
  });
}

function paintCount() {
  if (!mounted) return;
  const n = STATIONS.filter((st) => matchesCat(st, activeCat)).length;
  mounted.count.textContent = tr(`${n} 个频率`);
}

function paintRecent() {
  if (!mounted) return;
  const items = recentStations();
  const sig = `${state.history.join(',')}|${state.selectedId}`;
  if (sig === mounted.recentSig) return;
  mounted.recentSig = sig;
  mounted.recent.innerHTML = '';
  mounted.recent.hidden = !items.length;
  if (!items.length) return;
  mounted.recent.appendChild(el('span', { class: 'radio-recent__label', text: tr('最近收听') }));
  items.forEach((st) => {
    const chip = el('button', {
      class: 'radio-recent__chip' + (st.id === state.selectedId ? ' is-active' : ''),
      type: 'button',
      onclick: () => selectStation(st.id),
      title: `${tr(st.name)} · FM ${st.freq.toFixed(1)}`,
    }, [
      el('img', { class: 'radio-recent__cover', src: stationCoverUrl(st), alt: '', decoding: 'async' }),
      el('span', { text: tr(st.name) }),
      el('small', { text: `FM ${st.freq.toFixed(1)}` }),
    ]);
    chip.style.setProperty('--st-a', st.a);
    chip.style.setProperty('--st-b', st.b);
    mounted.recent.appendChild(chip);
  });
}

function paintGrid() {
  if (!mounted) return;
  const list = STATIONS.filter((st) => matchesCat(st, activeCat));
  mounted.grid.innerHTML = '';
  if (!list.length) {
    mounted.grid.appendChild(emptyState({
      iconName: 'star',
      title: tr('还没有收藏电台'),
      desc: tr('点电台卡片右上角的星标，把喜欢的声音留在身边。'),
      actions: [el('button', {
        class: 'btn btn--small', type: 'button',
        onclick: () => { activeCat = '全部'; paintCats(); refreshMounted(true); },
      }, [tr('浏览全部电台')])],
    }));
    return;
  }
  list.forEach((st, i) => {
    const card = buildStationCard(st, {
      onCard: () => selectStation(st.id),
      onPlay: () => toggleStation(st.id),
      onFav: () => toggleFavorite(st.id),
    });
    if (!markAnimated(`radio-card:${st.id}`)) card.classList.add('reveal');
    card.style.setProperty('--reveal-delay', `${Math.min(i, 7) * 24}ms`);
    mounted.grid.appendChild(card);
  });
}

function paintTracklist() {
  if (!mounted) return;
  const st = selectedStation();
  const active = state.activeId === st.id;
  const tracks = state.previewId === st.id ? state.previewTracks : [];
  const loading = state.previewLoading && !tracks.length;
  const current = playerRef?.current;
  const sig = [
    st.id, state.previewId, loading, state.previewError, tracks.length,
    state.activeId, state.activeTracks.length, active ? trackKey(current) : '',
  ].join('|');
  if (sig === mounted.listSig) return;
  mounted.listSig = sig;

  mounted.nowTitle.innerHTML = '';
  mounted.nowTitle.append(
    active ? tr('正在播出') : tr('节目单'),
    el('span', { class: 'section__sub', text: `${tr(st.name)} · FM ${st.freq.toFixed(1)}${tracks.length ? ` · ${tracks.length} 首` : ''}` }),
  );
  mounted.nowActions.innerHTML = '';
  if (tracks.length) {
    mounted.nowActions.appendChild(el('button', {
      class: 'linkbtn', type: 'button',
      onclick: () => playStationTrack(0),
    }, [icon('play'), active ? tr('从头播放') : tr('播放全部')]));
  }
  mounted.nowActions.appendChild(el('button', {
    class: 'section__more', type: 'button', title: tr('换一批'),
    onclick: () => refreshStation(),
  }, [tr('换一批'), icon('refresh')]));

  mounted.listWrap.innerHTML = '';
  if (loading) {
    mounted.listWrap.appendChild(skeletonRows(5));
    return;
  }
  if (state.previewError) {
    mounted.listWrap.appendChild(emptyState({
      iconName: 'alert',
      title: tr('这个频率暂时没有信号'),
      desc: state.previewError,
      actions: [el('button', {
        class: 'btn btn--small', type: 'button',
        onclick: () => refreshStation(),
      }, [icon('refresh'), tr('重新调频')])],
    }));
    return;
  }
  if (!tracks.length) {
    mounted.listWrap.appendChild(emptyState({
      iconName: 'radio',
      title: tr('还没有可播放的曲目'),
      desc: tr('换一个频率，或稍后再试。'),
    }));
    return;
  }
  const list = el('div', { class: 'tracklist' });
  const preview = tracks.slice(0, PREVIEW_LIMIT);
  renderTrackList(list, preview, {
    onPlay: (t, i) => playStationTrack(i),
    currentId: active ? current?.id : null,
    currentSource: active ? current?.source : null,
    onAddQueue: (t) => {
      const ok = playerRef?.addToQueue(t);
      toast(ok ? `已加入队列：${t.name}` : '已在播放队列中');
    },
    onMenu: (t, i, pos) => mounted.ctx.openTrackMenu?.(t, i, pos, tracks),
    showSource: !!store.get('showSourceTag'),
    onDownload: mounted.ctx.download || null,
  });
  mounted.listWrap.appendChild(list);
  applyLang(currentLang(), mounted.listWrap);
}

function refreshMounted(force = false) {
  if (!mounted || mounted.token !== mountToken || !document.contains(mounted.root)) return;
  const sel = selectedStation();
  mounted.root.style.setProperty('--st-a', sel.a);
  mounted.root.style.setProperty('--st-b', sel.b);
  paintCats();
  paintTuner(mounted.tuner);
  paintRecent();
  const list = STATIONS.filter((st) => matchesCat(st, activeCat));
  const gridSig = `${activeCat}|${list.map((s) => s.id).join(',')}|${state.favorites.join(',')}`;
  if (force || gridSig !== mounted.gridSig) {
    mounted.gridSig = gridSig;
    paintGrid();
  } else {
    paintAllCards();
  }
  paintCount();
  paintTracklist();
}

function buildRadioHead(ctx) {
  return el('div', { class: 'view-head radio-head reveal' }, [
    el('div', {}, [
      el('div', { class: 'kicker', text: 'FM RADIO · ON AIR' }),
      el('h1', { class: 'h-title', text: '电台' }),
      el('p', { class: 'h-sub', text: '选一个频率，让音乐替你决定下一首。每个电台都会连续播放，直到你换台。' }),
    ]),
    el('div', { class: 'view-head__cta' }, [
      el('button', {
        class: 'btn-ghost', type: 'button',
        onclick: () => tuneRandom(),
      }, [icon('shuffle'), '随机换台']),
      el('button', {
        class: 'btn', type: 'button',
        onclick: () => tuneStation(selectedStation().id),
      }, [icon('radio'), '收听当前频率']),
    ]),
  ]);
}

export function renderRadioView(view, ctx = {}) {
  mountToken += 1;
  const token = mountToken;
  const active = activeStation();
  if (active && state.selectedId !== active.id && !state.tuningId) {
    state.selectedId = active.id;
    state.previewId = active.id;
    state.previewTracks = state.activeTracks.slice();
    state.previewLoading = false;
    state.previewError = '';
    saveState();
  }

  view.innerHTML = '';
  const root = el('div', { class: 'radio-page' });
  const head = buildRadioHead(ctx);
  const tuner = buildTuner();
  const recent = el('div', { class: 'radio-recent', hidden: true });
  const cats = el('div', { class: 'cat-row radio-cats', role: 'tablist', 'aria-label': '电台分类' });
  const count = el('div', { class: 'radio-bar__count' });
  const grid = el('div', { class: 'station-grid' });
  const browse = el('section', { class: 'radio-browse reveal' }, [
    el('div', { class: 'radio-bar' }, [cats, count]),
    grid,
  ]);
  const nowTitle = el('div', { class: 'section__title' });
  const nowActions = el('div', { class: 'section__actions' });
  const listWrap = el('div', { class: 'radio-tracklist' });
  const nowSec = el('section', { class: 'section radio-now reveal' }, [
    el('div', { class: 'section__head' }, [nowTitle, nowActions]),
    listWrap,
  ]);
  root.append(head, tuner.node, recent, browse, nowSec);
  view.appendChild(root);

  mounted = {
    view, root, ctx, token, tuner, recent, cats, count, grid, nowTitle, nowActions, listWrap,
    gridSig: '', listSig: '', recentSig: '',
  };
  cats.addEventListener('click', (e) => {
    const btn = e.target.closest ? e.target.closest('[data-cat]') : null;
    if (!btn) return;
    activeCat = btn.dataset.cat;
    refreshMounted(true);
  });

  const sel = selectedStation();
  if (state.previewId !== sel.id || (!state.previewTracks.length && !state.previewLoading && !state.previewError)) {
    if (state.activeId === sel.id && state.activeTracks.length) {
      state.previewId = sel.id;
      state.previewTracks = state.activeTracks.slice();
      state.previewLoading = false;
      state.previewError = '';
    } else {
      loadPreview(sel.id);
    }
  }
  refreshMounted(true);
  return root;
}

export function refreshRadioView() {
  if (mounted) refreshMounted(true);
}
