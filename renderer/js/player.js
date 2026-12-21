// 播放引擎：Web Audio 队列播放、图形均衡器、实时分析、睡眠淡出、队列管理
import { api } from './api.js';
import { attachTranslation, parseLyricAuto } from './lyrics.js';
import { attachRomanization } from './lyrics-roman.js';
import { store, EQ_FREQS } from './store.js';
import { trackKey } from './ui.js';
import { accountState } from './account.js';
import { curveTable, fadeWindow, shouldStartFade, MIN_FADE } from './crossfade.js';
import { planMix, mixDecision, AUTOMIX_MIN_CONFIDENCE } from './automix.js';
import { analyzeTrack, readTrackBeat } from './beat-analyzer.js';
import { beatGrid } from './beat.js';
import { modeParams } from './listening-modes.js';

// 音效场景预设：bass 低音增益(dB) / width 立体声宽度倍数 / wet 混响量 / comp 压缩强度(0-1)
export const FX_SCENES = {
  off: { label: '关闭', desc: '原始音频直通，不做任何染色', bass: 0, width: 1, wet: 0, comp: 0 },
  studio: { label: '录音室', desc: '干净紧致的监听感，几乎无混响', bass: 0, width: 1.05, wet: 0.04, comp: 0.18 },
  live: { label: '现场', desc: '厅堂混响 + 更宽声场，像站在台下', bass: 2, width: 1.3, wet: 0.24, comp: 0.22 },
  headphone: { label: '耳机', desc: '强化低频与声场包裹感，适合入耳式', bass: 4.5, width: 1.55, wet: 0.12, comp: 0.12 },
  night: { label: '夜间', desc: '收窄动态范围，深夜不炸耳', bass: -3, width: 1, wet: 0.06, comp: 0.7 },
};

// 平台直链的扩展名 → MIME：酷狗常返回 application/octet-stream，需由代理层纠正
const AUDIO_CT = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', flac: 'audio/flac',
  aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg',
};

export class Player {
  constructor() {
    // 双 deck：A/B 各持一个 <audio>，共享同一条 Web Audio 效果链。
    // this.audio 始终指向当前活跃 deck，app.js 这类外部调用方无需改动。
    this.decks = {};
    this.deck = 'A';
    this.crossfade = null;      // 正在进行的交叉淡变 { prev, next, fadeSec, curve, timer }
    this._xfPlan = null;        // 已解析好、等待淡变窗口的下一首
    this._amPlan = null;        // 当前曲目的 AutoMix 计划缓存 { key, sec, plan, skipped }
    this._xfPreparing = false;  // 下一首正在取链
    this._xfStarting = false;   // 淡变正在起播（play() 尚未 resolve）
    this._xfGen = 0;            // 手动切歌会作废尚未完成的淡变
    this._initDeck('A');
    this._initDeck('B');
    this.audio = this.decks.A.el;
    this.ctx = null; this.source = null; this.bus = null; this.analyser = null; this.gain = null; this.eqNodes = [];
    this.eqGains = store.get('eqGains').slice();
    this.queue = []; this.index = -1; this.current = null; this.lyricLines = [];
    this.listeners = {};
    this.sleepTimer = null;
    this._token = 0;
    this._scrobbled = false;
    this._playRetried = false; // 同一首歌播放失败只允许自动重试一次，避免死循环
    this._retrying = false;    // 重试进行中：屏蔽 error 事件监听器的重复提示
    this._reportedFail = false; // 同一首歌的失败提示只报一次（play catch 与 error 事件二选一）
    this._wireAudio();
  }

  on(ev, cb) { (this.listeners[ev] = this.listeners[ev] || []).push(cb); return this; }
  emit(ev, ...a) { (this.listeners[ev] || []).forEach((cb) => { try { cb(...a); } catch (e) { console.error(e); } }); }

  // 建 deck：第一次调用创建 <audio>，音频上下文就绪后再补 source/gain 节点（幂等）
  _initDeck(name) {
    let deck = this.decks[name];
    if (!deck) {
      const el = new Audio();
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      el.volume = 1; // 音量统一由 Web Audio gain 控制，避免双重衰减
      deck = this.decks[name] = { name, el, source: null, gain: null };
    }
    if (this.ctx && !deck.source) {
      deck.source = this.ctx.createMediaElementSource(deck.el);
      deck.gain = this.ctx.createGain();
      deck.gain.gain.value = this.decks[this.deck] === deck ? 1 : 0;
      deck.source.connect(deck.gain);
      deck.gain.connect(this.bus);
    }
    return deck;
  }

  _wireAudio() {
    Object.values(this.decks).forEach((deck) => this._wireDeck(deck));
  }

  // 每个 deck 一套监听；非活跃 deck 的事件一律丢弃（淡出中的旧曲不能改 UI 状态）
  _wireDeck(deck) {
    const el = deck.el;
    const active = () => this.decks[this.deck] === deck;
    el.addEventListener('timeupdate', () => {
      if (!active()) return;
      this.emit('time', el.currentTime, this.duration);
      this._updatePositionState();
      this._saveProgress();
      this._maybeScrobble();
      this._maybeCrossfade();
    });
    el.addEventListener('loadedmetadata', () => {
      if (!active()) return;
      this.emit('time', el.currentTime, this.duration);
    });
    el.addEventListener('play', () => {
      if (!active()) return;
      this.emit('playstate', true);
      this._setPreventSleep(true);
    });
    el.addEventListener('pause', () => {
      if (!active()) return;
      this.emit('playstate', false);
      this._setPreventSleep(false);
    });
    el.addEventListener('ended', () => {
      if (!active()) return;
      this._reportScrobble(); // 播完补报一次，覆盖时长不足阈值的短歌
      this._onEnded();
    });
    el.addEventListener('error', () => {
      if (!active()) return;
      if (this._retrying || this._reportedFail) return; // 重试中或已报过，避免重复弹提示
      if (el.error) {
        const name = this.current?.name ? `《${this.current.name}》` : '';
        this._failWith(`${name}音频加载失败（链接可能已失效），试试下一首`);
      }
    });
  }

  // 播放失败统一入口：提示 + （可选）自动切下一首
  _failWith(msg) {
    this._reportedFail = true; // 同一首只报一次（play catch 与 error 事件二选一）
    this.emit('loading', false);
    this.emit('error', msg);
    if (store.get('errorAutoNext') && this.queue.length > 1) {
      // 稍等再切，避免错误提示被立刻刷掉
      setTimeout(() => { if (!this.audio.src || this.audio.error) this.next(true); }, 800);
    }
  }

