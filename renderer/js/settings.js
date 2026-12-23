// 设置页：基本设置 / 音乐来源 / 播放设置 / 播放详情页 / 桌面歌词 / 列表设置 /
//         下载设置 / 网络代理 / 自定义源管理 / 快捷键 / 关于
import { api } from './api.js';
import { store } from './store.js';
import { FX_SCENES } from './player.js';
import { MODES } from './listening-modes.js';
import { PluginsSection } from './plugins-ui.js';
import { applyLang, currentLang } from './i18n.js';
import { el, heading, icon, toast as uiToast, emptyState } from './ui.js';

const QUALITIES = [
  { key: 'flac24bit', label: 'FLAC 24bit' },
  { key: 'flac', label: 'FLAC 无损' },
  { key: '320k', label: '320K' },
  { key: '192k', label: '192K' },
  { key: '128k', label: '128K' },
];

const PLATFORM_LABEL = {
  kw: '酷我', kg: '酷狗', tx: 'QQ', wy: '网易', mg: '咪咕', qs: '汽水', local: '本地',
};

const LYRIC_BGS = [
  { key: 'blur', label: '封面模糊' },
  { key: 'color', label: '封面主色' },
  { key: 'app', label: '应用背景' },
];

const THEMES = [
  { key: 'iris', label: '极光鸢尾', color: '#7c8cff' },
  { key: 'violet', label: '霓虹紫', color: '#8b7bff' },
  { key: 'cyan', label: '电子青', color: '#22d3d8' },
  { key: 'mint', label: '薄荷', color: '#34d399' },
  { key: 'rose', label: '玫红', color: '#ff5470' },
  { key: 'gold', label: '暖金', color: '#f4b860' },
];

const FONT_SIZES = [
  { key: 'xs', label: '更小' },
  { key: 's', label: '小' },
  { key: 'md', label: '标准' },
  { key: 'lg', label: '大' },
  { key: 'xl', label: '更大' },
  { key: 'xxl', label: '非常大' },
];

const WINDOW_SIZES = [
  { key: 'sm', label: '小', w: 1000, h: 680 },
  { key: 'md', label: '中', w: 1200, h: 780 },
  { key: 'lg', label: '大', w: 1360, h: 860 },
  { key: 'xl', label: '超大', w: 1560, h: 940 },
];

const LANGS = [
  { key: 'zh-CN', label: '简体中文' },
  { key: 'zh-TW', label: '繁體中文' },
  { key: 'en', label: 'English' },
];

const LYRIC_ALIGNS = [
  { key: 'left', label: '左' },
  { key: 'center', label: '中' },
  { key: 'right', label: '右' },
];

const LYRIC_LANGS = [
  { key: 'off', label: '只看原文' },
  { key: 'trans', label: '只看译文' },
  { key: 'both', label: '双语对照' },
];

const NAMINGS = [
  { key: 'name-artist', label: '歌曲名 - 艺术家' },
  { key: 'artist-name', label: '艺术家 - 歌曲名' },
  { key: 'name', label: '歌曲名' },
];

// 配额交给后端（落盘的清单在后端 userData，渲染层 localStorage 只是界面状态）
const QUOTAS = [
  { key: '1024', label: '1 GB' },
  { key: '4096', label: '4 GB' },
  { key: '10240', label: '10 GB' },
  { key: '0', label: '不限制' },
];

const HEALTH_INTERVALS = [
  { key: '0', label: '不自动' },
  { key: '30', label: '30 分钟' },
  { key: '120', label: '2 小时' },
  { key: '720', label: '12 小时' },
];

const HEALTH_LABELS = { ok: '正常', warn: '受限', down: '不可用', unknown: '未探测' };

const PROBE_INTERVALS = [
  { key: '0', label: '不自动' },
  { key: '360', label: '6 小时' },
  { key: '720', label: '12 小时' },
  { key: '1440', label: '每天' },
];

const SHORTCUTS = [
  ['空格', '播放 / 暂停'],
  ['← / →', '快退 / 快进 5 秒'],
  ['↑ / ↓', '音量 ±5%'],
  ['L', '打开歌词'],
  ['M', '迷你模式'],
  ['Q', '播放队列'],
  ['/ ', '聚焦搜索'],
  ['Esc', '关闭浮层'],
];

export class SettingsView {
  constructor(container, onToast) {
    this.container = container;
    this.onToast = onToast || uiToast;
    this.sources = [];
    this.config = { quality: store.get('sourceQuality') || 'flac', proxy: '' };
    this.installFile = null;
  }

  async init() {
    this.container.innerHTML = '';
    // 设置页会在页内改选项后被重复 init，用序号作废旧的一轮分块渲染，
    // 避免两轮 DOM 交错写进同一个容器。
    const seq = (this._initSeq || 0) + 1;
    this._initSeq = seq;
    await this.renderSkeleton(seq);
    if (seq !== this._initSeq) return;
    await Promise.all([
      this.load(), this.loadTranslate(), this.loadDownload(),
      this.loadHealth(), this.loadSoundSources(), this.loadPlatformAuth(),
      this.pluginsSection ? this.pluginsSection.load() : Promise.resolve(),
    ]);
    if (seq !== this._initSeq) return;
    // 状态行与占位符是接口回来后才写入的，首屏那次 applyLang 看不到它们
    this.refreshLang();
  }

