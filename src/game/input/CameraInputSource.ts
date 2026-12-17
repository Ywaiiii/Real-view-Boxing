import type { ActionEvent } from '../../vision/types';
import type { DodgeDirection, GuardLevel, InputFrame, Side } from '../core/types';
import type { InputSource } from './types';

export interface CameraSourceOptions {
  /** 识别器实时格挡等级（双手高位 = full，单手高位 = half）；不传时仅依赖 GUARD 事件锁存 */
  guardProvider?: () => GuardLevel;
  /** 单调时钟（毫秒），默认 performance.now；测试可注入 */
  now?: () => number;
  /** 同一只手两次有效出拳事件的最短间隔（ms），丢弃冷却内的重复/抖动事件 */
  punchCooldownMs?: number;
  /** 两次有效闪避事件的最短间隔（ms） */
  dodgeCooldownMs?: number;
  /** GUARD 事件触发后至少保持完整格挡的时长（ms） */
  guardLatchMs?: number;
  /** 实时格挡等级掉落后的释放宽限（ms），避免单帧识别波动让防御闪烁 */
  guardReleaseGraceMs?: number;
}

export const CAMERA_SOURCE_DEFAULTS = {
  punchCooldownMs: 320,
  dodgeCooldownMs: 420,
  guardLatchMs: 260,
  guardReleaseGraceMs: 160,
} as const;

const GUARD_RANK: Record<GuardLevel, number> = { none: 0, half: 1, full: 2 };
const MAX_QUEUED_PUNCHES = 2;
const MAX_SEEN_IDS = 64;
const NEVER = Number.NEGATIVE_INFINITY;

interface StrikeEntry {
  side: Side;
  speed: number | null;
  /** 来源识别事件 ID（追溯与去重；旧事件缺省 ID 时为空） */
  actionId?: string;
}

function normalizeGuard(level: GuardLevel | null | undefined): GuardLevel {
  return level === 'full' || level === 'half' ? level : 'none';
}

/**
 * 视觉动作事件 → 游戏输入帧 的解耦适配器。
 * - 只消费 ActionRecognizer 输出的统一 ActionEvent，不依赖 MediaPipe / DOM / Phaser；
 * - 边缘触发：每条事件最多兑换一次输入，同一通道冷却内的重复事件（单帧识别抖动）直接丢弃；
 * - 格挡是“持续状态”而非一次性动作：以识别器实时 guardLevel 为准，叠加 GUARD 事件锁存与释放宽限；
 * - 真正出拳还要经过战斗引擎自身的攻击状态（前摇 / 命中 / 收招）与输入缓冲校验。
 */
export class CameraInputSource implements InputSource {
  readonly kind = 'camera' as const;

  private readonly guardProvider?: () => GuardLevel;
  private readonly now: () => number;
  private readonly punchCooldownMs: number;
  private readonly dodgeCooldownMs: number;
  private readonly guardLatchMs: number;
  private readonly guardReleaseGraceMs: number;

  private enabled = true;
  private disposed = false;

  private punchQueue: StrikeEntry[] = [];
  private hookQueue: StrikeEntry[] = [];
  private dodgeQueue: DodgeDirection | null = null;
  private readonly nextPunchAt: Record<Side, number> = { left: NEVER, right: NEVER };
  private nextDodgeAt = NEVER;
  private lastEventTs = NEVER;
  /** 已处理过的事件 ID（环形保留最近若干条）：同一条识别事件绝不重复兑换为输入 */
  private readonly seenIds = new Set<string>();
  private readonly seenOrder: string[] = [];

  private guardLatchLevel: GuardLevel = 'none';
  private guardLatchUntil = NEVER;
  private heldGuard: GuardLevel = 'none';
  private heldGuardAt = NEVER;

  constructor(options: CameraSourceOptions = {}) {
    this.guardProvider = options.guardProvider;
    this.now = options.now ?? (() => performance.now());
    this.punchCooldownMs = options.punchCooldownMs ?? CAMERA_SOURCE_DEFAULTS.punchCooldownMs;
    this.dodgeCooldownMs = options.dodgeCooldownMs ?? CAMERA_SOURCE_DEFAULTS.dodgeCooldownMs;
    this.guardLatchMs = options.guardLatchMs ?? CAMERA_SOURCE_DEFAULTS.guardLatchMs;
    this.guardReleaseGraceMs =
      options.guardReleaseGraceMs ?? CAMERA_SOURCE_DEFAULTS.guardReleaseGraceMs;
  }

  /** 喂入一条视觉动作事件；返回是否被接受为有效输入 */
  ingestEvent(event: ActionEvent): boolean {
    if (!this.enabled || this.disposed) return false;
    const id = typeof event.id === 'string' && event.id.length > 0 ? event.id : null;
    if (id !== null) {
      if (this.seenIds.has(id)) return false;
      this.markSeen(id);
    }
    const ts = Number.isFinite(event.timestamp) ? event.timestamp : this.now();
    if (ts < this.lastEventTs) return false;
    this.lastEventTs = ts;

    switch (event.type) {
      case 'PUNCH_LEFT':
        return this.queueStrike('left', 'straight', ts, event.metrics?.speed ?? null, id);
      case 'PUNCH_RIGHT':
        return this.queueStrike('right', 'straight', ts, event.metrics?.speed ?? null, id);
      case 'HOOK_LEFT':
        return this.queueStrike('left', 'hook', ts, event.metrics?.speed ?? null, id);
      case 'HOOK_RIGHT':
        return this.queueStrike('right', 'hook', ts, event.metrics?.speed ?? null, id);
      case 'DODGE_LEFT':
        return this.queueDodge('left', ts);
      case 'DODGE_RIGHT':
        return this.queueDodge('right', ts);
      case 'GUARD':
        return this.latchGuard(ts);
      default:
        return false;
    }
  }

