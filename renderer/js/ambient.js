// 正在播放页「随旋律流动」的氛围层
// 思路借鉴 Coda 的 NowPlayingFluidBackground：用封面取色 + 声场能量做柔和流动。
// Electron 侧没有 Metal 着色器，这里只把可视化器平滑后的能量写进 CSS 变量，
// 由 styles.css 的 .np__bg::after 消费，做低门槛的「封面色随音乐呼吸」反馈。

let raf = 0;
let target = null;
let energyGetter = () => 0;

/**
 * 启动氛围层。target 通常是 #npBg，每帧写入 --amb（0..1）。
 * energyGetter 返回可视化器的平滑声场能量。
 */
export function startAmbient(el, energyGetterFn) {
  stopAmbient();
  target = el;
  energyGetter = typeof energyGetterFn === 'function' ? energyGetterFn : () => 0;
  const tick = () => {
    raf = requestAnimationFrame(tick);
    if (!target) return;
    let e = 0;
    try { e = energyGetter() || 0; } catch (_) { e = 0; }
    target.style.setProperty('--amb', (Math.max(0, Math.min(1, e))).toFixed(3));
  };
  raf = requestAnimationFrame(tick);
}

/** 停止并清理 */
export function stopAmbient() {
  cancelAnimationFrame(raf);
  raf = 0;
  if (target) target.style.removeProperty('--amb');
  target = null;
}