  /**
   * 播放失败自动重试一次：取链成功但拿到的链接在「探测之后、真正播放之前」已失效
   * （这类短命链接在洛雪音源里很常见，尤其 QQ vkey）。重新取链时：
   *  - force=true：绕过取链负缓存，强制重新取链 + 重新校验；
   *  - skipSourceId：跳过刚失败的那一个音源，逼出其它音源 / 跨平台兜底链。
   * 仅重试一次，避免死循环。
   */
  async _retryPlay(track, token) {
    this._retrying = true;
    try {
      const skip = this._resolveMeta && this._resolveMeta.sourceId;
      const url = await this._resolveUrl(track, token, { retry: true, force: true, skipSourceId: skip });
      if (token !== this._token) return false;
      if (!url) return false;
      this.audio.src = url;
      await this.audio.play();
      if (token !== this._token) return false;
      this._fadeIn();
      this.emit('loading', false);
      this._schedulePrefetch(token);
      if (store.get('rememberProgress') && track.source !== 'local') {
        const saved = store.getProgress(trackKey(track));
        if (saved > 0 && saved < (this.duration || Infinity) - 5) {
          this.audio.currentTime = saved;
          this.emit('time', saved, this.duration);
        }
      }
      return true;
    } catch (_) {
      return false;
    } finally {
      this._retrying = false;
    }
  }

  // 电源阻止：播放中阻止系统休眠（Electron 主进程）
  _setPreventSleep(on) {
    if (!store.get('preventSleep')) return;
    try { window.gm?.preventSleep?.(!!on); } catch (_) { /* ignore */ }
  }

  // 播放进度记忆（每 5 秒落盘一次）
  _saveProgress() {
    if (!store.get('rememberProgress') || !this.current) return;
    const now = Date.now();
    if (now - (this._progSavedAt || 0) < 5000) return;
    this._progSavedAt = now;
    store.setProgress(trackKey(this.current), this.audio.currentTime || 0);
  }

  /**
   * 听歌记录回写：让网易云端的每日推荐吃到本地收听行为。
   * 阈值取"过半或满 4 分钟"，切歌秒退不算有效收听；本地文件与未登录不上报。
   */
  _maybeScrobble() {
    if (this._scrobbled || !this._scrobbleReady()) return;
    const d = this.duration;
    const need = d ? Math.max(30, Math.min(d / 2, 240)) : 30;
    if ((this.audio.currentTime || 0) >= need) this._reportScrobble();
  }

  _scrobbleReady() {
    const t = this.current;
    if (!t || t.source === 'local' || !/^\d+$/.test(String(t.id))) return false;
    return accountState().loggedIn;
  }

  async _reportScrobble() {
    if (this._scrobbled) return; // 每首只报一次：达标上报过后，播完不再重复
    if (!this._scrobbleReady()) return;
    this._scrobbled = true; // 尽力而为：失败也不重试，避免每 250ms 的 timeupdate 打爆接口
    const t = this.current;
    const played = Math.round(this.audio.currentTime || this.duration / 2 || 30);
    try { await api.scrobble(t.id, played, t.id); }
    catch (_) { /* 上报失败静默，不打断播放 */ }
  }

  get duration() {
    if (this.audio.duration && isFinite(this.audio.duration)) return this.audio.duration;
    return this.current?.duration ? this.current.duration / 1000 : 0;
  }

  _ensureCtx() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.82;
    this.gain = this.ctx.createGain();
    this.gain.gain.value = this._targetGain();

    // 汇流点：两个 deck 各自经 deckGain 汇入 bus，再走同一条效果链
    this.bus = this.ctx.createGain();
    this._initDeck('A');
    this._initDeck('B');
    this.source = this.decks[this.deck].source;

    // 音频链：bus → 低音增强 → 10 段 EQ → M/S 宽度 → 干/湿(混响) → 压缩 → 分析 → 主音量 → 输出
    this.bassNode = this.ctx.createBiquadFilter();
    this.bassNode.type = 'lowshelf';
    this.bassNode.frequency.value = 160;
    this.bassNode.gain.value = 0;

    let node = this.bus;
    node.connect(this.bassNode);
    node = this.bassNode;
    this.eqNodes = [];
    EQ_FREQS.forEach((f, i) => {
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'peaking'; bp.frequency.value = f; bp.Q.value = 1.0; bp.gain.value = this.eqGains[i] || 0;
      node.connect(bp); node = bp; this.eqNodes.push(bp);
    });

    // M/S 矩阵：M=(L+R)/2, S=(L-R)/2，输出 L'=M+S·w、R'=M−S·w。
    // w=1 时完全还原原始立体声，>1 拉宽声场，<1 收窄。
    this.splitter = this.ctx.createChannelSplitter(2);
    node.connect(this.splitter);
    this.midSum = this.ctx.createGain();
    this.sideSum = this.ctx.createGain();
    const lMid = this.ctx.createGain(); lMid.gain.value = 0.5;
    const rMid = this.ctx.createGain(); rMid.gain.value = 0.5;
    const lSide = this.ctx.createGain(); lSide.gain.value = 0.5;
    const rSide = this.ctx.createGain(); rSide.gain.value = -0.5;
    this.splitter.connect(lMid, 0); this.splitter.connect(rMid, 1);
    this.splitter.connect(lSide, 0); this.splitter.connect(rSide, 1);
    lMid.connect(this.midSum); rMid.connect(this.midSum);
    lSide.connect(this.sideSum); rSide.connect(this.sideSum);

    this.widthNode = this.ctx.createGain(); // gain = 宽度倍数
    this.sideSum.connect(this.widthNode);
    this.invWidth = this.ctx.createGain();
    this.invWidth.gain.value = -1;
    this.widthNode.connect(this.invWidth);

    const outL = this.ctx.createGain();
    const outR = this.ctx.createGain();
    this.midSum.connect(outL); this.widthNode.connect(outL);
    this.midSum.connect(outR); this.invWidth.connect(outR);

    this.merger = this.ctx.createChannelMerger(2);
    outL.connect(this.merger, 0, 0);
    outR.connect(this.merger, 0, 1);