  ingestEvents(events: readonly ActionEvent[]): number {
    let accepted = 0;
    for (const event of events) {
      if (this.ingestEvent(event)) accepted += 1;
    }
    return accepted;
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) this.clearBuffered();
  }

  poll(): InputFrame {
    if (!this.enabled || this.disposed) {
      return { punches: [], hooks: [], dodge: null, guard: 'none' };
    }
    const punchEntries = this.punchQueue;
    this.punchQueue = [];
    const hookEntries = this.hookQueue;
    this.hookQueue = [];
    const dodge = this.dodgeQueue;
    this.dodgeQueue = null;
    const punches = punchEntries.map((entry) => entry.side);
    const hooks = hookEntries.map((entry) => entry.side);
    const strikeIds: Partial<Record<Side, string>> = {};
    for (const entry of punchEntries) {
      if (entry.actionId !== undefined) strikeIds[entry.side] = entry.actionId;
    }
    for (const entry of hookEntries) {
      if (entry.actionId !== undefined) strikeIds[entry.side] = entry.actionId;
    }
    const frame: InputFrame = {
      punches,
      hooks,
      dodge,
      guard: this.resolveGuard(),
      ...(Object.keys(strikeIds).length > 0 ? { strikeIds } : {}),
    };
    // 引擎优先消费勾拳队列，速度随之取最后一记被消费的出拳
    const speed =
      hookEntries.length > 0
        ? hookEntries[hookEntries.length - 1]?.speed
        : punchEntries.length > 0
          ? punchEntries[punchEntries.length - 1]?.speed
          : null;
    if (typeof speed === 'number' && Number.isFinite(speed) && speed > 0) {
      frame.punchSpeed = speed;
    }
    return frame;
  }

  reset(): void {
    this.clearBuffered();
    this.nextPunchAt.left = NEVER;
    this.nextPunchAt.right = NEVER;
    this.nextDodgeAt = NEVER;
    this.lastEventTs = NEVER;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.reset();
  }

  // ---------------------------------------------------------------- internal

  private markSeen(id: string): void {
    this.seenIds.add(id);
    this.seenOrder.push(id);
    while (this.seenOrder.length > MAX_SEEN_IDS) {
      const old = this.seenOrder.shift();
      if (old !== undefined) this.seenIds.delete(old);
    }
  }

  private clearBuffered(): void {
    this.punchQueue = [];
    this.hookQueue = [];
    this.dodgeQueue = null;
    this.guardLatchLevel = 'none';
    this.guardLatchUntil = NEVER;
    this.heldGuard = 'none';
    this.heldGuardAt = NEVER;
  }

  private queueStrike(
    side: Side,
    kind: 'straight' | 'hook',
    ts: number,
    speed: number | null,
    actionId: string | null,
  ): boolean {
    if (ts < this.nextPunchAt[side]) return false;
    const queue = kind === 'hook' ? this.hookQueue : this.punchQueue;
    if (queue.length >= MAX_QUEUED_PUNCHES) return false;
    this.nextPunchAt[side] = ts + this.punchCooldownMs;
    const recorded =
      typeof speed === 'number' && Number.isFinite(speed) && speed > 0 ? speed : null;
    queue.push({ side, speed: recorded, ...(actionId !== null ? { actionId } : {}) });
    return true;
  }

  private queueDodge(direction: DodgeDirection, ts: number): boolean {
    if (ts < this.nextDodgeAt) return false;
    if (this.dodgeQueue !== null) return false;
    this.nextDodgeAt = ts + this.dodgeCooldownMs;
    this.dodgeQueue = direction;
    return true;
  }

  private latchGuard(ts: number): boolean {
    this.guardLatchLevel = 'full';
    this.guardLatchUntil = Math.max(this.guardLatchUntil, ts + this.guardLatchMs);
    return true;
  }

  private resolveGuard(): GuardLevel {
    const now = this.now();
    const live = normalizeGuard(this.guardProvider?.());
    let level: GuardLevel;

    if (GUARD_RANK[live] >= GUARD_RANK[this.heldGuard]) {
      this.heldGuard = live;
      this.heldGuardAt = now;
      level = live;
    } else if (
      this.guardReleaseGraceMs > 0 &&
      now - this.heldGuardAt <= this.guardReleaseGraceMs
    ) {
      level = this.heldGuard;
    } else {
      this.heldGuard = live;
      this.heldGuardAt = now;
      level = live;
    }

    if (now < this.guardLatchUntil) {
      if (GUARD_RANK[this.guardLatchLevel] > GUARD_RANK[level]) level = this.guardLatchLevel;
    } else if (this.guardLatchLevel !== 'none') {
      this.guardLatchLevel = 'none';
    }
    return level;
  }
}
