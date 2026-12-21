// 实时频谱可视化：环形频谱 + 中心波形；无音频信号时显示呼吸式待机波形
// opts.getPulse / opts.getGlow 由听歌模式提供（0..1），复用同一条分析器，不新建 AnalyserNode。
//
// 性能要点：
// 1. 只有声场面板或正在播放页可见时才绘制，其余时间完全停掉 rAF；
// 2. 画布尺寸由 ResizeObserver 驱动，帧循环里不再读 clientWidth / clientHeight；
// 3. 强调色缓存，监听 data-accent 变化，帧循环不再每帧 getComputedStyle；
// 4. 中心波形降采样到固定点数，环形角度与三角函数预计算；
// 5. 待机（无音频能量）时降到 30fps，中心光晕渐变按画布尺寸缓存。
export function createVisualizer(canvas, analyser, opts = {}) {
  const ctx = canvas.getContext('2d');
  let raf = 0;
  let freq = null;
  let timeData = null;
  let running = false;
  let active = false;
  let needMeasure = true;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let cssW = 0;
  let cssH = 0;
  // 平滑后的声场能量（0..1），供外部（如正在播放页背景）做「随旋律流动」的轻反馈
  let smoothEnergy = 0;
  let accentColor = '';
  let glowGrad = null;
  let glowGradKey = '';
  let idleTick = 0;
  let resizeObserver = null;
  let accentObserver = null;

  const BARS = 72;
  const WAVE_POINTS = 320;
  const barCos = new Float32Array(BARS);
  const barSin = new Float32Array(BARS);
  for (let i = 0; i < BARS; i++) {
    const ang = (i / BARS) * Math.PI * 2 - Math.PI / 2;
    barCos[i] = Math.cos(ang);
    barSin[i] = Math.sin(ang);
  }

  const pulseGetter = typeof opts.getPulse === 'function' ? opts.getPulse : () => 0;
  const glowGetter = typeof opts.getGlow === 'function' ? opts.getGlow : () => 0;
  const safe01 = (fn) => {
    let v = 0;
    try { v = fn() || 0; } catch (_) { v = 0; }
    return Math.max(0, Math.min(1, v));
  };

  function measure() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return false;
    const ndpr = Math.min(window.devicePixelRatio || 1, 2);
    const nw = Math.round(w * ndpr);
    const nh = Math.round(h * ndpr);
    if (dpr !== ndpr || canvas.width !== nw || canvas.height !== nh) {
      dpr = ndpr;
      canvas.width = nw;
      canvas.height = nh;
      glowGrad = null;
      glowGradKey = '';
    }
    cssW = w;
    cssH = h;
    return true;
  }

  function accent() {
    if (!accentColor) {
      accentColor = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#7c8cff';
    }
    return accentColor;
  }

  function invalidateAccent() {
    accentColor = '';
    glowGrad = null;
    glowGradKey = '';
  }

  // 声场面板与正在播放页共用同一块画布：任一可见就需要绘制
  function shouldBeActive() {
    const app = document.getElementById('app');
    const np = document.getElementById('np');
    return !!((app && app.classList.contains('stage-open'))
      || (np && np.classList.contains('open')));
  }

  function schedule() {
    if (!raf && running && active) raf = requestAnimationFrame(frame);
  }

  function frame(ts = 0) {
    raf = 0;
    if (!running || !active) return;
    if (needMeasure) {
      needMeasure = false;
      measure();
    }
    if (!freq || !cssW || !cssH) {
      schedule();
      return;
    }

    analyser.getByteFrequencyData(freq);
    let energy = 0;
    for (let i = 0; i < freq.length; i++) energy += freq[i];
    energy = energy / freq.length / 255;
    const idle = energy < 0.008;
    const t = ts / 1000;
    // 低频滤波 + 慢升快降包络：脉冲不突兀，停播后自然回落
    smoothEnergy = idle
      ? smoothEnergy * 0.9
      : smoothEnergy * 0.78 + energy * 0.22;

    // 待机画面只是呼吸波形，30fps 足够，省下一半绘制开销
    if (idle) {
      idleTick++;
      if (idleTick % 2) {
        schedule();
        return;
      }
    }

    analyser.getByteTimeDomainData(timeData);

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const baseR = Math.min(w, h) * 0.255;
    const col = accent();

    // 环形频谱
    const step = Math.max(1, Math.floor(freq.length / BARS));
    // 拍点脉冲只做很轻的外扩，避免频谱整圈跳动
    const pulse = safe01(pulseGetter);
    const glow = safe01(glowGetter);
    const idleStrokeAlpha = idle ? 0.18 : 0.32;
    const strokeAlphaSpan = idle ? 0.35 : 0.68;
    ctx.strokeStyle = col;
    ctx.lineWidth = (Math.PI * 2 * baseR) / BARS * 0.56;
    ctx.lineCap = 'round';
    for (let i = 0; i < BARS; i++) {
      let v;
      if (idle) {
        v = 0.16 + 0.1 * (0.5 + 0.5 * Math.sin(t * 1.7 + i * 0.34));
      } else {
        v = freq[i * step] / 255;
      }
      const len = baseR * 0.92 + v * baseR * (1.1 + pulse * 0.16);
      ctx.globalAlpha = idleStrokeAlpha + v * strokeAlphaSpan;
      ctx.beginPath();
      ctx.moveTo(cx + barCos[i] * baseR, cy + barSin[i] * baseR);
      ctx.lineTo(cx + barCos[i] * len, cy + barSin[i] * len);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 中心波形：按固定点数降采样，2048 点全画对观感没有增益
    const waveCount = Math.min(WAVE_POINTS, timeData.length);
    const waveStep = timeData.length / waveCount;
    ctx.beginPath();
    for (let i = 0; i < waveCount; i++) {
      const wave = idle
        ? Math.sin(t * 1.4 + i * 0.035) * 0.14 + Math.sin(t * 0.7 + i * 0.011) * 0.07
        : (timeData[Math.floor(i * waveStep)] - 128) / 128;
      const x = (i / (waveCount - 1)) * w;
      const y = cy + wave * baseR * 0.52;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = col;
    ctx.globalAlpha = idle ? 0.24 : 0.5;
    ctx.lineWidth = 1.6 * dpr;
    ctx.stroke();
    ctx.globalAlpha = 1;

    // 中心光晕：渐变只跟强调色和画布尺寸有关，缓存复用
    const avg = idle ? 0.1 + 0.04 * Math.sin(t * 1.2) : energy;
    const gkey = col + '|' + baseR.toFixed(1);
    if (glowGradKey !== gkey) {
      glowGradKey = gkey;
      glowGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, baseR * 0.95);
      glowGrad.addColorStop(0, col);
      glowGrad.addColorStop(1, 'transparent');
    }
    // 听歌模式给一圈静态光晕；有节拍时再叠一层脉冲，减少动态时 pulse 恒为 0
    ctx.globalAlpha = 0.08 + avg * 0.22 + glow * 0.18 + pulse * 0.22;
    ctx.fillStyle = glowGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, baseR * (0.55 + avg * 0.5 + pulse * 0.1), 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    schedule();
  }

  return {
    start() {
      if (running) return;
      running = true;
      measure();
      needMeasure = false;
      freq = new Uint8Array(analyser.frequencyBinCount);
      timeData = new Uint8Array(analyser.fftSize);
      if (typeof ResizeObserver === 'function') {
        resizeObserver = new ResizeObserver(() => {
          needMeasure = true;
          if (active) schedule();
        });
        resizeObserver.observe(canvas);
      }
      accentObserver = new MutationObserver(invalidateAccent);
      accentObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-accent'],
      });
      active = shouldBeActive();
      if (active) schedule();
    },
    stop() {
      running = false;
      active = false;
      cancelAnimationFrame(raf);
      raf = 0;
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      if (accentObserver) {
        accentObserver.disconnect();
        accentObserver = null;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    },
    /** 外部（声场 / 正在播放页）控制可见性；不可见时彻底停掉 rAF */
    setActive(next) {
      next = !!next;
      if (next === active) return;
      active = next;
      if (active) {
        needMeasure = true;
        schedule();
      } else {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    },
    /** 当前平滑声场能量（0..1） */
    get energy() { return smoothEnergy; },
  };
}
