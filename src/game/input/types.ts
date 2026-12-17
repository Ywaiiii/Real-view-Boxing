import type { DodgeDirection, GuardLevel, InputFrame, Side } from '../../game/core/types';

/** 每 tick 由输入源生成的控制帧，键盘与视觉识别（CameraInputSource）共用此协议 */
export type { InputFrame };

export interface InputSource {
  readonly kind: 'keyboard' | 'camera';
  /** 取出自上次调用以来累积的输入，返回当前 tick 的控制帧 */
  poll(): InputFrame;
  /** 清空未消费的输入（暂停、失焦、重开时调用） */
  reset(): void;
  /** 对局暂停/恢复时由输入路由统一开关；禁用期间的新输入必须丢弃 */
  setEnabled?(enabled: boolean): void;
  dispose(): void;
}

export const EMPTY_INPUT: InputFrame = {
  punches: [],
  hooks: [],
  dodge: null,
  guard: 'none',
};

export function createInputFrame(
  punches: Side[] = [],
  dodge: DodgeDirection | null = null,
  guard: GuardLevel = 'none',
  hooks: Side[] = [],
): InputFrame {
  return { punches: [...punches], hooks: [...hooks], dodge, guard };
}

export type { DodgeDirection, GuardLevel, Side };