  // 分块构建之间的让帧：先让浏览器把已插入的节点排版并绘制出来，
  // 再继续下一块，避免一次性拼完整页造成长时间主线程占用。
  paintGap(seq, wrap) {
    return new Promise((resolve) => {
      const done = () => resolve(seq === this._initSeq && wrap.isConnected);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => setTimeout(done, 0));
      } else {
        setTimeout(done, 0);
      }
    });
  }

  // 只补翻本视图的节点，避免整文档重扫
  refreshLang() { applyLang(currentLang(), this.container); }

  // ---------- 音效：场景预设 + 空间宽度 / 混响强度 ----------
  fxRow(sec) {
    const sceneOf = () => store.get('fxScene') || 'off';
    const cards = {};
    const paint = () => {
      Object.entries(cards).forEach(([k, c]) => c.classList.toggle('is-active', k === sceneOf()));
    };

    // 听歌模式与场景预设是叠加关系而非互斥，所以做成卡片上方的一条轻量胶囊
    const modeOf = () => store.get('listeningMode') || 'off';
    const modeBtns = {};
    const paintModes = () => {
      Object.entries(modeBtns).forEach(([k, b]) => {
        const on = k === modeOf();
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    };
    const modeRow = el('div', { class: 'fx-modes reveal' });
    modeRow.appendChild(el('div', { class: 'fx-modes__head' }, [
      el('span', { class: 'settings__item-label', text: '听歌模式' }),
      el('span', { class: 'fx-modes__hint', text: '叠加在场景之上，随节拍律动' }),
    ]));
    const modePills = el('div', { class: 'fx-modes__list', role: 'group', 'aria-label': '听歌模式' });
    Object.entries(MODES).forEach(([key, m]) => {
      const btn = el('button', { type: 'button', class: 'fx-mode', 'data-mode': key }, [
        m.icon ? icon(m.icon.replace(/^i-/, ''), 'ico fx-mode__ico') : null,
        el('span', { class: 'fx-mode__label', text: m.label }),
      ]);
      btn.addEventListener('click', () => {
        store.set({ listeningMode: key });
        paintModes();
        window.dispatchEvent(new CustomEvent('guman:setting', { detail: { key: 'listeningMode', value: key } }));
        this.onToast(key === 'off' ? '听歌模式已关闭' : `听歌模式：${m.label}`);
      });
      modeBtns[key] = btn;
      modePills.appendChild(btn);
    });
    modeRow.appendChild(modePills);
    sec.appendChild(modeRow);

    const grid = el('div', { class: 'fx-grid reveal' });
    Object.entries(FX_SCENES).forEach(([key, s]) => {
      const card = el('button', { type: 'button', class: 'fx-card', 'data-fx': key }, [
        el('span', { class: 'fx-card__name', text: s.label }),
        el('span', { class: 'fx-card__desc', text: s.desc }),
      ]);
      card.addEventListener('click', () => {
        store.set({ fxScene: key, fxWidth: null, fxReverb: null });
        paint();
        syncW(); syncR();
        window.dispatchEvent(new CustomEvent('guman:setting', { detail: { key: 'fxScene', value: key } }));
        this.onToast(`音效场景：${s.label}`);
      });
      cards[key] = card;
      grid.appendChild(card);
    });
    sec.appendChild(grid);

    const mkSlider = ({ key, label, min, max, step, fmt, hint }) => {
      const input = el('input', { type: 'range', min, max, step, 'aria-label': label });
      const val = el('span', { class: 'fx-slider__val' });
      const read = () => {
        const scene = FX_SCENES[sceneOf()] || FX_SCENES.off;
        const raw = store.get(key);
        return raw == null ? (key === 'fxWidth' ? scene.width : scene.wet) : Number(raw);
      };
      const sync = () => {
        const v = read();
        input.value = String(v);
        val.textContent = fmt(v);
      };
      input.addEventListener('input', () => {
        const v = Number(input.value);
        store.set({ [key]: v });
        val.textContent = fmt(v);
        window.dispatchEvent(new CustomEvent('guman:setting', { detail: { key, value: v } }));
      });
      sec.appendChild(el('div', { class: 'fx-slider' }, [
        el('div', { class: 'fx-slider__head' }, [
          el('span', { class: 'settings__item-label', text: label }),
          val,
        ]),
        input,
        el('div', { class: 'settings__item-desc', text: hint }),
      ]));
      return sync;
    };

    const syncW = mkSlider({
      key: 'fxWidth', label: '空间宽度', min: '0', max: '2', step: '0.05',
      fmt: (v) => `${Math.round(v * 100)}%`,
      hint: '100% 为原始立体声；调高拉宽声场，过高会显得中空。',
    });
    const syncR = mkSlider({
      key: 'fxReverb', label: '混响强度', min: '0', max: '1', step: '0.02',
      fmt: (v) => `${Math.round(v * 100)}%`,
      hint: '模拟房间反射；各场景自带不同默认值，可在此微调。',
    });

    const reset = el('button', { type: 'button', class: 'btn btn--small', text: '恢复场景默认' });
    reset.addEventListener('click', () => {
      store.set({ fxWidth: null, fxReverb: null });
      syncW(); syncR();
      window.dispatchEvent(new CustomEvent('guman:setting', { detail: { key: 'fxScene', value: sceneOf() } }));
      this.onToast('已恢复该场景的默认参数');
    });
    sec.appendChild(el('div', { class: 'fx-actions' }, [reset]));

    paint();
    paintModes();
    syncW();
    syncR();
  }

  // ---------- 构建 ----------
  section(title, desc) {
    const sec = el('section', { class: 'settings__section reveal' });
    if (title) sec.appendChild(el('h2', { class: 'settings__title' }, title));
    if (desc) sec.appendChild(el('p', { class: 'settings__desc' }, desc));
    return sec;
  }

  // 开关行：自动读写 store，并广播 guman:setting 事件供全局即时生效
  toggleRow(sec, { key, label, desc = '' }) {
    const row = el('div', { class: 'settings__item' });
    const main = el('div', { class: 'settings__item-main' }, [
      el('span', { class: 'settings__item-label', text: label }),
      desc ? el('div', { class: 'settings__item-desc', text: desc }) : null,
    ]);
    const ctrl = el('div', { class: 'settings__item-ctrl' });
    const toggle = el('label', { class: 'toggle' });
    const cb = el('input', { type: 'checkbox', 'aria-label': label });
    cb.checked = !!store.get(key);
    cb.addEventListener('change', () => {
      store.set({ [key]: cb.checked });
      window.dispatchEvent(new CustomEvent('guman:setting', { detail: { key, value: cb.checked } }));
      this.onToast(`${label}已${cb.checked ? '开启' : '关闭'}`);
    });
    toggle.append(cb, el('span', { class: 'toggle__slider' }));
    ctrl.appendChild(toggle);
    row.append(main, ctrl);
    sec.appendChild(row);
    return row;
  }

  // 分段控件行
  segRow(sec, { key, label, options, desc = '' }) {
    const row = el('div', { class: 'settings__item' });
    row.appendChild(el('div', { class: 'settings__item-main' }, [
      el('span', { class: 'settings__item-label', text: label }),
      desc ? el('div', { class: 'settings__item-desc', text: desc }) : null,
    ]));
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': label });
    const cur = store.get(key);
    options.forEach((o) => {
      const b = el('button', {
        class: 'seg__btn' + (cur === o.key ? ' is-active' : ''),
        text: o.label, 'data-val': o.key,
      });
      b.addEventListener('click', () => {
        seg.querySelectorAll('.seg__btn').forEach((x) => x.classList.toggle('is-active', x === b));
        store.set({ [key]: o.key });
        window.dispatchEvent(new CustomEvent('guman:setting', { detail: { key, value: o.key } }));
        if (o.w) window.dispatchEvent(new CustomEvent('guman:setting', { detail: { key, value: o.key } }));
      });
      seg.appendChild(b);
    });
    row.appendChild(seg);
    sec.appendChild(row);
    return row;
  }

  // 下拉行
  selectRow(sec, { key, label, options, desc = '' }) {
    const row = el('div', { class: 'settings__item' });
    row.appendChild(el('div', { class: 'settings__item-main' }, [
      el('span', { class: 'settings__item-label', text: label }),
      desc ? el('div', { class: 'settings__item-desc', text: desc }) : null,
    ]));
    const sel = el('select', { class: 'settings__select', 'aria-label': label, dataset: { key } });
    options.forEach((o) => sel.appendChild(el('option', { value: o.key }, o.label)));
    sel.value = store.get(key);
    sel.addEventListener('change', () => {
      store.set({ [key]: sel.value });
      window.dispatchEvent(new CustomEvent('guman:setting', { detail: { key, value: sel.value } }));
    });
    row.appendChild(sel);
    sec.appendChild(row);
    return row;
  }

  // 后端托管的分段行（下载命名/配额、探测间隔）：值不在 localStorage，读写都问接口
  serverSeg(sec, { label, options, get, set, desc = '' }) {
    const row = el('div', { class: 'settings__item' });
    row.appendChild(el('div', { class: 'settings__item-main' }, [
      el('span', { class: 'settings__item-label', text: label }),
      desc ? el('div', { class: 'settings__item-desc', text: desc }) : null,
    ]));
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': label });
    const paint = () => {
      const cur = String(get() == null ? '' : get());
      seg.querySelectorAll('.seg__btn').forEach((x) => x.classList.toggle('is-active', x.dataset.val === cur));
    };
    options.forEach((o) => {
      const b = el('button', { class: 'seg__btn', text: o.label, 'data-val': o.key });
      b.addEventListener('click', async () => {
        try {
          await set(o.key);
          paint();
          this.onToast(`${label}已更新`);
        } catch (e) {
          this.onToast('设置失败：' + e.message);
        }
      });
      seg.appendChild(b);
    });
    row.appendChild(seg);
    sec.appendChild(row);
    paint();
    return { seg, paint };
  }

  serverToggle(sec, { label, desc = '', get, set }) {
    const row = el('div', { class: 'settings__item' });
    row.appendChild(el('div', { class: 'settings__item-main' }, [
      el('span', { class: 'settings__item-label', text: label }),
      desc ? el('div', { class: 'settings__item-desc', text: desc }) : null,
    ]));
    const toggle = el('label', { class: 'toggle' });
    const cb = el('input', { type: 'checkbox', 'aria-label': label });
    cb.checked = !!get();
    cb.addEventListener('change', async () => {
      try {
        await set(cb.checked);
        this.onToast(`${label}已${cb.checked ? '开启' : '关闭'}`);
      } catch (e) {
        cb.checked = !cb.checked;
        this.onToast('设置失败：' + e.message);
      }
    });
    toggle.append(cb, el('span', { class: 'toggle__slider' }));
    row.appendChild(el('div', { class: 'settings__item-ctrl' }, [toggle]));
    sec.appendChild(row);
    const paint = () => { cb.checked = !!get(); };
    paint();
    return { cb, paint };
  }

  async renderSkeleton(seq) {
    const wrap = el('div', { class: 'settings__wrap' });
    // 先入文档再逐块填充：标题与基本设置不必等整页拼完即可显示
    this.container.appendChild(wrap);
    wrap.appendChild(heading('SETTINGS', '设置', '播放、外观、歌词、列表与下载，全部选项即时生效。'));

    /* ---------- 基本设置 ---------- */
    const basic = this.section('基本设置', '动画、主题、窗口与字体，随时切换即时生效。');
    this.toggleRow(basic, { key: 'animations', label: '显示动画效果', desc: '关闭后减少界面动效，低性能设备更流畅' });
    // 主题颜色
    const themeRow = el('div', { class: 'settings__item' });
    themeRow.appendChild(el('div', { class: 'settings__item-main' }, [
      el('span', { class: 'settings__item-label', text: '主题颜色' }),
      el('div', { class: 'settings__item-desc', text: '全站强调色，影响按钮、频谱、氛围光' }),
    ]));
    const themes = el('div', { class: 'settings__themes' });
    const curAccent = store.get('accent') || 'iris';
    THEMES.forEach((t) => {
      const b = el('button', {
        class: 'settings__theme' + (curAccent === t.key ? ' is-active' : ''),
        title: t.label, 'aria-label': t.label, 'data-accent': t.key,
      }, [
        el('span', { class: 'settings__theme-dot', style: `--s:${t.color}` }),
        el('span', { text: t.label }),
      ]);
      b.addEventListener('click', () => {
        store.set({ accent: t.key });
        document.documentElement.setAttribute('data-accent', t.key);
        themes.querySelectorAll('.settings__theme').forEach((x) => x.classList.toggle('is-active', x === b));
        document.querySelectorAll('#accents .swatch').forEach((s) => s.classList.toggle('is-active', s.dataset.accent === t.key));
        window.dispatchEvent(new CustomEvent('guman:setting', { detail: { key: 'accent', value: t.key } }));
        this.onToast(`主题已切换为${t.label}`);
      });
      themes.appendChild(b);
    });
    themeRow.appendChild(themes);
    basic.appendChild(themeRow);
    this.toggleRow(basic, {
      key: 'dynamicTheme',
      label: '动态主题 · 随封面变色',
      desc: '正在播放时从封面提取主色，侧栏光晕、播放条与歌词页背景随之流动。每首歌都有自己的房间',
    });
    this.segRow(basic, { key: 'windowSize', label: '窗口尺寸', options: WINDOW_SIZES });
    this.segRow(basic, { key: 'fontScale', label: '字体大小', options: FONT_SIZES });
    this.selectRow(basic, { key: 'lang', label: '语言', options: LANGS, desc: '切换后整个界面立即转换，可随时切回' });
    wrap.appendChild(basic);

    /* ---------- 音乐来源 ---------- */
    const qualitySec = this.section('音乐来源', '搜索使用网易云元数据，播放时优先调用下方已启用的自定义音源获取真实链接；失败会自动降级到官方接口。');
    const qualityRow = el('div', { class: 'settings__row' });
    qualityRow.appendChild(el('span', { class: 'settings__label' }, '默认音质'));
    this.qualitySelect = el('select', { class: 'settings__select', 'aria-label': '默认音质' });
    QUALITIES.forEach((q) => this.qualitySelect.appendChild(el('option', { value: q.key }, q.label)));
    this.qualitySelect.value = this.config.quality;
    this.qualitySelect.addEventListener('change', () => this.onQualityChange());
    qualityRow.appendChild(this.qualitySelect);
    qualitySec.appendChild(qualityRow);
    const bgRow = el('div', { class: 'settings__row', style: 'margin-top:10px' });
    bgRow.appendChild(el('span', { class: 'settings__label' }, '歌词页背景'));
    this.lyricBgSelect = el('select', { class: 'settings__select', 'aria-label': '歌词页背景' });
    LYRIC_BGS.forEach((b) => this.lyricBgSelect.appendChild(el('option', { value: b.key }, b.label)));
    this.lyricBgSelect.value = store.get('lyricBg') || 'blur';
    this.lyricBgSelect.addEventListener('change', () => this.onLyricBgChange());
    bgRow.appendChild(this.lyricBgSelect);
    qualitySec.appendChild(bgRow);
    wrap.appendChild(qualitySec);

    /* ---------- 播放设置 ---------- */
    const play = this.section('播放设置');
    this.toggleRow(play, { key: 'autoPlay', label: '启动软件后自动播放音乐', desc: '启动时自动接着播放上次的歌曲' });
    this.toggleRow(play, { key: 'preventSleep', label: '播放歌曲时阻止电脑休眠', desc: '播放期间系统不会进入睡眠' });
    this.toggleRow(play, { key: 'rememberProgress', label: '记住播放进度', desc: '再次播放同一首歌时恢复到上次位置' });
    this.toggleRow(play, { key: 'errorAutoNext', label: '播放错误时自动切换歌曲', desc: '取链或播放失败时自动播放下一首' });
    this.toggleRow(play, { key: 'prefetchNext', label: '预取下一首', desc: '提前解析下一首的播放地址并预载前 1.5MB，切歌几乎立刻出声；每首多消耗约 1.5MB 流量，流量敏感时关掉' });
    this.toggleRow(play, { key: 'beatAnalysis', label: '节拍分析', desc: '后台分析当前曲目的节拍并按曲目缓存，供 AutoMix 对齐拍点；关闭后不再分析，已有缓存仍可使用' });
    const automixRow = this.toggleRow(play, { key: 'automix', label: 'AutoMix 拍点对齐', desc: '自动读取当前曲与下一首的节拍缓存，按拍点启动交叉淡变；没有可信节拍时自动回落普通淡变' });
    const automixToggle = automixRow.querySelector('input');
    const automixDesc = automixRow.querySelector('.settings__item-desc');
    const syncAutomix = () => {
      const on = (Number(store.get('crossfadeSec')) || 0) > 0;
      automixRow.classList.toggle('is-disabled', !on);
      automixRow.setAttribute('aria-disabled', on ? 'false' : 'true');
      automixToggle.disabled = !on;
      if (automixDesc) {
        automixDesc.textContent = on
          ? '自动读取当前曲与下一首的节拍缓存，按拍点启动交叉淡变；没有可信节拍时自动回落普通淡变'
          : '需先开启交叉淡变；当前为硬切，AutoMix 不会生效';
      }
    };
    // 交叉淡变：0 表示关闭，行为与旧版硬切完全一致
    const xfInput = el('input', { type: 'range', min: '0', max: '12', step: '0.5', 'aria-label': '交叉淡变时长' });
    const xfVal = el('span', { class: 'xf-slider__val' });
    const xfWrap = el('div', { class: 'xf-slider' });
    const xfSync = () => {
      const v = Number(store.get('crossfadeSec')) || 0;
      xfInput.value = String(v);
      xfVal.textContent = v > 0 ? `${v} 秒` : '关闭';
      xfWrap.classList.toggle('is-off', !(v > 0));
      syncAutomix();
    };
    xfInput.addEventListener('input', () => {
      const v = Number(xfInput.value) || 0;
      store.set({ crossfadeSec: v });
      xfSync();
      window.dispatchEvent(new CustomEvent('guman:setting', { detail: { key: 'crossfadeSec', value: v } }));
    });
    xfWrap.append(
      el('div', { class: 'xf-slider__head' }, [
        el('span', { class: 'settings__item-label', text: '交叉淡变时长' }),
        xfVal,
      ]),
      xfInput,
      el('div', { class: 'settings__item-desc', text: '自动切歌时两首重叠淡入淡出，0 为直接硬切。建议 3–6 秒；取链太慢时会自动落回硬切，不会卡住不播。' }),
    );
    play.appendChild(xfWrap);
    xfSync();
    this.selectRow(play, {
      key: 'crossfadeCurve', label: '淡变曲线',
      options: [
        { key: 'equalPower', label: '等功率（推荐）' },
        { key: 'linear', label: '线性' },
        { key: 'sCurve', label: 'S 曲线' },
      ],
      desc: '等功率在重叠处总响度最稳；线性过渡更明显；S 曲线两头慢、中间快。',
    });
    this.toggleRow(play, { key: 'gaplessAlign', label: '无缝衔接', desc: '提前把下一首缓冲到备用声道，曲间不再等首包；交叉淡变关闭时同样生效' });
    this.toggleRow(play, { key: 'karaokeLyric', label: '使用卡拉OK样式歌词播放', desc: '已播放的歌词逐字高亮' });
    this.toggleRow(play, { key: 'ttmlEnabled', label: '优先尝试 TTML 逐字歌词', desc: '仅在你填了模板时生效；失败会自动落回平台自带的 LRC 歌词' });
    const ttmlRow = el('div', { class: 'settings__addrow' });
    this.ttmlInput = el('input', {
      class: 'settings__input', type: 'text', spellcheck: 'false',
      placeholder: 'TTML 模板，含 {id}，例如 https://example.com/lyric/{id}.ttml',
      'aria-label': 'TTML 歌词模板',
    });
    this.ttmlInput.value = store.get('ttmlTemplate') || '';
    const saveTtml = async () => {
      const v = this.ttmlInput.value.trim();
      if (v && !/\{id\}/.test(v)) { this.onToast('模板必须包含 {id} 占位符'); return; }
      if (v && !/^https?:\/\//i.test(v)) { this.onToast('模板必须是 http(s) 地址'); return; }
      try {
        await api.setTtmlTemplate(v);
        // 后端配置才是取歌词时的唯一来源，本地这份只用于回填输入框
        store.set({ ttmlTemplate: v });
        this.onToast(v ? 'TTML 模板已保存' : 'TTML 模板已清空');
      } catch (e) {
        this.onToast(`保存失败：${e.message}`);
      }
    };
    this.ttmlInput.addEventListener('change', saveTtml);
    ttmlRow.append(
      this.ttmlInput,
      el('button', { class: 'btn', onclick: saveTtml }, [icon('check'), '保存模板']),
    );
    play.appendChild(ttmlRow);
    this.toggleRow(play, { key: 'taskbarProgress', label: '在任务栏上显示当前歌曲播放进度', desc: 'Windows 任务栏图标显示播放进度' });
    wrap.appendChild(play);
    if (!(await this.paintGap(seq, wrap))) return;

    /* ---------- 音效（空间音频 / 场景预设） ---------- */
    const fx = this.section('音效', '空间音频与场景预设直接作用于 Web Audio 音频链，播放中即时生效；与上面的 10 段均衡器叠加使用。');
    this.fxRow(fx);
    wrap.appendChild(fx);

    /* ---------- 播放详情页设置 ---------- */
    const npSet = this.section('播放详情页设置', '点击播放条封面打开的歌词大页。');
    this.toggleRow(npSet, { key: 'scaleActiveLyric', label: '缩放当前正在播放的歌曲', desc: '当前歌词行放大，其余行淡出' });
    this.toggleRow(npSet, { key: 'delayLyricScroll', label: '延迟歌词滚动', desc: '歌词稍晚跟随播放进度，适合跟唱' });
    this.toggleRow(npSet, { key: 'lyricDragSeek', label: '允许通过拖拽歌词调整播放进度', desc: '上下拖拽歌词行快进/快退' });
    this.segRow(npSet, { key: 'lyricAlign', label: '歌词对齐方式', options: LYRIC_ALIGNS });
    wrap.appendChild(npSet);

    /* ---------- 歌词翻译 ---------- */
    const transSec = this.section('歌词翻译', '优先使用网易云自带的官方译文；没有译文时，点歌词页的「翻译这首歌」才会调用你配置的模型，不会自动发起外部请求。');
    this.selectRow(transSec, { key: 'lyricLang', label: '歌词显示', options: LYRIC_LANGS, desc: '译文按界面语言生成：简体/繁体界面译成中文，英文界面译成英文' });
    this.toggleRow(transSec, { key: 'lyricRoman', label: '日语歌词罗马音注音', desc: '含假名的歌词行下方标注罗马字读音，方便跟唱' });
    const trRow = el('div', { class: 'settings__addrow settings__keyrow' });
    this.trBaseInput = el('input', { class: 'settings__input', type: 'text', spellcheck: 'false', placeholder: 'https://api.openai.com/v1', 'aria-label': '翻译服务地址' });
    this.trKeyInput = el('input', { class: 'settings__input', type: 'password', spellcheck: 'false', placeholder: 'API Key', 'aria-label': '翻译服务密钥' });
    this.trModelInput = el('input', { class: 'settings__input', type: 'text', spellcheck: 'false', placeholder: '模型名，如 gpt-4o-mini', 'aria-label': '翻译模型' });
    trRow.append(this.trBaseInput, this.trKeyInput, this.trModelInput);
    trRow.appendChild(el('button', { class: 'btn btn--primary', onclick: () => this.onSaveTranslate() }, [icon('check'), '保存翻译服务']));
    transSec.appendChild(trRow);
    this.trStatus = el('p', { class: 'settings__desc settings__proxystatus' });
    transSec.appendChild(this.trStatus);
    wrap.appendChild(transSec);

    /* ---------- 桌面歌词 ---------- */
    const dl = this.section('桌面歌词', '在桌面上显示一层置顶歌词，可锁定位置。');
    this.toggleRow(dl, { key: 'desktopLyric', label: '显示桌面歌词', desc: '在屏幕底部显示置顶歌词窗口' });
    // 歌词字体颜色
    const colorRow = el('div', { class: 'settings__item' });
    colorRow.appendChild(el('div', { class: 'settings__item-main' }, [
      el('span', { class: 'settings__item-label', text: '歌词字体颜色' }),
      el('div', { class: 'settings__item-desc', text: '未播放 / 已播放 / 阴影颜色' }),
    ]));
    const colorCtrl = el('div', { class: 'settings__item-ctrl' });
    this.dColorInputs = [];
    ['未播放', '已播放', '阴影'].forEach((name, i) => {
      const cur = (store.get('dLyricColors') || [])[i];
      const inp = el('input', { class: 'colorchip', type: 'color', 'aria-label': `${name}颜色`, value: toHex(cur) || '#ffffff' });
      inp.addEventListener('input', () => {
        const arr = (store.get('dLyricColors') || []).slice();
        arr[i] = inp.value;
        store.set({ dLyricColors: arr });
        window.dispatchEvent(new CustomEvent('guman:setting', { detail: { key: 'dLyricColors', value: arr } }));
      });
      this.dColorInputs.push(inp);
      colorCtrl.appendChild(inp);
    });
    colorRow.appendChild(colorCtrl);
    dl.appendChild(colorRow);
    this.segRow(dl, { key: 'dLyricAlign', label: '桌面歌词对齐方式', options: LYRIC_ALIGNS });
    this.toggleRow(dl, { key: 'dLyricBold', label: '桌面歌词加粗' });
    // 桌面歌词字号
    const sizeRow = el('div', { class: 'settings__item' });
    sizeRow.appendChild(el('div', { class: 'settings__item-main' }, [
      el('span', { class: 'settings__item-label', text: '桌面歌词字号' }),
      el('div', { class: 'settings__item-desc', text: '当前 ' + (store.get('dLyricSize') || 34) + ' px' }),
    ]));
    this.dSizeLabel = sizeRow.querySelector('.settings__item-desc');
    const sizeRange = el('input', {
      type: 'range', min: '20', max: '64', step: '1', value: String(store.get('dLyricSize') || 34),
      style: 'width:150px', 'aria-label': '桌面歌词字号',
    });
    sizeRange.addEventListener('input', () => {
      const v = Number(sizeRange.value);
      store.set({ dLyricSize: v });
      if (this.dSizeLabel) this.dSizeLabel.textContent = `当前 ${v} px`;
      window.dispatchEvent(new CustomEvent('guman:setting', { detail: { key: 'dLyricSize', value: v } }));
    });
    sizeRow.appendChild(sizeRange);
    dl.appendChild(sizeRow);
    this.toggleRow(dl, { key: 'dLyricLocked', label: '锁定桌面歌词', desc: '锁定后鼠标事件穿透，不会挡住桌面操作' });
    wrap.appendChild(dl);

    /* ---------- 列表设置 ---------- */
    const listSet = this.section('列表设置');
    this.toggleRow(listSet, { key: 'showSourceTag', label: '显示歌曲来源平台', desc: '在曲目名后标注来源平台' });
    this.toggleRow(listSet, { key: 'rememberScroll', label: '记住播放列表滚动位置', desc: '返回列表时恢复上次浏览位置' });
    this.toggleRow(listSet, { key: 'dblClickSwitch', label: '双击列表里的歌曲时自动切换到当前列表播放', desc: '双击直接用当前列表替换播放队列' });
    this.segRow(listSet, { key: 'addToQueuePos', label: '添加歌曲到播放列表的位置', options: [{ key: 'top', label: '顶部' }, { key: 'bottom', label: '底部' }] });
    wrap.appendChild(listSet);
    if (!(await this.paintGap(seq, wrap))) return;

    /* ---------- 下载设置 ---------- */
    const down = this.section('下载设置', '把在线歌曲连同歌词、封面落到本地，并登记进本地曲库；断网或上游接口失效时，下载过的歌照样能播、能收藏。');
    this.toggleRow(down, { key: 'downloadEnabled', label: '启用下载功能', desc: '在曲目行与歌词页显示下载按钮' });
    const pathRow = el('div', { class: 'settings__item' });
    pathRow.appendChild(el('div', { class: 'settings__item-main' }, [
      el('span', { class: 'settings__item-label', text: '下载路径' }),
      el('div', { class: 'settings__item-desc', text: '更改目录会把已下载的文件一起搬过去；未设置时保存在用户目录的 downloads 下' }),
    ]));
    this.pathVal = el('div', { class: 'settings__pathval', text: '读取中…' });
    const pathBtn = el('button', { class: 'btn btn--small', onclick: () => this.onPickDir() }, [icon('folder-plus'), '更改目录']);
    const pathOpen = el('button', { class: 'btn btn--small', onclick: () => this.onOpenDir() }, [icon('folder'), '打开目录']);
    pathRow.append(el('div', { class: 'settings__item-ctrl' }, [this.pathVal, pathOpen, pathBtn]));
    down.appendChild(pathRow);
    this.dlSeg = this.serverSeg(down, {
      label: '文件命名方式',
      options: NAMINGS,
      get: () => this.dlCfg && this.dlCfg.naming,
      set: async (v) => { this.dlCfg = await api.downloadConfig({ naming: v }); },
    });
    this.dlQuota = this.serverSeg(down, {
      label: '下载配额',
      options: QUOTAS,
      get: () => String(this.dlCfg ? this.dlCfg.quotaMb : 4096),
      set: async (v) => { this.dlCfg = await api.downloadConfig({ quotaMb: Number(v) }); this.loadDownload(); },
      desc: '超出配额时自动删除最早下载的歌曲，只删下载目录里由本软件登记的文件',
    });
    this.dlLyricToggle = this.serverToggle(down, {
      label: '同时保存歌词', desc: '在歌曲旁边落一份同名的 .lrc，播放时自动读取',
      get: () => !!(this.dlCfg && this.dlCfg.withLyric),
      set: async (v) => { this.dlCfg = await api.downloadConfig({ withLyric: v }); },
    });
    this.dlCoverToggle = this.serverToggle(down, {
      label: '同时保存封面', desc: '存成同名 .jpg，离线时封面不再回退占位图',
      get: () => !!(this.dlCfg && this.dlCfg.withCover),
      set: async (v) => { this.dlCfg = await api.downloadConfig({ withCover: v }); },
    });
    this.dlUsage = el('div', { class: 'settings__desc settings__proxystatus' });
    down.appendChild(this.dlUsage);
    this.dlList = el('div', { class: 'settings__list' });
    down.appendChild(this.dlList);
    down.appendChild(el('div', { class: 'settings__item-ctrl settings__actions' }, [
      el('button', { class: 'btn btn--small', onclick: () => this.loadDownload() }, [icon('refresh'), '刷新列表']),
      el('button', { class: 'btn btn--small', onclick: () => this.onClearDlTasks() }, '清除已完成的任务'),
    ]));
    wrap.appendChild(down);

    /* ---------- 可选组件 · FFmpeg ---------- */
    const ffSec = this.section('可选组件 · FFmpeg', 'FFmpeg 由你自备，仅用于把 moov 在文件尾的 MP4 重排为 faststart（可拖动进度）。只复制音视频流，不转码；未配置时不影响播放与启动，也不会自动下载。');
    this.toggleRow(ffSec, {
      key: 'ffmpegRemux',
      label: '启用 MP4 faststart 重排',
      desc: '关闭时后端直接返回 disabled，不启动任何子进程',
    });
    this.ffmpegInput = el('input', {
      class: 'settings__input', type: 'text', spellcheck: 'false',
      placeholder: 'FFmpeg 绝对路径，例如 C:\\ffmpeg\\bin\\ffmpeg.exe',
      'aria-label': 'FFmpeg 路径',
    });
    this.ffmpegInput.value = store.get('ffmpegPath') || '';
    const probeFfmpeg = async () => {
      const binPath = this.ffmpegInput.value.trim();
      store.set({ ffmpegPath: binPath });
      if (!binPath) {
        this.ffmpegNote.textContent = '未配置：重排不可用，播放不受影响';
        return;
      }
      this.ffmpegNote.textContent = '检测中…';
      try {
        const info = await api.ffmpegProbe(binPath);
        this.ffmpegNote.textContent = info.available
          ? `可用：${info.version || '已找到 FFmpeg'}`
          : `不可用：${info.reason || '未找到 FFmpeg'}`;
      } catch (e) {
        this.ffmpegNote.textContent = `检测失败：${e.message}`;
      }
    };
    ffSec.appendChild(el('div', { class: 'settings__addrow' }, [
      this.ffmpegInput,
      el('button', { class: 'btn', onclick: probeFfmpeg }, [icon('check'), '检测']),
    ]));

    this.remuxInput = el('input', {
      class: 'settings__input', type: 'text', spellcheck: 'false',
      placeholder: '待重排 MP4 绝对路径',
      'aria-label': '待重排 MP4 路径',
    });
    this.remuxOutput = el('input', {
      class: 'settings__input', type: 'text', spellcheck: 'false',
      placeholder: '输出路径（留空 = 同名 .faststart.mp4）',
      'aria-label': '重排输出路径',
    });
    const doRemux = async () => {
      const input = this.remuxInput.value.trim();
      const output = this.remuxOutput.value.trim()
        || (input ? input.replace(/\.mp4$/i, '') + '.faststart.mp4' : '');
      if (!input) {
        this.onToast('请填写待重排的 MP4 路径');
        return;
      }
      this.ffmpegNote.textContent = '重排中，最长等待 5 分钟…';
      try {
        const r = await api.ffmpegRemux(input, output, {
          enabled: !!store.get('ffmpegRemux'),
          ffmpegPath: this.ffmpegInput.value.trim(),
        });
        if (r.ok) {
          this.ffmpegNote.textContent = `重排完成：${r.output}`;
          this.onToast('MP4 已重排为 faststart');
        } else {
          this.ffmpegNote.textContent = `重排未执行：${r.reason}`;
          this.onToast(`重排失败：${r.reason}`);
        }
      } catch (e) {
        this.ffmpegNote.textContent = `重排失败：${e.message}`;
        this.onToast(`重排失败：${e.message}`);
      }
    };
    ffSec.appendChild(el('div', { class: 'settings__addrow' }, [
      this.remuxInput,
      this.remuxOutput,
      el('button', { class: 'btn', onclick: doRemux }, [icon('refresh'), '开始重排']),
    ]));
    this.ffmpegNote = el('div', { class: 'settings__desc settings__proxystatus', text: '未检测 FFmpeg' });
    ffSec.appendChild(this.ffmpegNote);
    wrap.appendChild(ffSec);

    /* ---------- 可选组件 · 插件 ---------- */
    this.pluginsSection = new PluginsSection({
      section: (title, desc) => this.section(title, desc),
      toggleRow: (sec, opts) => this.toggleRow(sec, opts),
      itemRow: (opts) => this.itemRow(opts),
      onToast: (message, ms, type) => this.onToast(message, ms, type),
    });
    this.pluginsSection.mount(wrap);

    /* ---------- 平台健康 ---------- */
    const healthSec = this.section('平台健康', '定时探测各平台的搜索与取链是否能通。非官方接口随时可能变更，这里记录「哪个平台、哪一步、从什么时候开始失败」，播放报错时可以先来这里对照。');
    this.healthToggle = this.serverToggle(healthSec, {
      label: '定时探测', desc: '关闭后只在手动检测时探测；离线模式本来就不会探测',
      get: () => !!(this.healthCfg && this.healthCfg.enabled),
      set: async (v) => { this.healthCfg = await api.healthConfig({ enabled: v }); },
    });
    this.healthSeg = this.serverSeg(healthSec, {
      label: '探测间隔',
      options: HEALTH_INTERVALS,
      get: () => String(this.healthCfg ? this.healthCfg.intervalMinutes : 30),
      set: async (v) => { this.healthCfg = await api.healthConfig({ intervalMinutes: Number(v) }); },
    });
    this.healthNote = el('div', { class: 'settings__desc settings__proxystatus', text: '等待首次探测结果…' });
    healthSec.appendChild(this.healthNote);
    this.healthList = el('div', { class: 'settings__list' });
    healthSec.appendChild(this.healthList);
    healthSec.appendChild(el('div', { class: 'settings__item-ctrl settings__actions' }, [
      el('button', { class: 'btn btn--small btn--primary', onclick: () => this.onHealthCheck() }, [icon('activity'), '立即检测全部平台']),
    ]));
    this.healthLogWrap = el('details', { class: 'settings__details' });
    this.healthLogWrap.appendChild(el('summary', { text: '故障记录' }));
    this.healthLog = el('div', { class: 'settings__list' });
    this.healthLogWrap.appendChild(this.healthLog);
    healthSec.appendChild(this.healthLogWrap);
    wrap.appendChild(healthSec);
    if (!(await this.paintGap(seq, wrap))) return;

    /* ---------- 存储（磁盘缓存） ---------- */
    const storeSec = this.section('存储', '封面、字体与接口响应会缓存在本地，加快二次加载。清理只删缓存，不影响登录状态、歌单、下载与音源配置。');
    this.cacheVal = el('div', { class: 'settings__pathval', text: '统计中…' });
    this.cacheBar = el('div', { class: 'cachebar' });
    this.cacheNote = el('div', { class: 'settings__item-desc', text: '正在读取缓存占用…' });
    const cacheRow = el('div', { class: 'settings__item' });
    cacheRow.appendChild(el('div', { class: 'settings__item-main' }, [
      el('span', { class: 'settings__item-label', text: '缓存占用' }),
      this.cacheNote,
      this.cacheBar,
    ]));
    const cacheRefresh = el('button', { class: 'btn btn--small', onclick: () => this.refreshCache() }, [icon('refresh'), '刷新']);
    const cacheClear = el('button', { class: 'btn btn--small btn--primary', onclick: () => this.onClearCache() }, [icon('trash'), '立即清理']);
    cacheRow.append(el('div', { class: 'settings__item-ctrl' }, [this.cacheVal, cacheRefresh, cacheClear]));
    storeSec.appendChild(cacheRow);

    // 上限存在主进程 cache-config.json（渲染层 localStorage 主进程读不到）
    const limitRow = el('div', { class: 'settings__item' });
    limitRow.appendChild(el('div', { class: 'settings__item-main' }, [
      el('span', { class: 'settings__item-label', text: '缓存上限' }),
      el('div', { class: 'settings__item-desc', text: '超过上限时自动清理，避免只增不减；选「不限制」则只在手动清理时释放' }),
    ]));
    this.cacheSeg = el('div', { class: 'seg', role: 'group', 'aria-label': '缓存上限' });
    limitRow.appendChild(this.cacheSeg);
    storeSec.appendChild(limitRow);
    wrap.appendChild(storeSec);

    /* ---------- 网络代理（用户自定义，默认不走代理） ---------- */
    const proxySec = this.section('网络代理', '音源的网络请求默认直连，不读取系统代理。仅当你的网络必须通过代理才能访问音源接口时，才需要填写；保存后立即生效，无需重启。');
    const proxyRow = el('div', { class: 'settings__addrow' });
    this.proxyInput = el('input', {
      class: 'settings__input', type: 'text', spellcheck: 'false',
      placeholder: 'http://127.0.0.1:7890（留空 = 不使用代理）', 'aria-label': '网络代理地址',
    });
    proxyRow.appendChild(this.proxyInput);
    this.proxySaveBtn = el('button', { class: 'btn btn--primary', onclick: () => this.onSaveProxy() }, [icon('check'), '保存代理']);
    proxyRow.appendChild(this.proxySaveBtn);
    proxySec.appendChild(proxyRow);
    this.proxyStatus = el('p', { class: 'settings__desc settings__proxystatus' });
    proxySec.appendChild(this.proxyStatus);
    wrap.appendChild(proxySec);

    /* ---------- QQ 音乐登录（官方网页扫码，替代 graph.qq.com 二维码流程） ---------- */
    const qqSec = this.section(
      'QQ 音乐登录',
      'QQ 原生取链需要账号登录态。点击「登录」后弹出浏览器窗口，用 QQ 音乐 App 扫码确认即可，与网易云账号互不影响、可同时在线；凭证只保存在本机用户目录，扫码确认后立即生效，无需重启。',
    );
    this.qqStatus = el('div', { class: 'settings__desc settings__proxystatus', text: '读取中…' });
    qqSec.appendChild(this.qqStatus);

    this.qqImgBox = el('div', { class: 'qr__img' }, [
      el('span', { class: 'qqlogin__placeholder', text: 'QQ' }),
    ]);
    this.qqQrStatus = el('div', { class: 'qr__status', text: '点击「登录 QQ 音乐」后才会打开官方扫码窗口。' });
    this.qqQrBox = el('div', { class: 'qr', hidden: true }, [
      this.qqImgBox,
      this.qqQrStatus,
      el('div', { class: 'qr__hint', text: '打开 QQ 音乐 App → 我的 → 右上角扫码，确认后自动登录。' }),
    ]);
    qqSec.appendChild(this.qqQrBox);

    this.qqLoginBtnLabel = el('span', { text: '登录 QQ 音乐' });
    this.qqLoginBtn = el('button', {
      class: 'btn btn--primary', onclick: () => this.loadQr(),
    }, [icon('user'), this.qqLoginBtnLabel]);
    this.qqClearBtn = el('button', {
      class: 'btn', onclick: () => this.onClearPlatformAuth(),
    }, [icon('trash'), '清除登录态']);
    qqSec.appendChild(el('div', { class: 'settings__item-ctrl settings__actions' }, [
      this.qqLoginBtn, this.qqClearBtn,
    ]));
    qqSec.appendChild(el('p', {
      class: 'settings__item-desc',
      text: '未登录时 QQ 曲目会自动走跨源兜底（找酷狗同曲）；登录后才尝试 QQ 原生音质。凭证不会发送到界面层以外的任何地方。',
    }));
    wrap.appendChild(qqSec);

    /* ---------- 音源管理 ---------- */
    const sourceSec = this.section('自定义源管理', '兼容 LX Music 自定义音源脚本。导入后启用，播放时会优先用音源取链；全部失败才降级官方接口。');
    const addRow = el('div', { class: 'settings__addrow' });
    this.urlInput = el('input', { class: 'settings__input', type: 'url', placeholder: '输入音源脚本 URL（如 https://…/xxx.js）', 'aria-label': '音源脚本 URL' });
    addRow.appendChild(this.urlInput);
    this.urlInstallBtn = el('button', { class: 'btn btn--primary', onclick: () => this.onInstallUrl() }, [icon('link'), '从 URL 安装']);
    addRow.appendChild(this.urlInstallBtn);
    this.fileInstallBtn = el('button', { class: 'btn', onclick: () => this.onImportFile() }, [icon('upload'), '导入本地 .js']);
    addRow.appendChild(this.fileInstallBtn);
    sourceSec.appendChild(addRow);
    this.sourceList = el('div', { class: 'settings__sourcelist' });
    this.sourceList.appendChild(el('div', { class: 'settings__empty' }, '正在读取音源…'));
    sourceSec.appendChild(this.sourceList);
    wrap.appendChild(sourceSec);

    /* ---------- 默认音源（自动同步） ---------- */
    const dsSec = this.section('默认音源', '出厂内置的社区音源（六音 / LX官方 / Flower / Huibq / JuheApi）。开启后会定时探测洛雪音源列表页，自动同步最新地址，无需手动导入；也能在「自定义源管理」里手动增删。');
    this.dsToggle = this.serverToggle(dsSec, {
      label: '定时探测并同步', desc: '关闭后只在手动更新时探测；自动导入失败时不影响播放',
      get: () => !!(this.dsCfg && this.dsCfg.autoEnabled),
      set: async (v) => { this.dsCfg = await api.soundSourcesConfig({ enabled: v }); this.renderSoundSources(); },
    });
    this.dsSeg = this.serverSeg(dsSec, {
      label: '探测间隔',
      options: PROBE_INTERVALS,
      get: () => String(this.dsCfg ? this.dsCfg.config.intervalMinutes : 360),
      set: async (v) => { this.dsCfg = await api.soundSourcesConfig({ intervalMinutes: Number(v) }); },
    });
    this.dsNote = el('div', { class: 'settings__desc settings__proxystatus', text: '读取中…' });
    dsSec.appendChild(this.dsNote);
    this.dsList = el('div', { class: 'settings__list' });
    dsSec.appendChild(this.dsList);
    dsSec.appendChild(el('div', { class: 'settings__item-ctrl settings__actions' }, [
      el('button', { class: 'btn btn--small btn--primary', onclick: () => this.onSoundSourcesProbe() }, [icon('refresh'), '立即更新音源列表']),
    ]));
    wrap.appendChild(dsSec);

    /* ---------- 播放与快捷键 ---------- */
    const helpSec = this.section('播放与快捷键', '支持系统媒体键与托盘控制。以下快捷键在非输入状态下生效。');
    SHORTCUTS.forEach(([key, desc]) => {
      helpSec.appendChild(el('div', { class: 'settings__item' }, [
        el('span', { class: 'meta-chip', text: key }),
        el('span', { class: 'settings__label', text: desc }),
      ]));
    });
    wrap.appendChild(helpSec);

    /* ---------- 关于 ---------- */
    const aboutSec = this.section('关于');
    const modeText = api.lastMode === 'online' ? '在线曲库（网易云）' : '离线示例曲库';
    // 版本号以 package.json 为单一来源（preload 暴露 app.getVersion()）
    // 主进程已改为只传裸版本；这里再剥一次前缀，避免旧版主进程带 v 时显示成「v v1.2.1」
    const ver = String((window.gm && window.gm.appVersion) || '1.0.0').replace(/^v/i, '');
    const platformRaw = String((window.gm && window.gm.platform) || '');
    const platformName = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[platformRaw] || platformRaw || '—';
    const electronVer = String((window.gm && window.gm.electronVersion) || '—');
    const runtimeText = window.gm && window.gm.devMode ? '开发模式' : '生产模式';
    const openUrl = (url) => { if (window.gm && window.gm.openExternal) window.gm.openExternal(url); };

    const about = el('div', { class: 'about' });
    const hero = el('div', { class: 'about__hero' });
    hero.appendChild(el('span', { class: 'about__aura', 'aria-hidden': 'true' }));
    hero.appendChild(el('div', { class: 'about__brand' }, [
      el('img', { class: 'about__logo', src: '/assets/icon.svg', alt: '', draggable: 'false' }),
      el('div', { class: 'about__brandtext' }, [
        el('div', { class: 'about__name' }, [
          el('span', { text: '孤男音乐' }),
          el('span', { class: 'about__ver', text: `v${ver}` }),
        ]),
        el('div', { class: 'about__tagline', text: '把曲库和声场，装进同一块屏幕。' }),
      ]),
    ]));
    hero.appendChild(el('p', {
      class: 'about__manifesto',
      text: '多平台搜索、洛雪音源、空间音频与逐字歌词——找到一首歌，也找到它该有的现场。',
    }));
    const chips = el('div', { class: 'about__chips' });
    ['多平台搜索', '洛雪音源', '空间音频', '逐字歌词', '实时频谱', '本地音乐'].forEach((t) => {
      chips.appendChild(el('span', { class: 'about__chip', text: t }));
    });
    hero.appendChild(chips);
    const actions = el('div', { class: 'about__actions' });
    [
      { label: 'GitHub', icon: 'github', href: 'https://github.com/kedamano/Lonely-Guy-Music' },
      { label: '下载最新版', icon: 'download', href: 'https://github.com/kedamano/Lonely-Guy-Music/releases' },
      { label: '问题反馈', icon: 'external', href: 'https://github.com/kedamano/Lonely-Guy-Music/issues' },
      { label: '点个 Star', icon: 'star', href: 'https://github.com/kedamano/Lonely-Guy-Music' },
    ].forEach((item) => {
      actions.appendChild(el('button', {
        class: 'btn btn--small about__action',
        type: 'button',
        onclick: () => openUrl(item.href),
      }, [icon(item.icon), item.label]));
    });
    hero.appendChild(actions);
    about.appendChild(hero);

    const meta = el('div', { class: 'about__meta' });
    [
      ['版本', `v${ver}`],
      ['运行模式', runtimeText],
      ['Electron', electronVer],
      ['平台', platformName],
      ['曲库模式', modeText],
    ].forEach(([label, value]) => {
      meta.appendChild(el('div', { class: 'about__meta-row' }, [
        el('span', { class: 'about__meta-label', text: label }),
        el('span', { class: 'about__meta-value', text: value }),
      ]));
    });
    about.appendChild(meta);

    // 日志目录：故障诊断时排查用
    const logRow = el('div', { class: 'settings__item about__logrow' }, [
      el('div', { class: 'settings__item-main' }, [
        el('div', { class: 'settings__item-label', text: '日志目录' }),
        el('div', { class: 'settings__item-desc', text: '运行日志仅保存在本机，排查故障时提供给开发者' }),
      ]),
      el('div', { class: 'settings__item-ctrl' }, [
        el('button', {
          class: 'btn btn--small',
          onclick: () => { if (window.gm && window.gm.openLogDir) window.gm.openLogDir(); },
        }, [icon('folder'), '打开']),
      ]),
    ]);
    about.appendChild(logRow);
    about.appendChild(el('p', {
      class: 'about__footnote',
      text: '在线曲库依赖第三方接口，仅供学习研究；本地音乐与自定义音源均在本机处理。',
    }));
    about.appendChild(el('div', { class: 'about__footer' }, [
      icon('star'),
      el('span', { text: 'MIT License' }),
      el('span', { class: 'about__dot', 'aria-hidden': 'true' }),
      el('span', { text: `© ${new Date().getFullYear()} 孤男音乐` }),
      el('span', { class: 'about__dot', 'aria-hidden': 'true' }),
      el('span', { text: '请支持正版音乐' }),
    ]));
    aboutSec.appendChild(about);
    wrap.appendChild(aboutSec);
  }

  /* ---------- 存储：磁盘缓存 ---------- */
  async refreshCache() {
    if (!(window.gm && window.gm.cacheStats)) {
      if (this.cacheVal) this.cacheVal.textContent = '不可用';
      if (this.cacheNote) this.cacheNote.textContent = '当前环境不支持缓存统计（仅桌面客户端可用）';
      return;
    }
    try {
      const s = await window.gm.cacheStats();
      this.cacheLimit = s.limitMB;
      if (this.cacheVal) this.cacheVal.textContent = fmtBytes(s.bytes);
      this.renderCacheBar(s);
      let extra = '';
      try {
        const m = await api.cacheStats();
        if (m) extra = `；内存缓存 ${m.images || 0} 张封面 / ${m.urls || 0} 条取链`;
      } catch (_) { /* 后端不可用时只显示磁盘部分 */ }
      if (this.cacheNote) {
        this.cacheNote.textContent = `上限 ${s.limitMB ? fmtBytes(s.limitMB * 1048576) : '不限制'}${extra}`;
      }
      this.renderCacheLimit(s.options || [], s.limitMB);
    } catch (e) {
      if (this.cacheVal) this.cacheVal.textContent = '统计失败';
      if (this.cacheNote) this.cacheNote.textContent = e.message || '无法读取缓存占用';
    }
  }

  // 上限按钮只在「选项或当前值变化」时重建，刷新占用不会闪一下
  renderCacheLimit(options, cur) {
    if (!this.cacheSeg) return;
    const sig = options.join(',') + '|' + cur;
    if (this.cacheSeg.__sig === sig) return;
    this.cacheSeg.__sig = sig;
    this.cacheSeg.innerHTML = '';
    options.forEach((mb) => {
      const b = el('button', {
        class: 'seg__btn' + (mb === cur ? ' is-active' : ''),
        text: mb ? fmtBytes(mb * 1048576) : '不限制',
      });
      b.addEventListener('click', async () => {
        try {
          await window.gm.setCacheLimit(mb);
          this.cacheSeg.querySelectorAll('.seg__btn').forEach((x) => x.classList.toggle('is-active', x === b));
          this.onToast(mb ? `缓存上限已设为 ${fmtBytes(mb * 1048576)}` : '已取消缓存上限');
          await this.refreshCache();
        } catch (e) {
          this.onToast('设置失败：' + e.message);
        }
      });
      this.cacheSeg.appendChild(b);
    });
  }

  // 借鉴 Coda StorageCapacityBar：已用/剩余分段进度条 + 图例圆点，缓存接近上限时转警示色
  renderCacheBar(s) {
    if (!this.cacheBar) return;
    const limitMB = s.limitMB;
    if (!limitMB) { this.cacheBar.innerHTML = ''; return; }
    const used = Math.min(s.bytes, limitMB * 1048576);
    const ratio = Math.max(0, Math.min(1, used / (limitMB * 1048576)));
    const pct = Math.round(ratio * 100);
    const warn = ratio >= 0.85;
    const track = el('div', { class: 'cachebar__track' }, [
      el('div', { class: 'cachebar__seg cachebar__seg-used', style: `width:${Math.max(2, ratio * 100)}%` }),
      el('div', { class: 'cachebar__seg cachebar__seg-free' }),
    ]);
    const legend = el('div', { class: 'cachebar__legend' }, [
      el('span', { class: 'cachebar__legend-item' }, [el('i', { class: 'cachebar__dot cachebar__dot--used' }), `已用 ${pct}%`]),
      el('span', { class: 'cachebar__legend-item' }, [el('i', { class: 'cachebar__dot cachebar__dot--free' }), `剩余 ${100 - pct}%`]),
    ]);
    const note = el('div', { class: 'cachebar__note', text: `${fmtBytes(used)} / ${fmtBytes(limitMB * 1048576)}` });
    this.cacheBar.innerHTML = '';
    this.cacheBar.classList.toggle('is-warn', warn);
    this.cacheBar.append(track, legend, note);
  }

  async onClearCache() {
    if (!(window.gm && window.gm.clearCache)) return;
    this.onToast('正在清理缓存…');
    try {
      const r = await window.gm.clearCache();
      // 后端的内存缓存（封面 LRU / 取链）也一并清掉，否则「清理」看起来没效果
      try { await api.clearCache(); } catch (_) { /* 后端不可用不影响磁盘清理 */ }
      await this.refreshCache();
      this.onToast(r && r.freed > 0 ? `已释放 ${fmtBytes(r.freed)}` : '缓存已清理');
    } catch (e) {
      this.onToast('清理失败：' + e.message);
    }
  }

  async load() {
    try {
      const { list, config } = await api.sources();
      this.sources = list || [];
      this.config = config || this.config;
      api.invalidateSources();
      if (this.qualitySelect) this.qualitySelect.value = this.config.quality || 'flac';
      if (this.proxyInput) this.proxyInput.value = this.config.proxy || '';
      this.renderProxyStatus();
      this.renderSources();
      // 缓存占用单独拉，失败不影响音源区块
      this.refreshCache();
    } catch (e) {
      this.sourceList.innerHTML = '';
      this.sourceList.appendChild(emptyState({
        iconName: 'alert', title: '音源列表加载失败', desc: e.message,
        actions: [el('button', { class: 'btn btn--small', onclick: () => this.load() }, [icon('refresh'), '重试'])],
      }));
    }
  }

  renderTranslateStatus() {    if (!this.trStatus) return;
    const c = this.translateCfg;
    this.trStatus.textContent = c && c.configured
      ? `当前状态：已配置 ${c.model}（密钥只保存在本机用户目录，不会下发到界面）`
      : '当前状态：未配置翻译服务，只有网易云自带译文的歌曲能显示译文';
  }

  async loadTranslate() {
    try {
      const c = await api.translateState();
      this.translateCfg = c || null;
      if (this.trBaseInput) this.trBaseInput.value = (c && c.baseUrl) || '';
      if (this.trModelInput) this.trModelInput.value = (c && c.model) || '';
      if (this.trKeyInput) this.trKeyInput.placeholder = c && c.configured ? '已保存（留空则不修改）' : 'API Key';
      this.renderTranslateStatus();
    } catch (_) { /* 探测失败不影响设置页其余部分 */ }
  }

  async onSaveTranslate() {
    const base = this.trBaseInput.value.trim();
    const key = this.trKeyInput.value.trim();
    const model = this.trModelInput.value.trim();
    if (!base || !model) return this.onToast('请填写服务地址与模型名');
    if (!key && !(this.translateCfg && this.translateCfg.configured)) return this.onToast('请填写 API Key');
    try {
      const saved = await api.translateSave({ baseUrl: base, model, apiKey: key || undefined });
      this.translateCfg = saved;
      this.trKeyInput.value = '';
      this.renderTranslateStatus();
      this.onToast('翻译服务已保存');
    } catch (e) {
      this.onToast('保存失败：' + e.message);
    }
  }

  renderSources() {
    this.sourceList.innerHTML = '';
    if (!this.sources.length) {
      this.sourceList.appendChild(emptyState({
        iconName: 'link', title: '暂无自定义音源',
        desc: '导入本地 .js 或从 URL 安装音源脚本。未安装时仍可使用官方接口或离线示例。',
      }));
      return;
    }
    const frag = document.createDocumentFragment();
    this.sources.forEach((s, i) => {
      const platforms = Object.entries(s.sources || {})
        .filter(([, v]) => v.qualitys && v.qualitys.length)
        .map(([k]) => PLATFORM_LABEL[k] || k)
        .join(' · ');
      const card = el('div', { class: 'sourcecard' + (s.enabled ? '' : ' is-disabled') });
      const head = el('div', { class: 'sourcecard__head' });
      const titleRow = el('div', { class: 'sourcecard__title' });
      const order = el('div', {
        class: 'sourcecard__order',
        title: '音源优先级：数字越小越先尝试',
      }, String(i + 1));
      titleRow.appendChild(order);
      const nameWrap = el('div', { class: 'sourcecard__namewrap' });
      nameWrap.appendChild(el('div', { class: 'sourcecard__name' }, s.name));
      if (s.updateAlert) {
        nameWrap.appendChild(el('span', { class: 'sourcecard__badge' }, '有更新'));
      }
      titleRow.appendChild(nameWrap);

      const orderBtns = el('div', { class: 'sourcecard__order-btns' });
      const mkMove = (dir, label, iconName) => {
        const b = el('button', {
          class: 'btn btn--icon btn--ghost',
          type: 'button',
          title: label,
          'aria-label': label,
          disabled: dir < 0 ? i === 0 : i === this.sources.length - 1,
        }, [icon(iconName)]);
        b.addEventListener('click', () => this.moveSource(i, dir));
        return b;
      };
      orderBtns.appendChild(mkMove(-1, `上移 ${s.name}`, 'chevron-up'));
      orderBtns.appendChild(mkMove(1, `下移 ${s.name}`, 'chevron-down'));
      titleRow.appendChild(orderBtns);

      const meta = el('div', { class: 'sourcecard__meta' });
      if (s.version) meta.appendChild(el('span', {}, `v${s.version}`));
      if (s.author) meta.appendChild(el('span', {}, s.author));
      if (platforms) meta.appendChild(el('span', { class: 'sourcecard__platforms' }, platforms));
      if (s.error) meta.appendChild(el('span', { class: 'sourcecard__error' }, [icon('alert'), '初始化失败']));
      if ((s.userVariables || []).length) {
        const missing = (s.userVariables || []).filter((v) => v.required && !(s.userVariableSet || []).includes(v.key));
        meta.appendChild(el('span', {
          class: missing.length ? 'sourcecard__error' : 'sourcecard__ok',
        }, [icon(missing.length ? 'alert' : 'check'), missing.length ? `${missing.length} 项待配置` : '变量已配置']));
      }
      head.appendChild(meta);
      card.appendChild(head);

      if (s.description) card.appendChild(el('div', { class: 'sourcecard__desc' }, s.description));

      if (s.updateAlert) card.appendChild(this.renderAlert(s));
      if ((s.userVariables || []).length) card.appendChild(this.renderVars(s));

      const actions = el('div', { class: 'sourcecard__actions' });
      const toggle = el('label', { class: 'toggle' });
      const cb = el('input', { type: 'checkbox', 'aria-label': `启用 ${s.name}` });
      cb.checked = !!s.enabled;
      cb.addEventListener('change', () => this.onToggle(s.id, cb.checked));
      toggle.appendChild(cb);
      toggle.appendChild(el('span', { class: 'toggle__slider' }));
      actions.appendChild(toggle);
      actions.appendChild(el('span', { class: 'muted', text: s.enabled ? '已启用' : '已停用' }));
      actions.appendChild(el('button', { class: 'btn btn--small btn--danger', onclick: () => this.onRemove(s.id) }, [icon('trash'), '删除']));
      card.appendChild(actions);

      frag.appendChild(card);
    });
    this.sourceList.appendChild(frag);
  }

  // 更新提醒：log 来自第三方脚本，只能用 textContent 写入，禁止当 HTML 解析。
  renderAlert(s) {
    const a = s.updateAlert || {};
    const box = el('div', { class: 'sourcealert' });
    box.appendChild(el('div', { class: 'sourcealert__title' }, [icon('cloud'), '音源作者提示']));
    box.appendChild(el('div', { class: 'sourcealert__body', text: a.log || '' }));
    const foot = el('div', { class: 'sourcealert__foot' });
    if (a.updateUrl) {
      foot.appendChild(el('a', {
        class: 'btn btn--small btn--ghost',
        href: a.updateUrl,
        target: '_blank',
        rel: 'noopener noreferrer',
      }, [icon('link'), '查看更新']));
    } else {
      foot.appendChild(el('a', {
        class: 'btn btn--small btn--ghost',
        href: '#',
        onclick: (e) => {
          e.preventDefault();
          this.ignoreAlert(s.updateAlertKey);
        },
      }, '不再提示'));
    }
    box.appendChild(foot);
    return box;
  }

  ignoreAlert(key) {
    if (!key) return;
    const raw = localStorage.getItem('guman.alertIgnored');
    let list = [];
    try { list = JSON.parse(raw || '[]'); } catch { list = []; }
    if (!Array.isArray(list)) list = [];
    if (!list.includes(key)) list.push(key);
    localStorage.setItem('guman.alertIgnored', JSON.stringify(list.slice(-50)));
    this.sources = this.sources.map((x) => (x.updateAlertKey === key ? { ...x, updateAlert: null } : x));
    this.renderSources();
    this.onToast('已忽略这条提示');
  }

  // 用户变量表单（@userVariables，孤男扩展）。password 只写不读，留空 = 保持原值。
  renderVars(s) {
    const box = el('div', { class: 'sourcevars' });
    const values = s.userVariableValues || {};
    const set = new Set(s.userVariableSet || []);
    const inputs = {};

    box.appendChild(el('div', { class: 'sourcevars__title' }, [icon('settings'), '音源参数']));

    (s.userVariables || []).forEach((v) => {
      const field = el('label', { class: 'sourcevars__field' });
      const labelText = el('span', { class: 'sourcevars__label' }, v.label || v.key);
      if (v.required) labelText.appendChild(el('em', { class: 'sourcevars__req' }, '必填'));
      field.appendChild(labelText);

      let input;
      if (v.type === 'select') {
        input = el('select', { class: 'settings__select sourcevars__input' });
        (v.options || []).forEach((o) => {
          const opt = el('option', { value: o.value }, o.label);
          if (String(values[v.key] ?? v.default) === o.value) opt.selected = true;
          input.appendChild(opt);
        });
      } else if (v.type === 'checkbox') {
        input = el('input', { type: 'checkbox', class: 'sourcevars__checkbox' });
        input.checked = !!values[v.key];
      } else if (v.type === 'number') {
        input = el('input', { type: 'number', class: 'settings__input sourcevars__input', value: values[v.key] ?? v.default ?? 0 });
      } else {
        input = el('input', {
          type: v.type === 'password' ? 'password' : 'text',
          class: 'settings__input sourcevars__input',
          placeholder: v.type === 'password'
            ? (set.has(v.key) ? '已设置，留空保持不变' : (v.placeholder || '请输入'))
            : (v.placeholder || ''),
          value: v.type === 'password' ? '' : (values[v.key] ?? ''),
          autocomplete: 'off',
        });
      }
      field.appendChild(input);
      if (v.description) field.appendChild(el('span', { class: 'sourcevars__hint' }, v.description));

      inputs[v.key] = { input, spec: v };
      box.appendChild(field);
    });

    const bar = el('div', { class: 'sourcevars__actions' });
    const save = el('button', { class: 'btn btn--small btn--primary' }, [icon('check'), '保存参数']);
    save.addEventListener('click', () => this.onSaveVars(s, inputs, save));
    bar.appendChild(save);
    box.appendChild(bar);
    return box;
  }

  async onSaveVars(s, inputs, btn) {
    const values = {};
    for (const [key, { input, spec }] of Object.entries(inputs)) {
      values[key] = spec.type === 'checkbox' ? input.checked
        : spec.type === 'number' ? Number(input.value)
          : input.value;
    }
    btn.disabled = true;
    btn.textContent = '保存中…';
    try {
      const r = await api.setSourceVariables(s.id, values);
      const idx = this.sources.findIndex((x) => x.id === r.id);
      if (idx >= 0) this.sources[idx] = r;
      api.invalidateSources();
      this.renderSources();
      this.onToast(r.error ? `已保存，但音源初始化失败：${r.error}` : '参数已保存，音源已热重载');
    } catch (e) {
      btn.disabled = false;
      btn.textContent = '保存参数';
      this.onToast('保存失败：' + e.message);
    }
  }

  // 音源优先级：只允许上下移动一格，避免拖拽实现带来的可访问性问题。
  async moveSource(index, delta) {
    const next = index + delta;
    if (next < 0 || next >= this.sources.length) return;
    const list = this.sources.slice();
    [list[index], list[next]] = [list[next], list[index]];
    const prev = this.sources;
    this.sources = list;
    this.renderSources();
    try {
      await api.reorderSources(list.map((x) => x.id));
      this.onToast(`「${list[next].name}」提至第 ${next + 1} 位`);
    } catch (e) {
      this.sources = prev;
      this.renderSources();
      this.onToast('调整优先级失败：' + e.message);
    }
  }

  async onQualityChange() {
    const q = this.qualitySelect.value;
    try {
      await api.setQuality(q);
      store.set({ sourceQuality: q });
      this.onToast(`默认音质已设为 ${QUALITIES.find((x) => x.key === q)?.label || q}`);
    } catch (e) {
      this.onToast('设置音质失败：' + e.message);
    }
  }

  onLyricBgChange() {
    const v = this.lyricBgSelect.value;
    store.set({ lyricBg: v });
    window.dispatchEvent(new Event('guman:lyricbgchange'));
    this.onToast(`歌词背景已设为 ${LYRIC_BGS.find((x) => x.key === v)?.label || v}`);
  }

  async onPickDir() {
    if (!window.gm?.pickDownloadDir) return this.onToast('当前环境不支持选择目录');
    try {
      const dir = await window.gm.pickDownloadDir();
      if (!dir) return;
      const cfg = await api.downloadConfig({ dir });
      this.dlCfg = cfg;
      this.pathVal.textContent = cfg.activeDir || dir;
      this.onToast('下载路径已更新，已有文件正在/已经迁移');
      this.loadDownload();
    } catch (e) {
      this.onToast('选择目录失败：' + e.message);
    }
  }

  async onOpenDir() {
    if (!window.gm?.openDownloadDir) return this.onToast('当前环境不支持打开目录');
    try {
      const r = await window.gm.openDownloadDir();
      if (r && r.error) this.onToast('打开失败：' + r.error);
    } catch (e) { this.onToast('打开失败：' + e.message); }
  }

  async onClearDlTasks() {
    try {
      await api.downloadClear();
      const d = await api.downloadList();
      this.applyDownload(d);
      this.onToast('已清除完成的任务');
    } catch (e) { this.onToast('清除失败：' + e.message); }
  }

  async loadDownload() {
    try {
      const d = await api.downloadList();
      this.applyDownload(d);
    } catch (_) {
      if (this.dlUsage) this.dlUsage.textContent = '下载信息读取失败（不影响播放）';
    }
  }

  applyDownload(d) {
    this.dlCfg = d.config || this.dlCfg;
    if (this.pathVal) this.pathVal.textContent = (this.dlCfg && this.dlCfg.activeDir) || '—';
    [this.dlSeg, this.dlQuota].forEach((s) => s && s.paint && s.paint());
    [this.dlLyricToggle, this.dlCoverToggle].forEach((s) => s && s.paint && s.paint());
    if (this.dlUsage) {
      // bytes 与 quotaMb 单位不同：统一换算成 MB 再展示，超过 1GB 改说 GB
      const fmtMB = (n) => (n >= 1024 ? `${(n / 1024).toFixed(1)} GB` : `${n.toFixed(1)} MB`);
      const q = Number(this.dlCfg && this.dlCfg.quotaMb) || 0;
      const running = (d.tasks || []).filter((t) => t.state === 'downloading' || t.state === 'queued').length;
      this.dlUsage.textContent = `已下载 ${d.count} 首 · 占用 ${fmtMB((d.bytes || 0) / 1048576)}`
        + (q ? ` / 配额 ${fmtMB(q)}` : ' / 未设配额')
        + (running ? ` · ${running} 首正在下载` : '');
    }
    if (!this.dlList) return;
    this.dlList.innerHTML = '';
    if (!(d.items || []).length) {
      this.dlList.appendChild(el('div', { class: 'settings__desc', text: '还没有下载过歌曲。在曲目行右键或播放条的下载按钮里保存。' }));
      return;
    }
    d.items.slice(0, 50).forEach((it) => {
      this.dlList.appendChild(this.itemRow({
        name: it.name,
        meta: `${it.artist || ''} · ${(it.size / 1048576).toFixed(1)} MB · ${new Date(it.at).toLocaleDateString()}`
          + `${it.hasLyric ? ' · 有歌词' : ''}${it.hasCover ? ' · 有封面' : ''}`,
        actions: [
          el('button', {
            class: 'btn btn--small', text: '播放',
            onclick: () => window.dispatchEvent(new CustomEvent('guman:playlibrary', { detail: { id: it.id } })),
          }),
          el('button', {
            class: 'btn btn--small', text: '删除',
            onclick: async () => {
              const ok = window.confirm(`删除《${it.name}》的本地文件？`);
              if (!ok) return;
              try {
                await api.downloadRemove(it.id);
                await this.loadDownload();
                window.dispatchEvent(new CustomEvent('guman:librarychange'));
                this.onToast('已删除本地文件');
              } catch (e) { this.onToast('删除失败：' + e.message); }
            },
          }),
        ],
      }));
    });
    this.refreshLang();
  }

  // 后端托管列表的通用一行（下载清单 / 平台状态都用它）
  itemRow({ name, meta, actions = [], dot = '' }) {
    const row = el('div', { class: 'itemrow' });
    if (dot) row.appendChild(el('span', { class: `health-dot is-${dot}` }));
    row.appendChild(el('div', { class: 'itemrow__main' }, [
      el('span', { class: 'itemrow__name', text: name }),
      meta ? el('span', { class: 'itemrow__meta', text: meta }) : null,
    ]));
    actions.forEach((a) => row.appendChild(a));
    return row;
  }

  async loadSoundSources() {
    try {
      const d = await api.soundSources();
      this.dsCfg = d;
      this.renderSoundSources();
    } catch (_) {
      if (this.dsNote) this.dsNote.textContent = '默认音源状态读取失败（不影响播放）';
    }
  }

  renderSoundSources() {
    const h = this.dsCfg;
    if (!h) return;
    [this.dsToggle].forEach((s) => s && s.paint && s.paint());
    [this.dsSeg].forEach((s) => s && s.paint && s.paint());
    if (this.dsNote) {
      const at = h.lastProbeAt ? new Date(h.lastProbeAt).toLocaleString() : '';
      this.dsNote.textContent = h.lastProbeAt
        ? `上次探测：${at}${h.lastProbeError ? `　失败：${h.lastProbeError}` : '　成功'}`
          + `${h.updatedAt ? `　页面更新于 ${h.updatedAt}` : ''}`
          + (h.config.enabled ? `　每 ${h.config.intervalMinutes} 分钟自动同步` : '　定时探测已关闭')
        : '还没有探测结果，可点下方「立即更新音源列表」。';
    }
    if (!this.dsList) return;
    this.dsList.innerHTML = '';
    const frag = document.createDocumentFragment();
    (h.sources || []).forEach((s) => {
      const status = !s.imported ? '未导入' : (s.upToDate ? '已是最新' : '地址已更新');
      const dot = !s.imported ? 'unknown' : (s.upToDate ? 'ok' : 'warn');
      frag.appendChild(this.itemRow({
        dot,
        name: `${s.name} · ${status}`,
        meta: `${s.maintainer ? s.maintainer + '　' : ''}${s.url}`,
      }));
    });
    this.dsList.appendChild(frag);
    this.refreshLang();
  }

  async onSoundSourcesProbe() {
    if (this.dsNote) this.dsNote.textContent = '正在探测洛雪音源列表页…';
    try {
      const r = await api.soundSourcesProbe(true);
      this.dsCfg = r;
      this.renderSoundSources();
      const synced = r.sync || {};
      const added = (synced.imported || []).length + (synced.updated || []).length;
      this.onToast(added ? `已同步 ${added} 个音源` : '音源列表已是最新');
    } catch (e) {
      if (this.dsNote) this.dsNote.textContent = `探测失败：${e.message}`;
    }
  }

  async onHealthCheck() {
    if (this.healthNote) this.healthNote.textContent = '正在并发探测六个平台，请稍候…';
    try {
      const r = await api.healthCheck(true);
      this.health = r;
      this.renderHealth();
      this.onToast('平台检测完成');
    } catch (e) {
      if (this.healthNote) this.healthNote.textContent = `检测失败：${e.message}`;
    }
  }

  async loadHealth() {
    try {
      const d = await api.platformHealth();
      this.health = d;
      this.renderHealth();
    } catch (_) {
      if (this.healthNote) this.healthNote.textContent = '健康状态读取失败（不影响播放）';
    }
  }

  renderHealth() {
    const h = this.health;
    if (!h) return;
    this.healthCfg = h.config || this.healthCfg;
    [this.healthSeg].forEach((s) => s && s.paint && s.paint());
    if (this.healthToggle) this.healthToggle.paint();
    if (this.healthNote) {
      const at = h.lastCycleAt ? new Date(h.lastCycleAt).toLocaleString() : '';
      this.healthNote.textContent = h.probed
        ? `上次探测：${at}　正常 ${h.platforms.filter((p) => p.state === 'ok').length} / 受限 ${h.summary.warn} / 不可用 ${h.summary.broken}`
          + (h.config.enabled ? `　每 ${h.config.intervalMinutes} 分钟自动探测一次` : '　定时探测已关闭')
        : '还没有探测结果。离线模式不会自动探测，可点下方「立即检测」。';
    }
    if (!this.healthList) return;
    this.healthList.innerHTML = '';
    const frag = document.createDocumentFragment();
    (h.platforms || []).forEach((p) => {
      const stages = p.stages || {};
      const detail = Object.entries(stages).map(([name, s]) => {
        const label = name === 'search' ? '搜索' : name === 'url' ? '取链' : name;
        return `${label}：${s.ok ? `通过${s.detail ? `（${s.detail}）` : ''}` : `失败（${s.error || '未知原因'}）`}`;
      }).join('　');
      frag.appendChild(this.itemRow({
        dot: p.state,
        name: `${p.label} · ${HEALTH_LABELS[p.state] || p.state}`,
        meta: `${p.sample ? `探测曲目《${p.sample.name}》　` : ''}`
          + `${new Date(p.checkedAt).toLocaleString()}　${(p.ms / 1000).toFixed(1)}s`
          + (p.note ? `　${p.note}` : '')
          + (p.lastOkAt ? `　上次正常：${new Date(p.lastOkAt).toLocaleString()}` : '')
          + (detail ? `\n${detail}` : ''),
      }));
    });
    this.healthList.appendChild(frag);
    if (this.healthLog) {
      this.healthLog.innerHTML = '';
      const logFrag = document.createDocumentFragment();
      (h.log || []).slice(0, 20).forEach((e) => {
        logFrag.appendChild(el('div', {
          class: 'itemrow__meta',
          text: `${new Date(e.at).toLocaleString()}　${(h.platforms.find((p) => p.key === e.platform) || {}).label || e.platform}`
            + `　${HEALTH_LABELS[e.from] || e.from} → ${HEALTH_LABELS[e.to] || e.to}${e.reason ? `　${e.reason}` : ''}`,
        }));
      });
      if (!(h.log || []).length) logFrag.appendChild(el('div', { class: 'settings__desc', text: '暂无状态迁移记录' }));
      this.healthLog.appendChild(logFrag);
    }
    this.refreshLang();
  }

  renderProxyStatus() {
    if (!this.proxyStatus) return;
    const p = this.config.proxy;
    this.proxyStatus.textContent = p
      ? `当前状态：已启用代理 ${p}（音源网络请求将经过该代理）`
      : '当前状态：未使用代理，音源请求直连';
  }

  async onSaveProxy() {
    const v = this.proxyInput.value.trim();
    this.proxySaveBtn.disabled = true;
    try {
      const r = await api.setProxy(v);
      this.config.proxy = r.proxy || '';
      this.renderProxyStatus();
      this.onToast(v ? `已启用代理：${r.proxy}` : '已关闭代理（恢复直连）');
    } catch (e) {
      this.onToast('保存失败：' + e.message);
    } finally {
      this.proxySaveBtn.disabled = false;
    }
  }

  /* ---------- 平台登录态（QQ 音乐） ---------- */
  qqQrToken = '';
  qqQrCtx = '';
  qqPollTimer = null;

  setQrStatus(node, text, cls = '') {
    if (!node) return;
    node.className = 'qr__status ' + cls;
    node.textContent = text;
  }

  stopQrPolling() {
    if (this.qqPollTimer) { clearInterval(this.qqPollTimer); this.qqPollTimer = null; }
    this.qqQrToken = '';
    this.qqQrCtx = '';
  }

  async loadPlatformAuth() {
    try {
      this.authState = await api.platformAuth();
    } catch (_) {
      this.authState = { tx: { configured: false, uin: '', updatedAt: 0 } };
    }
    this.renderPlatformAuth();
  }

  renderPlatformAuth() {
    if (!this.qqStatus) return;
    const tx = (this.authState && this.authState.tx) || {};
    if (tx.configured) {
      const at = tx.updatedAt ? new Date(tx.updatedAt).toLocaleString() : '未知时间';
      this.qqStatus.textContent = `当前状态：已登录 · uin ${tx.uin || '****'} · 更新于 ${at}。QQ 曲目将优先取原生音质。`;
      this.qqStatus.classList.add('is-ok');
    } else {
      this.qqStatus.textContent = '当前状态：未登录 · QQ 曲目暂走跨源兜底（找酷狗同曲）。';
      this.qqStatus.classList.remove('is-ok');
    }
    if (this.qqLoginBtnLabel) {
      this.qqLoginBtnLabel.textContent = tx.configured ? '重新登录 QQ 音乐' : '登录 QQ 音乐';
    }
    if (this.qqClearBtn) this.qqClearBtn.disabled = !tx.configured;
  }

  async onClearPlatformAuth() {
    if (this.qqClearBtn) this.qqClearBtn.disabled = true;
    try {
      this.stopQrPolling();
      if (this.qqQrBox) this.qqQrBox.hidden = true;
      if (this.qqImgBox) this.qqImgBox.innerHTML = '';
      this.authState = await api.platformAuthClear();
      this.renderPlatformAuth();
      this.refreshLang();
      this.onToast('已清除 QQ 登录态，恢复跨源兜底');
    } catch (e) {
      this.onToast('清除失败：' + (e.message || '接口不可用'), 4500, 'error');
    } finally {
      if (this.qqClearBtn) this.qqClearBtn.disabled = !this.authState?.tx?.configured;
    }
  }

  async loadQr() {
    if (this._qqOpening) return;
    this._qqOpening = true;
    this.stopQrPolling();
    if (!this.qqImgBox) {
      this._qqOpening = false;
      return;
    }
    if (this.qqQrBox) this.qqQrBox.hidden = false;
    if (this.qqLoginBtn) this.qqLoginBtn.disabled = true;
    if (this.qqLoginBtnLabel) this.qqLoginBtnLabel.textContent = '正在打开登录窗口…';
    this.qqImgBox.innerHTML = '';
    this.qqImgBox.appendChild(el('span', { class: 'spinner' }));
    this.setQrStatus(this.qqQrStatus, '正在打开登录窗口…', 'is-wait');
    this.refreshLang();
    try {
      const d = await api.qqQrStart();
      if (!d?.qrToken) throw new Error('未取得二维码令牌');
      this.qqImgBox.innerHTML = '';
      this.qqImgBox.appendChild(el('span', { class: 'qr__browser-hint', text: '浏览器窗口已弹出，请在其中扫码确认' }));
      this.qqQrToken = d.qrToken;
      this.qqQrCtx = d.__context__ || '';
      this.setQrStatus(this.qqQrStatus, '等待扫码 · 请在弹出的浏览器窗口中完成确认', 'is-wait');
      if (this.qqLoginBtnLabel) {
        this.qqLoginBtnLabel.textContent = this.authState?.tx?.configured
          ? '重新登录 QQ 音乐' : '登录 QQ 音乐';
      }
      this.qqPollTimer = setInterval(() => this.pollQr(), 2000);
    } catch (e) {
      this.stopQrPolling();
      this.qqImgBox.innerHTML = '';
      this.qqImgBox.appendChild(el('span', { class: 'qqlogin__placeholder', text: '!' }));
      this.setQrStatus(this.qqQrStatus, e.message || '登录窗口打开失败', '');
      if (this.qqLoginBtnLabel) {
        this.qqLoginBtnLabel.textContent = this.authState?.tx?.configured
          ? '重新登录 QQ 音乐' : '登录 QQ 音乐';
      }
    } finally {
      this._qqOpening = false;
      if (this.qqLoginBtn) this.qqLoginBtn.disabled = false;
      this.refreshLang();
    }
  }

  async pollQr() {
    if (!this.qqQrToken) return;
    let d;
    try {
      d = await api.qqQrCheck(this.qqQrToken, this.qqQrCtx);
    } catch (e) {
      this.setQrStatus(this.qqQrStatus, e.message || '登录状态查询失败', '');
      return;
    }
    if (d?.status === 'QR_CLOSED') {
      this.stopQrPolling();
      this.setQrStatus(this.qqQrStatus, '登录窗口已关闭，可再次点击登录。', '');
      if (this.qqLoginBtn) this.qqLoginBtn.disabled = false;
      if (this.qqLoginBtnLabel) {
        this.qqLoginBtnLabel.textContent = this.authState?.tx?.configured
          ? '重新登录 QQ 音乐' : '登录 QQ 音乐';
      }
      this.refreshLang();
      return;
    }
    if (d?.loggedIn) {
      this.stopQrPolling();
      if (this.qqQrBox) this.qqQrBox.hidden = true;
      this.setQrStatus(this.qqQrStatus, '登录成功', 'is-ok');
      this.authState = await api.platformAuth();
      this.renderPlatformAuth();
      this.refreshLang();
      this.onToast('QQ 登录成功，播放时立即生效');
      return;
    }
    this.setQrStatus(this.qqQrStatus, d?.text || '等待扫码…', d?.cls || 'is-wait');
  }

  async onImportFile() {
    if (window.gm?.openFileDialog) {
      try {
        const fp = await window.gm.openFileDialog({ filters: [{ name: '音源脚本', extensions: ['js'] }] });
        if (!fp) return;
        this.onToast('正在导入音源…');
        const r = await api.loadSource({ path: fp });
        this.mergeSource(r);
        this.onToast(`已导入「${r.name}」`);
      } catch (e) {
        this.onToast('导入失败：' + e.message);
      }
      return;
    }
    if (!this.installFile) {
      this.installFile = el('input', { type: 'file', accept: '.js,text/javascript', style: 'display:none' });
      this.installFile.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
          this.onToast('正在导入音源…');
          const code = await file.text();
          const r = await api.loadSource({ code });
          this.mergeSource(r);
          this.onToast(`已导入「${r.name}」`);
        } catch (err) {
          this.onToast('导入失败：' + err.message);
        }
      });
      document.body.appendChild(this.installFile);
    }
    this.installFile.click();
  }

  async onInstallUrl() {
    const url = this.urlInput.value.trim();
    if (!url) return this.onToast('请输入音源脚本 URL');
    if (!/^https?:\/\//i.test(url)) return this.onToast('URL 需以 http(s):// 开头');
    this.urlInstallBtn.disabled = true;
    const oldHTML = this.urlInstallBtn.innerHTML;
    this.urlInstallBtn.textContent = '正在下载…';
    try {
      const r = await api.loadSource({ url });
      this.mergeSource(r);
      this.urlInput.value = '';
      this.onToast(`已安装「${r.name}」`);
    } catch (e) {
      this.onToast('安装失败：' + e.message);
    } finally {
      this.urlInstallBtn.disabled = false;
      this.urlInstallBtn.innerHTML = oldHTML;
    }
  }

  mergeSource(r) {
    this.sources = this.sources.filter((s) => s.id !== r.id).concat(r);
    api.invalidateSources();
    this.renderSources();
  }

  async onToggle(id, enabled) {
    try {
      const r = await api.toggleSource(id, enabled);
      const idx = this.sources.findIndex((s) => s.id === r.id);
      if (idx >= 0) this.sources[idx] = r;
      api.invalidateSources();
      this.renderSources();
      this.onToast(enabled ? '音源已启用' : '音源已停用');
    } catch (e) {
      this.onToast('切换失败：' + e.message);
      this.load();
    }
  }

  async onRemove(id) {
    if (!confirm('确定删除这个音源？')) return;
    try {
      await api.removeSource(id);
      this.sources = this.sources.filter((s) => s.id !== id);
      api.invalidateSources();
      this.renderSources();
      this.onToast('已删除');
    } catch (e) {
      this.onToast('删除失败：' + e.message);
    }
  }
}

// 字节数 → 易读文本（存储区展示缓存占用）
function fmtBytes(n) {
  const v = Math.max(0, Number(n) || 0);
  if (v < 1024) return `${v} B`;
  if (v < 1048576) return `${(v / 1024).toFixed(0)} KB`;
  if (v < 1073741824) return `${(v / 1048576).toFixed(1)} MB`;
  return `${(v / 1073741824).toFixed(2)} GB`;
}

// 颜色输入框只接受 #rrggbb；设置里可能存了 rgba()，统一转 hex
function toHex(c) {
  if (!c) return '';
  if (c.startsWith('#')) return c.slice(0, 7);
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (!m) return '';
  const [r, g, b] = m[1].split(',').map((x) => parseInt(x, 10));
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}
