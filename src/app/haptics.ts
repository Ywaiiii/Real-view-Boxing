import type { GameEvent } from '../game/core/types';

export type HapticPattern = number | number[];

/**
 * 事件 → 震动模式（毫秒）。只描述“想要什么震动”，不直接触碰浏览器 API，方便单测。
 * 仅在玩家相关的事件上给反馈：
 * - 玩家命中对手：轻震（COUNTER / KO 加重）
 * - 玩家被打中 / 被破防 / 格挡：反馈更强的震动
 * - 玩家成功闪避：轻微脉冲
 */
export function vibrationForEvent(event: GameEvent): HapticPattern | null {
  switch (event.type) {
    case 'hit':
      if (event.target === 'opponent') {
        if (event.lethal) return [24, 20, 48];
        return event.counter ? [30, 18, 30] : 24;
      }
      return event.lethal ? [90, 40, 90] : [55];
    case 'block':
      if (event.guardBroken) return null;
      return event.guard === 'full' ? 14 : 10;
    case 'guardBreak':
      return event.target === 'player' ? [40, 30, 70] : [30, 24, 46];
    case 'dodge':
      return event.by === 'player' ? 16 : null;
    case 'ko':
      return [80, 50, 130];
    case 'timeUp':
      return [30, 40, 30];
    default:
      return null;
  }
}

export interface VibrationTarget {
  vibrate?: (pattern: HapticPattern) => boolean;
}

/** 设备支持时触发震动；不支持或调用被拒时静默返回 false */
export function triggerHaptics(
  event: GameEvent,
  target: VibrationTarget | undefined = typeof navigator !== 'undefined' ? navigator : undefined,
): boolean {
  const pattern = vibrationForEvent(event);
  if (pattern === null || !target || typeof target.vibrate !== 'function') return false;
  try {
    target.vibrate(pattern);
    return true;
  } catch {
    return false;
  }
}
