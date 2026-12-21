// 正在播放页「随旋律流动」的氛围层
// 思路借鉴 Coda 的 NowPlayingFluidBackground：用封面取色 + 声场能量做柔和流动。
// Electron 侧没有 Metal 着色器，这里只把可视化器平滑后的能量写进 CSS 变量，
// 由 styles.css 的 .np__bg::after 消费，做低门槛的「封面色随音乐呼吸」反馈。

let raf = 0;
let target = null;
let energyGetter = () => 0;
let progressGetter = null;
let frameHook = null;
let lastProgress = -1;
let lastAmb = -1;
let lastFrameProgress = -1;

/**
 * 启动氛围层。target 通常是 #npBg，每帧写入 --amb（0..1）。
 * energyGetter 返回可视化器的平滑声场能量。
 * lyricProgressGetter 返回当前行逐字高亮进度（0..1），写入 :root 的 --lyric-p。
 * onFrame 每帧回调，用来把同一份进度同步到歌词 DOM，避免再开一条 rAF。
 */
export function startAmbient(el, energyGetterFn, lyricProgressGetter, onFrame) {
  stopAmbient();
  target = el;
  energyGetter = typeof energyGetterFn === 'function' ? energyGetterFn : () => 0;
  progressGetter = typeof lyricProgressGetter === 'function' ? lyricProgressGetter : null;
  frameHook = typeof onFrame === 'function' ? onFrame : null;
  const tick = () => {
    raf = requestAnimationFrame(tick);
    if (!target) return;
    let e = 0;
    try { e = energyGetter() || 0; } catch (_) { e = 0; }
    e = Math.max(0, Math.min(1, e));
    // 写自定义属性会触发这一层的样式重算：静止时能量几乎不变，没必要每帧写
    if (Math.abs(e - lastAmb) > 0.005) {
      lastAmb = e;
      target.style.setProperty('--amb', e.toFixed(3));
    }
    let p = 0;
    if (progressGetter) {
      try { p = progressGetter() || 0; } catch (_) { p = 0; }
      p = Math.max(0, Math.min(1, p));
      // 根变量变化会触发全树样式重算，差值小于 0.4% 就不写
      if (Math.abs(p - lastProgress) > 0.004) {
        lastProgress = p;
        document.documentElement.style.setProperty('--lyric-p', p.toFixed(3));
      }
    }
    // 暂停或一行唱完时进度不变，逐字 DOM 也不必重复刷
    const progressMoved = !progressGetter || Math.abs(p - lastFrameProgress) > 0.0015;
    if (frameHook && progressMoved) {
      lastFrameProgress = p;
      try { frameHook(); } catch (_) { /* 帧回调失败不能拖垮氛围层 */ }
    }
  };
  raf = requestAnimationFrame(tick);
}

/** 停止并清理 */
export function stopAmbient() {
  cancelAnimationFrame(raf);
  raf = 0;
  if (target) target.style.removeProperty('--amb');
  document.documentElement.style.removeProperty('--lyric-p');
  target = null;
  progressGetter = null;
  frameHook = null;
  lastProgress = -1;
  lastAmb = -1;
  lastFrameProgress = -1;
}
