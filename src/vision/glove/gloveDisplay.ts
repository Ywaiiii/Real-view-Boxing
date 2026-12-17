import type { GloveSample } from './GloveRuntime';
import type { GloveSide } from './GloveTracker';

export interface GloveDisplayState {
  x: number;
  y: number;
  depth: number;
  rotation: number;
  scale: number;
  tracking: boolean;
}

/** 本侧守备位（拳套平面归一化坐标） */
export const GLOVE_REST_POSE: Record<GloveSide, { x: number; y: number; rotation: number }> = {
  left: { x: 0.25, y: 0.86, rotation: -0.3 },
  right: { x: 0.75, y: 0.86, rotation: 0.3 },
};

export const GLOVE_REST_SCALE = 0.92;
const RETURN_TAU_MS = 150;

export function createGloveDisplayState(side: GloveSide): GloveDisplayState {
  const rest = GLOVE_REST_POSE[side];
  return {
    x: rest.x,
    y: rest.y,
    depth: 0,
    rotation: rest.rotation,
    scale: GLOVE_REST_SCALE,
    tracking: false,
  };
}

export function resetGloveDisplayState(state: GloveDisplayState, side: GloveSide): void {
  const rest = GLOVE_REST_POSE[side];
  state.x = rest.x;
  state.y = rest.y;
  state.depth = 0;
  state.rotation = rest.rotation;
  state.scale = GLOVE_REST_SCALE;
  state.tracking = false;
}

/**
 * 推进拳套显示状态：
 * - 追踪有效：直接采用 sample（滤波 + 有限外推已在 runtime 完成），不再叠加额外平滑，避免二次迟滞；
 * - 追踪丢失 / 不可见：向本侧守备位平滑回收（时间常数 150ms），自然回位而不是瞬移或僵停。
 */
export function stepGloveDisplay(
  state: GloveDisplayState,
  side: GloveSide,
  sample: GloveSample,
  dtMs: number,
): void {
  if (sample.valid) {
    state.x = sample.x;
    state.y = sample.y;
    state.depth = sample.depth;
    state.rotation = sample.rotation;
    state.scale = sample.scale;
    state.tracking = true;
    return;
  }
  const rest = GLOVE_REST_POSE[side];
  const dt = Math.max(0, Math.min(dtMs, 120));
  const k = 1 - Math.exp(-dt / RETURN_TAU_MS);
  state.x += (rest.x - state.x) * k;
  state.y += (rest.y - state.y) * k;
  state.depth += (0 - state.depth) * k;
  state.rotation += (rest.rotation - state.rotation) * k;
  state.scale += (GLOVE_REST_SCALE - state.scale) * k;
  state.tracking = false;
}
