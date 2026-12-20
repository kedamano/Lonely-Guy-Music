// AutoMix 编排纯函数：把曲尾淡变起点、下一首入场点对齐到节拍网格
// 不依赖 DOM / AudioContext，便于 node 单测；任何异常输入都回落普通交叉淡变
import { normalizeFade, MIN_FADE } from './crossfade.js';

export const AUTOMIX_MIN_CONFIDENCE = 0.35;
export const AUTOMIX_MAX_SHIFT = 0.35;
export const AUTOMIX_MIN_TAIL = 1.5;
export const AUTOMIX_MAX_FADE = 12;

function finite(value, fallback = NaN) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function usableGrid(grid) {
  return Array.isArray(grid) && grid.length >= 2;
}

// 找到 target 之后最近的拍点，且不能超过 upper；没有就返回 null
function firstBeatAfter(target, upper, grid) {
  let best = null;
  for (const item of grid) {
    const beat = finite(item);
    if (!Number.isFinite(beat) || beat < 0 || beat < target || beat > upper) continue;
    if (best == null || beat < best) best = beat;
  }
  return best;
}

/**
 * 对齐退出点：cur 为当前曲目总时长（秒），在 [cur - fadeSec, cur - minTail]
 * 区间里找最靠前的拍点。返回 null 表示没有可用拍点，调用方回落普通淡变。
 */
export function alignExit(cur, grid, fadeSec, minTail = AUTOMIX_MIN_TAIL) {
  const end = finite(cur);
  const fade = finite(fadeSec);
  const tail = Math.max(0, finite(minTail, AUTOMIX_MIN_TAIL));
  if (!(end > 0) || !(fade > 0) || !usableGrid(grid)) return null;
  const target = Math.max(0, end - fade);
  const upper = end - tail;
  if (upper < 0 || target > upper) return null;
  return firstBeatAfter(target, upper, grid);
}

/**
 * 对齐入场点：在 cur 附近 ±AUTOMIX_MAX_SHIFT 秒内找最近拍点。
 * minLead 用于过滤过近的拍点（默认 0）。
 */
export function alignEntry(cur, grid, minLead = 0) {
  const target = finite(cur);
  const lead = Math.max(0, finite(minLead, 0));
  if (!Number.isFinite(target) || !usableGrid(grid)) return null;
  let best = null;
  let bestDelta = Infinity;
  for (const item of grid) {
    const beat = finite(item);
    if (!Number.isFinite(beat) || beat < lead) continue;
    const delta = Math.abs(beat - target);
    if (delta <= AUTOMIX_MAX_SHIFT && delta < bestDelta) {
      best = beat;
      bestDelta = delta;
    }
  }
  return best;
}

/**
 * 生成一次 AutoMix 计划。
 * grid 必须是可信节拍网格（通常由 beatGrid(anchor, bpm, duration) 生成），
 * confidence 低于阈值、网格不足两个点或节拍不可信时返回 null。
 */
export function planMix(input = {}) {
  try {
    const duration = finite(input.duration);
    const fadeSec = finite(input.fadeSec);
    const confidence = finite(input.confidence, 0);
    const minConfidence = Math.max(0, Math.min(1, finite(input.minConfidence, AUTOMIX_MIN_CONFIDENCE)));
    const grid = input.grid;
    if (!(duration > 0) || !(fadeSec > 0) || !usableGrid(grid)) return null;
    if (confidence < minConfidence) return null;

    // 淡变时长先归一化到 [MIN_FADE, duration/2] 且不超过 12 秒
    let fade = normalizeFade(fadeSec, duration);
    const minFade = Math.max(MIN_FADE, finite(input.minFade, AUTOMIX_MIN_TAIL));
    if (fade > 0 && fade < minFade) fade = Math.min(minFade, duration / 2);
    if (!(fade > 0)) return null;

    const exitGrid = usableGrid(input.exitGrid) ? input.exitGrid : grid;
    const entryGrid = usableGrid(input.entryGrid) ? input.entryGrid : null;
    // 下一首 0 秒处本身就是强拍时不再做无意义的向后微调
    const entryBeat = entryGrid ? alignEntry(0, entryGrid, 0) : null;
    const alignedStart = alignExit(duration, exitGrid, fade, AUTOMIX_MIN_TAIL);

    if (alignedStart != null) {
      const alignedFade = Math.max(MIN_FADE, Math.min(fade, duration - alignedStart));
      return {
        startAt: alignedStart,
        fadeSec: alignedFade,
        exitBeat: alignedStart,
        entryBeat,
        aligned: true,
      };
    }

    const startAt = Math.max(0, duration - fade);
    return {
      startAt,
      fadeSec: fade,
      exitBeat: null,
      entryBeat,
      aligned: false,
    };
  } catch (_) {
    return null;
  }
}

/**
 * 调度决策：未到点等待，进入 0.25 秒窗口立即起淡变，
 * 超过窗口说明 timeupdate 已经错过节拍，直接硬切避免拖尾。
 */
export function mixDecision(plan, cur, hasNext = true) {
  if (!plan || hasNext === false) return 'hard';
  const startAt = finite(plan.startAt);
  const at = finite(cur);
  if (!Number.isFinite(startAt) || !Number.isFinite(at)) return 'hard';
  if (at < startAt) return 'wait';
  if (at < startAt + 0.25) return 'start';
  return 'hard';
}