    // 混响：干湿并行，IR 由程序生成（噪声指数衰减），无需外部音频文件
    this.dryGain = this.ctx.createGain();
    this.wetGain = this.ctx.createGain();
    this.wetGain.gain.value = 0;
    this.convolver = this.ctx.createConvolver();
    this.convolver.buffer = this._makeImpulse(1.9, 2.8);
    this.merger.connect(this.dryGain);
    this.merger.connect(this.convolver);
    this.convolver.connect(this.wetGain);

    // 动态压缩：夜间模式把动态范围收窄，避免忽大忽小
    this.comp = this.ctx.createDynamicsCompressor();
    this.comp.threshold.value = 0;
    this.comp.knee.value = 24;
    this.comp.ratio.value = 1;
    this.comp.attack.value = 0.005;
    this.comp.release.value = 0.24;
    this.dryGain.connect(this.comp);
    this.wetGain.connect(this.comp);

    this.comp.connect(this.analyser);
    this.analyser.connect(this.gain);
    this.gain.connect(this.ctx.destination);

    this.applyFx();
  }

  // 程序生成混响脉冲响应：声道独立的噪声 × 指数衰减
  _makeImpulse(seconds = 1.9, decay = 2.8) {
    const rate = this.ctx.sampleRate;
    const len = Math.max(1, Math.floor(rate * seconds));
    const buf = this.ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  /**
   * 应用当前音效设置（场景预设 + 用户覆盖值 + 听歌模式增量）；设置页调用，播放中即时生效。
   * energy 由外部传入可视化器的平滑声场能量，只影响模式增量的幅度，不改音频链结构。
   */
  applyFx(energy = 0) {
    if (!this.ctx || !this.bassNode) return;
    const scene = FX_SCENES[store.get('fxScene')] || FX_SCENES.off;
    const rawW = store.get('fxWidth');
    const rawWet = store.get('fxReverb');
    const baseWidth = rawW == null ? scene.width : Math.max(0, Number(rawW) || 0);
    const wet = rawWet == null ? scene.wet : Math.max(0, Math.min(1, Number(rawWet) || 0));
    // 听歌模式只做增量：用户手动拖过的宽度/混响仍是基准，不会被模式覆盖
    const mode = modeParams(store.get('listeningMode'), energy, { bass: scene.bass, width: baseWidth });
    this.fxMode = mode;
    const comp = scene.comp || 0;
    const now = this.ctx.currentTime;
    this.bassNode.gain.setTargetAtTime(mode.bass, now, 0.05);
    this.widthNode.gain.setTargetAtTime(mode.width, now, 0.05);
    this.wetGain.gain.setTargetAtTime(wet, now, 0.08);
    // 混响越多，干声略降，避免整体音量被推高
    this.dryGain.gain.setTargetAtTime(1 - wet * 0.35, now, 0.08);
    this.comp.threshold.setTargetAtTime(comp > 0 ? -(10 + comp * 26) : 0, now, 0.05);
    this.comp.ratio.setTargetAtTime(comp > 0 ? 1 + comp * 7 : 1, now, 0.05);
  }

  _targetGain() {
    return store.get('muted') ? 0.0001 : Math.max(store.get('volume'), 0.0001);
  }

  async _resolveUrl(track, token, opts = {}) {
    if (track.source === 'local') return track.url;
    // 多平台曲目：id 是平台原始标识（songmid / hash），网易云官方接口不认识，
    // 只能交给音源脚本取链；失败时直接报错，不做无意义的官方接口回退。
    const platform = track.platform || 'wy';
    const hasSources = await api.hasEnabledSources();
    if (token !== this._token) return null;

    if (platform !== 'wy') {
      const q = store.get('sourceQuality') || 'flac';
      const errors = [];

      // 1) 自定义音源（用户启用时优先）：能给出 flac/320，质量更好
      if (hasSources) {
        try {
          const res = await api.resolveMusicUrl(platform, track.musicInfo, q, undefined, opts.skipSourceId);
          if (token !== this._token) return null;
          if (res && res.url) {
            const info = {
              from: 'source', sourcePlatform: platform, matched: null,
              bitRate: 0, sourceId: res.sourceId || '',
            };
            this._resolveMeta = info;
            if (!opts.quiet) { this.lastResolve = info; this.emit('resolved', info); }
            return '/api/proxy?url=' + encodeURIComponent(res.url);
          }
          errors.push('音源未返回链接');
        } catch (e) {
          errors.push('音源：' + e.message);
        }
      }

      // 2) 平台原生取链：酷狗匿名直链；QQ 有登录态则直连，否则跨平台兜底
      try {
        const r = await api.platformUrl({
          platform,
          musicInfo: track.musicInfo || {},
          name: track.name,
          artist: track.artist,
          duration: track.duration,
          quality: q,
          // 聚合行的其他平台来源：当前平台取链失败时逐个尝试
          alternatives: Array.isArray(track.sources) ? track.sources : [],
          // 重试时绕过负缓存，强制重新取链 + 校验
          force: !!opts.force,
        });
        if (token !== this._token) return null;
        if (r && r.url) {
          const info = {
            from: r.from,
            sourcePlatform: r.sourcePlatform || platform,
            matched: r.matched || null,
            bitRate: r.bitRate || 0,
          };
          this._resolveMeta = info;
          // 预取时不写 lastResolve、不弹「已换源」提示：用户还没播到那首
          if (!opts.quiet) { this.lastResolve = info; this.emit('resolved', info); }
          if (!opts.quiet && r.matched && r.from !== 'kugou-native') {
            // 换了来源或版本必须告知：用户点的是原曲，实际播的可能是别的收录版本
            const prefix = r.from === 'kugou-fallback'
              ? `${platform === 'tx' ? 'QQ 音乐' : '该平台'}取链受限，已切换到酷狗同曲`
              : '原曲无免费音源，已切换到同曲其他版本';
            this.emit('notice', { text: `${prefix}：${r.matched.name} · ${r.matched.artist}` });
          }
          const ct = AUDIO_CT[r.ext] || '';
          return '/api/proxy?url=' + encodeURIComponent(r.url) + (ct ? '&ct=' + encodeURIComponent(ct) : '');
        }
        errors.push('平台接口未返回链接');
      } catch (e) {
        errors.push('平台：' + e.message);
      }

      throw new Error(`取链失败（${errors.join('；')}）`);
    }

    // 优先走 LX Music 自定义音源（wy=网易云，因为搜索来自网易云）
    if (hasSources) {
      try {
        const musicInfo = {
          source: 'wy',
          songmid: String(track.id),
          id: String(track.id),
          hash: String(track.id),
          musicId: String(track.id),
          name: track.name,
          singer: track.artist,
          artists: track.artist,
          albumName: track.album,
          album: track.album,
          interval: track.duration ? Math.round(track.duration / 1000) : 0,
        };
        const q = store.get('sourceQuality') || 'flac';
        const res = await api.resolveMusicUrl('wy', musicInfo, q, undefined, opts.skipSourceId);
        if (token !== this._token) return null;
        if (res && res.url) return '/api/proxy?url=' + encodeURIComponent(res.url);
      } catch (e) {
        // 音源失败，继续降级到网易云官方接口（错误信息由降级失败时统一提示）
      }
    }
    // 降级：网易云官方接口 / 离线示例
    let r;
    try {
      r = await api.songUrl(track.id);
    } catch (e) {
      throw new Error(`音源取链失败，官方接口也无法访问（${e.message}）`);
    }
    if (token !== this._token) return null;
    const raw = r.data && r.data[0] && r.data[0].url;
    if (!raw) throw new Error('音源与官方接口均无可用地址（可能无版权或已下架）');
    const info = { from: 'wy-native', sourcePlatform: 'wy', matched: null, bitRate: 0 };
    this._resolveMeta = info;
    if (!opts.quiet) { this.lastResolve = info; this.emit('resolved', info); }
    return '/api/proxy?url=' + encodeURIComponent(raw); // 同源代理 → Web Audio 可用
  }

  async _loadLyric(track, token) {
    let lines = [];
    this.lyricTransFrom = '';
    this.lyricFormat = 'lrc';
    // 下载而来的本地曲目：歌词已随歌落到本地，读后端按 id 回读的那份
    if (track.source === 'local' && track.lyricUrl) {
      try {
        const r = await fetch(track.lyricUrl).then((x) => (x.ok ? x.json() : null));
        if (token !== this._token) return;
        const parsed = await parseLyricAuto(r && r.data && r.data.lyric);
        lines = parsed.lines;
        this.lyricFormat = parsed.format;
        attachRomanization(lines);
      } catch (_) { lines = []; }
      this.lyricLines = lines;
      this.emit('lyric', lines);
      return;
    }
    // TTML 逐字歌词：仅在用户显式开启且填了模板时尝试，失败静默落回常规链路
    if (store.get('ttmlEnabled') && track.id) {
      try {
        const xml = await api.ttmlLyric(track.id);
        if (token !== this._token) return;
        const parsed = await parseLyricAuto(xml);
        if (parsed.lines.length) {
          attachRomanization(parsed.lines);
          this.lyricLines = parsed.lines;
          this.lyricFormat = 'ttml';
          this.emit('lyric', parsed.lines);
          return;
        }
      } catch (_) { /* 模板为空 / 取回失败：落回常规歌词 */ }
    }
    if (track.source !== 'local') {
      const platform = track.platform || 'wy';
      try {
        if (platform !== 'wy') {
          // 非网易云平台：歌词只能问音源要。没启用音源时不发请求，
          // 否则后端没有该路由会回 404，浏览器控制台会留下红色报错。
          if (await api.hasEnabledSources()) {
            const r = await api.sourceLyric(platform, track.musicInfo);
            if (token !== this._token) return;
            const lr = r && r.lyric;
            const raw = typeof lr === 'string' ? lr : lr && lr.lyric;
            const parsed = await parseLyricAuto(raw);
            lines = parsed.lines;
            this.lyricFormat = parsed.format;
            attachRomanization(lines);
            // 音源脚本常把官方译文放在同一次返回里（顶层 tlyric 或 lyric.tlyric），
            // 有就顺带对齐；音源没给时仍由用户点「翻译这首歌」走 AI 兜底。
            const sourceTrans = (lr && typeof lr === 'object' && lr.tlyric)
              || (r && r.tlyric)
              || '';
            if (attachTranslation(lines, sourceTrans).some((l) => l.trans)) {
              this.lyricTransFrom = 'source';
            }
          }
        } else {
          const r = await api.lyric(track.id);
          if (token !== this._token) return;
          // 优先平台逐字歌词：yrc（高精度）→ klyric（KRC 形状）→ 普通 lrc
          const wordLyric = (r.yrc && r.yrc.lyric)
            || (r.klyric && r.klyric.lyric)
            || (r.lrc && r.lrc.lyric);
          const parsed = await parseLyricAuto(wordLyric);
          lines = parsed.lines;
          this.lyricFormat = parsed.format;
          // 平台自带罗马音（日语歌常见）优先按时间轴对齐；缺行再用本地假名转写兜底
          const platformRoman = r.romalrc && r.romalrc.lyric;
          if (!platformRoman || !attachTranslation(lines, platformRoman, 'roman').some((l) => l.roman)) {
            attachRomanization(lines);
          }
          if (attachTranslation(lines, r.tlyric && r.tlyric.lyric).some((l) => l.trans)) {
            this.lyricTransFrom = 'cloud';
          }
        }
      } catch (_) { lines = []; }
    }
    this.lyricLines = lines;
    this.emit('lyric', lines);
  }

  // 按需补译文（AI 兜底）：只在用户点「翻译」时调用，不自动发起外部请求
  async requestTranslation(target = 'zh') {
    const lines = this.lyricLines;
    const track = this.current;
    if (!track || !lines.length || this.lyricTransFrom === 'ai') return false;
    const missing = lines.filter((l) => !l.trans);
    if (!missing.length) return true;
    const res = await api.translate(track.id, lines.map((l) => l.text), target);
    const trans = res && res.lines;
    if (!Array.isArray(trans)) return false;
    let hit = 0;
    lines.forEach((l, i) => { if (trans[i]) { l.trans = trans[i]; hit++; } });
    if (!hit) return false;
    this.lyricTransFrom = 'ai';
    this.emit('lyric', lines);
    return true;
  }

  async playTrack(track, queue, index) {
    if (!track) return;
    this._ensureCtx();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    // 手动选歌一律硬切：先把进行中 / 待起的淡变收干净，避免两首抢同一个 deck
    this._abortCrossfade();
    this._xfPlan = null;
    this._amPlan = null;
    this._xfGen++;

    const token = ++this._token;
    this._cancelPrefetch(); // 上一首的预取到此为止，token 变了它也会自行退出
    this.queue = queue && queue.length ? queue : [track];
    this.index = index != null ? index : this.queue.indexOf(track);
    if (this.index < 0) this.index = 0;

    this.current = track;
    this._scrobbled = false;
    this._playRetried = false;
    this._reportedFail = false;
    store.setQueue(this.queue, this.index);
    this.emit('loading', true);
    this.emit('trackchange', track, this.index);
    this.emit('queuechange', this.queue, this.index);

    let url = null;
    let resolveErr = '';
    // 预取命中：地址已经在手，直接省掉取链那 1~3 秒
    const pref = this._pref;
    if (pref && pref.key === trackKey(track) && Date.now() - pref.at < 20 * 60 * 1000) {
      url = pref.url;
      this._pref = null;
      // 预取阶段的取链信息随地址一起带过来，播放条才能显示实际来源
      this.lastResolve = pref.resolve || null;
      if (pref.resolve) this.emit('resolved', pref.resolve);
      this.emit('prefetch', { hit: true, key: pref.key });
    } else {
      this._pref = null;
      try { url = await this._resolveUrl(track, token); }
      catch (e) { resolveErr = e.message || String(e); url = null; }
      if (token !== this._token) return;
    }

    if (!url) {
      this._failWith(`《${track.name}》暂无可播放源${resolveErr ? '：' + resolveErr : ''}`);
      return;
    }

    this.audio.src = url;
    store.pushHistory(track);
    store.setLastTrack(track); // 记住上次播放的曲目（启动自动播放用）
    this._loadLyric(track, token);
    this._updateMediaSession(track);
    try {
      await this.audio.play();
      if (token !== this._token) return;
      this._fadeIn();
      this.emit('loading', false);
      // 开播之后才预取下一首，避免和当前这首抢带宽
      this._schedulePrefetch(token);
      // 恢复上次播放进度（记住播放进度开启时）
      if (store.get('rememberProgress') && track.source !== 'local') {
        const saved = store.getProgress(trackKey(track));
        if (saved > 0 && saved < (this.duration || Infinity) - 5) {
          this.audio.currentTime = saved;
          this.emit('time', saved, this.duration);
        }
      }
    } catch (e) {
      // 链接在探测之后到真正播放前已失效（洛雪短命链接常见）：自动重试一次换链
      const code = this.audio.error && this.audio.error.code;
      if (!this._playRetried && (code === 4 || code === 3)) {
        this._playRetried = true;
        this.emit('notice', { text: `《${track.name}》首条链接已失效，正在尝试换源…` });
        const ok = await this._retryPlay(track, token);
        if (ok) return;
      }
      this._failWith(`《${track.name}》播放失败：${translateAudioError(this.audio.error, e)}`);
    }
  }

  /* ---------- 预取下一首 ----------
   * 切歌慢有两个来源：取链（平台接口 1~3 秒）和首包（上游 CDN 建连）。
   * 当前这首开播后，静默解析下一首地址并预拉前 1.5MB：
   *  - 地址落进 platform-url 的 25 分钟缓存，切歌时直接命中，跳过取链
   *  - 首段字节让浏览器与 CDN 建立好连接，play() 不再等首包
   * 代价是每首多约 1.5MB 流量，可在「设置 → 播放设置 → 预取下一首」关掉。
   */
  _cancelPrefetch() {
    if (this._prefTimer) { clearTimeout(this._prefTimer); this._prefTimer = null; }
    if (this._prefAbort) { try { this._prefAbort.abort(); } catch (_) { /* ignore */ } this._prefAbort = null; }
  }

  _schedulePrefetch(token) {
    this._cancelPrefetch();
    if (!store.get('prefetchNext')) return;
    // 延迟 3 秒：先让当前这首的首屏与封面吃完带宽，避免开播瞬间卡顿
    this._prefTimer = setTimeout(() => { this._doPrefetch(token).catch(() => {}); }, 3000);
  }

  // 下一首下标（与 next() 同规则，但不改队列、不触发播放）
  _peekNextIndex() {
    if (this.queue.length < 2) return -1;
    if (store.get('repeat') === 'one') return -1; // 单曲循环不换歌，预取同一首没意义
    if (store.get('shuffle')) {
      let i = this.index;
      for (let n = 0; n < 8 && i === this.index; n++) i = Math.floor(Math.random() * this.queue.length);
      return i === this.index ? -1 : i;
    }
    let i = this.index + 1;
    if (i >= this.queue.length) i = store.get('repeat') === 'none' ? -1 : 0;
    return i === this.index ? -1 : i;
  }

  async _doPrefetch(token) {
    const i = this._peekNextIndex();
    if (i < 0) return;
    const t = this.queue[i];
    if (!t || t.source === 'local') return; // 本地文件不需要取链，也没有首包等待
    const key = trackKey(t);
    if (this._pref && this._pref.key === key) return; // 已预取过这一首

    const abort = new AbortController();
    this._prefAbort = abort;
    try {
      const url = await this._resolveUrl(t, token, { quiet: true });
      if (!url || token !== this._token || abort.signal.aborted) return;
      this._pref = { key, url, at: Date.now(), resolve: this._resolveMeta || null };
      const res = await fetch(url, { headers: { Range: 'bytes=0-1572863' }, signal: abort.signal });
      if (res.ok || res.status === 206) {
        // 把 1.5MB 读干净再丢：既确认这条链接真的可播，也让连接与首包落到本地
        await res.arrayBuffer();
      }
    } catch (_) {
      // 预取失败不影响正常播放，切歌时会走常规取链
    } finally {
      if (this._prefAbort === abort) this._prefAbort = null;
    }
      // AutoMix 需要下一首的拍点：预取成功后顺便后台分析，保证第一次过渡也能对齐
      if (
        store.get('automix') && store.get('beatAnalysis')
        && (Number(store.get('crossfadeSec')) || 0) > 0
        && !abort.signal.aborted
      ) {
        analyzeTrack(t, url, { enabled: true }).catch(() => { /* 静默 */ });
      }
  }

  _fadeIn(ms = 280) {
    if (!this.gain) return;
    const now = this.ctx.currentTime;
    const v = this._targetGain();
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setValueAtTime(0.0001, now);
    this.gain.gain.exponentialRampToValueAtTime(Math.max(v, 0.0002), now + ms / 1000);
  }

  _fadeOut(ms = 3000) {
    return new Promise((resolve) => {
      if (!this.gain) return resolve();
      const now = this.ctx.currentTime;
      this.gain.gain.cancelScheduledValues(now);
      this.gain.gain.setValueAtTime(Math.max(this.gain.gain.value, 0.0002), now);
      this.gain.gain.exponentialRampToValueAtTime(0.0001, now + ms / 1000);
      setTimeout(resolve, ms);
    });
  }

  /* ---------- 双 deck：交叉淡变 / 无缝衔接 ---------- */
  // 切到指定 deck：this.audio 立即指向它，外部读到的永远是当前这首
  _activateDeck(deck, silent = false) {
    this.deck = deck.name;
    this.audio = deck.el;
    this.source = deck.source || null;
    if (!deck.gain || silent) return;
    const now = this.ctx ? this.ctx.currentTime : 0;
    deck.gain.gain.cancelScheduledValues(now);
    deck.gain.gain.setValueAtTime(1, now);
  }

  // 退役 deck：停播 + 丢掉 src 释放解码器与缓冲，避免两个 <audio> 长期占内存
  _releaseDeck(deck) {
    if (!deck) return;
    try { deck.el.pause(); } catch (_) { /* ignore */ }
    try { deck.el.removeAttribute('src'); deck.el.load(); } catch (_) { /* ignore */ }
    if (deck.gain && this.ctx) {
      const now = this.ctx.currentTime;
      deck.gain.gain.cancelScheduledValues(now);
      deck.gain.gain.setValueAtTime(0, now);
    }
  }

  _loadInto(deck, url) {
    // 同一个地址不重复赋值：否则会把已缓冲好的下一首重新拉一遍
    if (deck.el.getAttribute('src') !== url) deck.el.src = url;
    deck.el.volume = 1;
    return deck;
  }

  _idleDeck() {
    return this.decks[this.deck === 'A' ? 'B' : 'A'];
  }

  _commitTrack(track, index) {
    this.index = index;
    this.current = track;
    this._amPlan = null; // 曲目已换，旧曲的拍点计划作废
    this._scrobbled = false;
    this._playRetried = false;
    this._reportedFail = false;
    store.setQueue(this.queue, this.index);
  }

  _afterStart(track, token) {
    store.pushHistory(track);
    store.setLastTrack(track); // 记住上次播放的曲目（启动自动播放用）
    this._loadLyric(track, token);
    this._updateMediaSession(track);
    // 开播之后才预取下一首，避免和当前这首抢带宽
    this._schedulePrefetch(token);
  }

  // 读取当前曲与下一首的节拍缓存，生成 AutoMix 拍点计划。
  // 任意一侧没有可信数据就返回 null，由调用方回落普通交叉淡变。
  _autoMixPlan(sec) {
    const cur = this.current;
    if (!cur || cur.source === 'local' || !(sec > 0) || !store.get('automix')) return null;
    const key = trackKey(cur);
    if (this._amPlan && this._amPlan.key === key && this._amPlan.sec === sec) {
      return this._amPlan.skipped ? null : this._amPlan.plan;
    }
    this._amPlan = null;

    const i = this._peekNextIndex();
    if (i < 0) return null;
    const next = this.queue[i];
    if (!next) return null;
    const curBeat = readTrackBeat(cur);
    const nextBeat = readTrackBeat(next);
    const duration = Number(this.duration) || 0;
    if (!curBeat || !nextBeat || !(duration > 0)) return null;

    const grid = beatGrid(curBeat.anchor, curBeat.bpm, duration);
    if (grid.length < 2) return null;
    const entryDuration = Number(nextBeat.duration) || duration;
    const entryGrid = beatGrid(nextBeat.anchor, nextBeat.bpm, entryDuration);
    const rawMin = Number(store.get('automixMinConfidence'));
    const plan = planMix({
      duration,
      grid,
      confidence: Number(curBeat.confidence) || 0,
      fadeSec: sec,
      minConfidence: Number.isFinite(rawMin) ? rawMin : AUTOMIX_MIN_CONFIDENCE,
      exitGrid: grid,
      entryGrid: entryGrid.length >= 2 ? entryGrid : null,
    });
    if (!plan || !plan.aligned) return null;
    plan.bpm = Number(curBeat.bpm) || 0;
    plan.nextBpm = Number(nextBeat.bpm) || 0;
    this._amPlan = { key, sec, plan, skipped: false };
    return plan;
  }

  // 每个 timeupdate 检查一次：AutoMix 优先；没有可信拍点时回落普通交叉淡变
  _maybeCrossfade() {
    if (this.crossfade || this._xfStarting || !this.current) return;
    const sec = Number(store.get('crossfadeSec')) || 0;
    const gapless = !!store.get('gaplessAlign');
    if (!(sec > 0) && !gapless) return;
    const cur = this.audio.currentTime || 0;

    // 地址已经解析好，只等合适的起播点
    if (this._xfPlan && this._xfPlan.token === this._token) {
      const pending = this._xfPlan;
      if (pending.amPlan) {
        const decision = mixDecision(pending.amPlan, cur, true);
        if (decision === 'start') this._startCrossfade(pending);
        else if (decision === 'hard') {
          // 错过拍点窗口：不强行拖淡变，交给 ended / 无缝衔接硬切
          this._xfPlan = null;
          if (this._amPlan) this._amPlan.skipped = true;
        }
      } else {
        const win = fadeWindow(this.duration, sec > 0 ? sec : MIN_FADE);
        if (sec > 0 && win.length && cur >= win.start) this._startCrossfade(pending);
      }
      return;
    }

    // AutoMix：提前 3 秒取链，进入 0.25 秒拍点窗口立即起淡变
    if (sec > 0) {
      const am = this._autoMixPlan(sec);
      if (am) {
        if (cur >= am.startAt + 0.25) {
          this._amPlan.skipped = true; // 已错过，回落普通淡变
        } else {
          if (cur >= am.startAt - 3) this._prepareCrossfade(am, am);
          return;
        }
      }
    }

    const win = fadeWindow(this.duration, sec > 0 ? sec : MIN_FADE);
    if (!win.length) return;
    // 提前 3 秒取链，给平台接口留余量；取不到就等 ended 硬切
    if (!shouldStartFade(cur, win, 3)) return;
    this._prepareCrossfade(win, null);
  }

  async _prepareCrossfade(win, amPlan = null) {
    if (this._xfPreparing) return;
    const i = this._peekNextIndex();
    if (i < 0) return;
    const track = this.queue[i];
    if (!track) return;
    const token = this._token;
    this._xfPreparing = true;
    try {
      const key = trackKey(track);
      const pref = this._pref;
      let url = null;
      if (pref && pref.key === key && Date.now() - pref.at < 20 * 60 * 1000) {
        url = pref.url;
        this._pref = null;
        this.emit('prefetch', { hit: true, key });
      }
      if (!url) url = await this._resolveUrl(track, token, { quiet: true });
      if (!url || token !== this._token) return;
      if (amPlan && (!this._amPlan || this._amPlan.skipped)) return; // 取链期间已错过拍点 / 被关闭
      const fadeSec = amPlan ? amPlan.fadeSec : win.length;
      this._xfPlan = { index: i, track, url, token, fadeSec, amPlan, at: Date.now() };
      // 无缝衔接：提前把下一首塞进空闲 deck 缓冲，播完立刻出声，不用再等首包
      if (store.get('gaplessAlign')) {
        const idle = this._idleDeck();
        if (idle && idle.el.getAttribute('src') !== url) idle.el.src = url;
      }
    } catch (_) {
      // 取链失败不影响当前播放，播完照常走 next(true)
    } finally {
      this._xfPreparing = false;
    }
  }

  async _startCrossfade(plan) {
    if (this.crossfade || this._xfStarting || !plan) return false;
    const track = this.queue[plan.index];
    if (!track || trackKey(track) !== trackKey(plan.track)) return false;
    const prev = this.decks[this.deck];
    const next = this._idleDeck();
    if (!prev || !next || !this.ctx) return false;
    const remain = Math.max(0, (this.duration || 0) - (this.audio.currentTime || 0));
    if (remain < MIN_FADE) return false; // 已经贴上尾音，交给 ended 硬切
    const fadeSec = Math.max(MIN_FADE, Math.min(plan.amPlan?.fadeSec || plan.fadeSec, remain));
    const curve = store.get('crossfadeCurve') || 'equalPower';
    this._xfPlan = null;
    this._xfStarting = true;
    const gen = this._xfGen;
    try {
      this._loadInto(next, plan.url);
      await next.el.play();
      if (this.crossfade || gen !== this._xfGen) { this._releaseDeck(next); return false; }
      // 入场拍点：只在 0.35 秒容差内微调，避免把前奏整个跳过
      const entryBeat = plan.amPlan?.entryBeat;
      if (Number.isFinite(entryBeat) && entryBeat >= 0 && entryBeat <= 0.35) {
        try {
          if (Math.abs((next.el.currentTime || 0) - entryBeat) <= 0.35) next.el.currentTime = entryBeat;
        } catch (_) { /* metadata 未就绪时保持默认起点 */ }
      }
      const token = ++this._token;
      this._commitTrack(track, plan.index);
      this._activateDeck(next, true); // 先静音接管，增益交给下面的曲线
      this._runFade(prev, next, fadeSec, curve);
      this.emit('trackchange', track, this.index);
      this.emit('queuechange', this.queue, this.index);
      this._afterStart(track, token);
      if (plan.amPlan) {
        window.dispatchEvent(new CustomEvent('guman:automix', {
          detail: {
            aligned: true,
            fadeSec,
            exitBeat: plan.amPlan.exitBeat,
            entryBeat: Number.isFinite(entryBeat) ? entryBeat : null,
            bpm: Number(plan.amPlan.bpm) || 0,
            nextBpm: Number(plan.amPlan.nextBpm) || 0,
          },
        }));
      }
      return true;
    } catch (_) {
      this._releaseDeck(next);
      return false;
    } finally {
      this._xfStarting = false;
    }
  }

  // 等功率曲线一次性排进两个 deckGain；旧曲 cos 衰减、新曲 sin 抬升，总功率恒定
  _runFade(prev, next, fadeSec, curve) {
    const now = this.ctx.currentTime;
    const points = 128;
    const table = curveTable(curve, points);
    const outCurve = new Float32Array(points);
    const inCurve = new Float32Array(points);
    for (let i = 0; i < points; i++) {
      outCurve[i] = table[i * 2];
      inCurve[i] = table[i * 2 + 1];
    }
    const pa = prev.gain.gain;
    const na = next.gain.gain;
    pa.cancelScheduledValues(now);
    na.cancelScheduledValues(now);
    try {
      pa.setValueCurveAtTime(outCurve, now, fadeSec);
      na.setValueCurveAtTime(inCurve, now, fadeSec);
    } catch (_) {
      // 内核不支持曲线自动化时退化成线性斜坡，听感差一些但不至于炸音
      pa.setValueAtTime(1, now);
      na.setValueAtTime(0, now);
      pa.linearRampToValueAtTime(0, now + fadeSec);
      na.linearRampToValueAtTime(1, now + fadeSec);
    }
    const timer = setTimeout(() => this._finishFade(prev, next), Math.round(fadeSec * 1000) + 40);
    this.crossfade = { prev, next, fadeSec, curve, timer };
  }

  _finishFade(prev, next) {
    const xf = this.crossfade;
    if (!xf || xf.prev !== prev || xf.next !== next) return;
    this.crossfade = null;
    if (xf.timer) clearTimeout(xf.timer);
    this._completeFade(prev, next);
  }

  _completeFade(prev, next) {
    this._releaseDeck(prev);
    this._activateDeck(next);
  }

  // 用户中途操作（下一首 / 暂停 / 拖动 / 睡眠）时收尾：直接落到新曲，不留半淡状态
  _abortCrossfade() {
    const xf = this.crossfade;
    if (!xf) return false;
    this.crossfade = null;
    if (xf.timer) clearTimeout(xf.timer);
    this._completeFade(xf.prev, xf.next);
    return true;
  }

  // 关闭 / 取消 AutoMix：已经解析好的地址保留，待起淡变降级为普通交叉淡变
  cancelAutoMix() {
    this._amPlan = null;
    if (this._xfPlan) this._xfPlan.amPlan = null;
  }

  // 无缝衔接：交叉淡变为 0 时，下一首已在空闲 deck 缓冲好，播完瞬间接管
  async _tryGapless() {
    if (!store.get('gaplessAlign')) return false;
    const plan = this._xfPlan;
    if (!plan || plan.token !== this._token) return false;
    const track = this.queue[plan.index];
    const prev = this.decks[this.deck];
    const next = this._idleDeck();
    if (!track || !prev || !next || !this.ctx) return false;
    this._xfPlan = null;
    try {
      this._loadInto(next, plan.url);
      await next.el.play();
    } catch (_) {
      this._releaseDeck(next);
      return false;
    }
    const token = ++this._token;
    this._commitTrack(track, plan.index);
    this._activateDeck(next);
    this.emit('trackchange', track, this.index);
    this.emit('queuechange', this.queue, this.index);
    this._afterStart(track, token);
    this._releaseDeck(prev);
    return true;
  }

  async _onEnded() {
    const repeat = store.get('repeat');
    if (repeat === 'one') {
      this.audio.currentTime = 0;
      try { await this.audio.play(); } catch (_) { /* ignore */ }
      return;
    }
    if (await this._tryGapless()) return;
    await this.next(true);
  }

  async next(auto = false) {
    if (!this.queue.length) return;
    this._abortCrossfade();
    this._xfPlan = null;
    this._amPlan = null;
    const shuffle = store.get('shuffle');
    let i = this.index;
    if (shuffle) {
      if (this.queue.length > 1) {
        do { i = Math.floor(Math.random() * this.queue.length); } while (i === this.index);
      }
    } else {
      i = this.index + 1;
      if (i >= this.queue.length) {
        if (store.get('repeat') === 'none' && auto) { this.emit('queueend'); return; }
        i = 0;
      }
    }
    await this.playAt(i);
  }

  async prev() {
    if (!this.queue.length) return;
    this._abortCrossfade();
    this._xfPlan = null;
    this._amPlan = null;
    if (this.audio.currentTime > 3) { this.audio.currentTime = 0; return; }
    let i = this.index - 1;
    if (i < 0) i = this.queue.length - 1;
    await this.playAt(i);
  }

  async playAt(i) {
    if (i < 0 || i >= this.queue.length) return;
    this.index = i;
    store.setQueueIndex(i);
    await this.playTrack(this.queue[i], this.queue, i);
  }

  toggle() {
    if (!this.current) return false;
    this._abortCrossfade();
    this.cancelAutoMix();
    if (this.audio.paused) {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
      this.audio.play().catch(() => this.emit('error', '播放被浏览器拦截'));
    } else {
      this.audio.pause();
    }
    return true;
  }

  seek(t) {
    if (!this.duration) return;
    this._abortCrossfade();
    this.cancelAutoMix();
    this.audio.currentTime = Math.max(0, Math.min(t, this.duration));
    this.emit('time', this.audio.currentTime, this.duration);
  }

  seekRatio(r) { this.seek(Math.max(0, Math.min(1, r)) * this.duration); }

  setVolume(v) {
    const vol = Math.max(0, Math.min(1, v));
    store.set({ volume: vol, muted: false });
    this._applyGain();
    this.emit('volume', vol, false);
  }

  toggleMute() {
    const muted = !store.get('muted');
    store.set({ muted });
    this._applyGain();
    this.emit('volume', store.get('volume'), muted);
    return muted;
  }

  _applyGain() {
    if (this.gain && this.ctx) {
      this.gain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.gain.gain.setTargetAtTime(this._targetGain(), this.ctx.currentTime, 0.02);
    }
  }

  setEQ(gains) {
    this.eqGains = gains.slice();
    store.set({ eqGains: gains });
    if (this.eqNodes.length) this.eqNodes.forEach((n, i) => { n.gain.value = gains[i] || 0; });
  }

  setSleep(min) {
    store.set({ sleepMin: min });
    if (this.sleepTimer) { clearTimeout(this.sleepTimer); this.sleepTimer = null; }
    if (min > 0) {
      this.sleepTimer = setTimeout(async () => {
        this._abortCrossfade();
        await this._fadeOut(3000);
        this.audio.pause();
        if (this.gain) this.gain.gain.value = this._targetGain();
        store.set({ sleepMin: 0 });
        this.sleepTimer = null;
        this.emit('sleepend');
      }, min * 60000);
    }
  }

  /* ---------- 队列管理 ---------- */
  addToQueue(track) {
    if (!track) return false;
    this._xfPlan = null; // 队列变了，之前解析好的“下一首”可能已经不是它
    this._amPlan = null;
    const key = trackKey(track);
    if (this.queue.some((t) => trackKey(t) === key)) return false;
    const atTop = store.get('addToQueuePos') === 'top';
    if (!this.queue.length) {
      this.queue = [track];
      this.index = 0;
      store.setQueue(this.queue, this.index);
      this.emit('queuechange', this.queue, this.index);
      return true;
    }
    if (atTop) {
      // 插到当前播放的下一首，保证“顶部”语义直观
      const at = Math.max(0, Math.min(this.index + 1, this.queue.length));
      this.queue.splice(at, 0, track);
      if (at <= this.index) this.index += 1;
    } else {
      this.queue.push(track);
    }
    store.setQueue(this.queue, this.index);
    this.emit('queuechange', this.queue, this.index);
    return true;
  }

  removeFromQueue(i) {
    if (i < 0 || i >= this.queue.length) return;
    this._xfPlan = null;
    this._amPlan = null;
    const wasCurrent = i === this.index;
    this.queue.splice(i, 1);
    if (!this.queue.length) {
      this.index = -1;
    } else if (wasCurrent) {
      this.index = Math.max(0, Math.min(i - 1, this.queue.length - 1));
    } else if (i < this.index) {
      this.index -= 1;
    }
    store.setQueue(this.queue, this.index);
    this.emit('queuechange', this.queue, this.index);
  }

  clearQueue() {
    this._xfPlan = null;
    this._amPlan = null;
    this.queue = [];
    this.index = -1;
    store.setQueue(this.queue, this.index);
    this.emit('queuechange', this.queue, this.index);
  }

  /* ---------- 系统媒体控制 ---------- */
  _updateMediaSession(track) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.name || '',
        artist: track.artist || '',
        album: track.album || '',
        artwork: track.albumPic ? [{ src: track.albumPic, sizes: '512x512', type: 'image/jpeg' }] : [],
      });
    } catch (_) { /* ignore */ }
  }

  _updatePositionState() {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
    const d = this.duration;
    if (!d || !isFinite(d)) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: d,
        playbackRate: this.audio.playbackRate || 1,
        position: Math.min(this.audio.currentTime || 0, d),
      });
    } catch (_) { /* ignore */ }
  }
}

// 浏览器音频错误码 → 用户能懂的原因
function translateAudioError(mediaError, err) {
  const code = mediaError && mediaError.code;
  if (code === 4) return '音频地址无效或格式不支持（音源可能已失效）';
  if (code === 2) return '网络中断，请稍后重试';
  if (code === 3) return '音频解码失败';
  return (err && err.message) || '被浏览器拦截';
}
