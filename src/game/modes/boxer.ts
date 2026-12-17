import { BOXING_RULES } from '../core/rules';
import type {
  AttackSnapshot,
  AttackState,
  DodgeDirection,
  DodgeSnapshot,
  DodgeState,
  FighterId,
  FighterSnapshot,
  FighterStatus,
  GuardLevel,
  InputFrame,
  PunchKind,
  Side,
} from '../core/types';

const HIT_FLASH_MS = 180;
const STRIKE_PHASE_MS = 100;
const NEVER = -1_000_000;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export interface BoxerActorOptions {
  id: FighterId;
  name: string;
  maxHp?: number;
  maxStamina?: number;
  /** 固定出拳前摇（AI 对手）；不传则使用玩家拳种前摇 */
  windupMs?: number | null;
}

export interface AttackStarted {
  hand: Side;
  kind: PunchKind;
  windupMs: number;
  totalMs: number;
  /** 来源识别事件的唯一动作 ID（输入帧未携带时为空） */
  actionId?: string;
}

export interface ApplyInputOptions {
  allowAttack?: boolean;
  allowDodge?: boolean;
  windupOverride?: number;
}

/**
 * 可复用的拳手动作状态机（体力恢复、出拳前摇/命中/收招、闪避无敌、受击硬直、破防、KO、连击追踪）。
 * 供各游戏模式引擎复用同一套时序与数值，但不包含任何模式计分与对手 AI 决策。
 */
export class BoxerActor {
  readonly id: FighterId;
  readonly name: string;
  readonly maxHp: number;
  readonly maxStamina: number;

  hp: number;
  stamina: number;
  state: FighterStatus = 'idle';
  stateElapsedMs = 0;
  stateDurationMs = 0;
  guardLevel: GuardLevel = 'none';
  attack: AttackState | null = null;
  dodge: DodgeState | null = null;
  pendingPunch: { hand: Side; kind: PunchKind; atMs: number; actionId?: string } | null = null;
  lastStaminaSpendAtMs = 0;
  lastHitAtMs = NEVER;
  combo: { lastHand: Side | null; lastHitAtMs: number; hits: number } = {
    lastHand: null,
    lastHitAtMs: NEVER,
    hits: 0,
  };
  score = 0;
  actionSerial = 0;

  private readonly windupOverride: number | null;

  constructor(options: BoxerActorOptions) {
    this.id = options.id;
    this.name = options.name;
    this.maxHp = options.maxHp ?? BOXING_RULES.maxHp;
    this.maxStamina = options.maxStamina ?? BOXING_RULES.maxStamina;
    this.hp = this.maxHp;
    this.stamina = this.maxStamina;
    this.windupOverride = options.windupMs ?? null;
  }

  /** 推进计时器：体力恢复、出拳/闪避进度、受击硬直与破防恢复 */
  advance(dtMs: number, nowMs: number): void {
    if (this.state !== 'ko') {
      const sinceSpend = nowMs - this.lastStaminaSpendAtMs;
      if (sinceSpend >= BOXING_RULES.staminaRegenDelayMs) {
        const regen = (BOXING_RULES.staminaRegenPerSec * dtMs) / 1000;
        this.stamina = Math.min(this.maxStamina, this.stamina + regen);
      }
    }
    if (this.state === 'attack' && this.attack) {
      this.attack.elapsedMs += dtMs;
    } else if (this.state === 'dodge' && this.dodge) {
      this.dodge.elapsedMs += dtMs;
    } else if (this.state === 'hitstun' || this.state === 'guardBroken') {
      this.stateElapsedMs += dtMs;
      if (this.stateElapsedMs >= this.stateDurationMs) {
        this.state = 'idle';
        this.stateElapsedMs = 0;
        this.stateDurationMs = 0;
      }
    }
  }

  applyInput(input: InputFrame, nowMs: number, opts: ApplyInputOptions = {}): AttackStarted | null {
    if (this.state === 'ko') {
      this.guardLevel = 'none';
      return null;
    }
    if (this.state === 'guardBroken') {
      this.guardLevel = 'none';
      this.pendingPunch = null;
      return null;
    }

    this.guardLevel = input.guard;

    if (this.pendingPunch && nowMs - this.pendingPunch.atMs > BOXING_RULES.punch.bufferMs) {
      this.pendingPunch = null;
    }
    if (input.hooks.length > 0) {
      const hand = input.hooks[input.hooks.length - 1];
      if (hand) {
        this.pendingPunch = { hand, kind: 'hook', atMs: nowMs, actionId: input.strikeIds?.[hand] };
      }
    } else if (input.punches.length > 0) {
      const hand = input.punches[input.punches.length - 1];
      if (hand) {
        this.pendingPunch = {
          hand,
          kind: 'straight',
          atMs: nowMs,
          actionId: input.strikeIds?.[hand],
        };
      }
    }

    if (this.state !== 'idle') return null;

    if (this.pendingPunch) {
      const { hand, kind, actionId } = this.pendingPunch;
      this.pendingPunch = null;
      if (opts.allowAttack === false) return null;
      const rule = kind === 'hook' ? BOXING_RULES.hook : BOXING_RULES.punch;
      if (this.stamina >= rule.staminaCost) {
        return this.startAttack(hand, kind, nowMs, opts.windupOverride, actionId);
      }
    }

    if (opts.allowDodge !== false && input.dodge && this.stamina >= BOXING_RULES.dodge.staminaCost) {
      this.startDodge(input.dodge, nowMs);
    }
    return null;
  }

  startAttack(
    hand: Side,
    kind: PunchKind,
    nowMs: number,
    windupOverride?: number,
    actionId?: string,
  ): AttackStarted {
    const rule = kind === 'hook' ? BOXING_RULES.hook : BOXING_RULES.punch;
    const windupMs =
      windupOverride ?? (this.windupOverride !== null ? this.windupOverride : rule.playerWindupMs);
    const totalMs = windupMs + rule.recoveryMs;
    this.state = 'attack';
    this.stateElapsedMs = 0;
    this.stateDurationMs = totalMs;
    this.attack = {
      hand,
      kind,
      elapsedMs: 0,
      hitAtMs: windupMs,
      totalMs,
      resolved: false,
      ...(actionId !== undefined ? { actionId } : {}),
    };
    this.dodge = null;
    this.stamina = Math.max(0, this.stamina - rule.staminaCost);
    this.lastStaminaSpendAtMs = nowMs;
    this.actionSerial += 1;
    return { hand, kind, windupMs, totalMs, ...(actionId !== undefined ? { actionId } : {}) };
  }

  startDodge(direction: DodgeDirection, nowMs: number): DodgeDirection {
    this.state = 'dodge';
    this.stateElapsedMs = 0;
    this.stateDurationMs = BOXING_RULES.dodge.totalMs;
    this.dodge = {
      direction,
      elapsedMs: 0,
      totalMs: BOXING_RULES.dodge.totalMs,
      invulnStartMs: BOXING_RULES.dodge.invulnStartMs,
      invulnEndMs: BOXING_RULES.dodge.invulnEndMs,
      rewarded: false,
    };
    this.attack = null;
    this.pendingPunch = null;
    this.stamina = Math.max(0, this.stamina - BOXING_RULES.dodge.staminaCost);
    this.lastStaminaSpendAtMs = nowMs;
    return direction;
  }

  /** 命中瞬间取出待结算攻击（每次出拳只返回一次） */
  takePendingHit(): { hand: Side; kind: PunchKind } | null {
    const attack = this.attack;
    if (
      this.state === 'attack' &&
      attack &&
      !attack.resolved &&
      attack.elapsedMs >= attack.hitAtMs
    ) {
      attack.resolved = true;
      return { hand: attack.hand, kind: attack.kind };
    }
    return null;
  }

  /** 出拳/闪避动作播放完毕后回到待机 */
  cleanup(): void {
    if (this.state === 'attack' && this.attack && this.attack.elapsedMs >= this.attack.totalMs) {
      this.state = 'idle';
      this.attack = null;
      this.stateElapsedMs = 0;
      this.stateDurationMs = 0;
    } else if (this.state === 'dodge' && this.dodge && this.dodge.elapsedMs >= this.dodge.totalMs) {
      this.state = 'idle';
      this.dodge = null;
      this.stateElapsedMs = 0;
      this.stateDurationMs = 0;
    }
  }

  isInvulnerable(): boolean {
    const dodge = this.dodge;
    return (
      this.state === 'dodge' &&
      dodge !== null &&
      dodge.elapsedMs >= dodge.invulnStartMs &&
      dodge.elapsedMs <= dodge.invulnEndMs
    );
  }

  /** 只扣血并触发受击闪白（格挡成功时使用），不打断当前动作 */
  applyDamageOnly(damage: number, nowMs: number): { hpAfter: number; lethal: boolean } {
    this.hp = Math.max(0, round1(this.hp - damage));
    this.lastHitAtMs = nowMs;
    const lethal = this.hp <= 0;
    if (lethal) this.ko();
    return { hpAfter: this.hp, lethal };
  }

  /** 干净命中：扣血、打断动作并进入硬直 / 破防 / KO */
  applyHit(
    damage: number,
    nowMs: number,
    opts: { stunMs?: number; guardBroken?: boolean } = {},
  ): { hpAfter: number; lethal: boolean } {
    this.hp = Math.max(0, round1(this.hp - damage));
    this.lastHitAtMs = nowMs;
    this.attack = null;
    this.dodge = null;
    this.pendingPunch = null;
    const lethal = this.hp <= 0;
    if (lethal) {
      this.ko();
    } else if (opts.guardBroken) {
      this.state = 'guardBroken';
      this.stateElapsedMs = 0;
      this.stateDurationMs = BOXING_RULES.guard.guardBreakStunMs;
      this.guardLevel = 'none';
    } else {
      this.state = 'hitstun';
      this.stateElapsedMs = 0;
      this.stateDurationMs = opts.stunMs ?? BOXING_RULES.hitstunMs;
    }
    return { hpAfter: this.hp, lethal };
  }

  /** 不扣血的受击反馈（沙袋 / 陪练被击中时触发闪白与轻硬直） */
  reactHit(nowMs: number, stunMs = 140): void {
    this.lastHitAtMs = nowMs;
    if (this.state === 'idle') {
      this.state = 'hitstun';
      this.stateElapsedMs = 0;
      this.stateDurationMs = stunMs;
    }
  }

  ko(): void {
    this.hp = 0;
    this.state = 'ko';
    this.stateElapsedMs = 0;
    this.stateDurationMs = 0;
    this.guardLevel = 'none';
    this.attack = null;
    this.dodge = null;
    this.pendingPunch = null;
  }

  /** 登记一次干净命中：窗口内左右手交替才累计连击 */
  registerHit(hand: Side, nowMs: number): { hits: number; multiplier: number } {
    const punch = BOXING_RULES.punch;
    const alternates =
      this.combo.lastHand !== null &&
      this.combo.lastHand !== hand &&
      nowMs - this.combo.lastHitAtMs <= punch.comboWindowMs &&
      this.combo.hits > 0;
    const hits = alternates ? this.combo.hits + 1 : 1;
    this.combo = { lastHand: hand, lastHitAtMs: nowMs, hits };
    return {
      hits,
      multiplier: 1 + Math.min(punch.comboMaxBonus, punch.comboStepBonus * (hits - 1)),
    };
  }

  resetCombo(): void {
    this.combo = { lastHand: null, lastHitAtMs: NEVER, hits: 0 };
  }

  isComboActive(nowMs: number): boolean {
    return (
      this.combo.hits > 0 &&
      this.combo.lastHitAtMs >= 0 &&
      nowMs - this.combo.lastHitAtMs <= BOXING_RULES.punch.comboWindowMs
    );
  }

  snapshot(nowMs: number): FighterSnapshot {
    const effectiveGuard: GuardLevel = this.state === 'idle' ? this.guardLevel : 'none';
    const comboActive = this.isComboActive(nowMs);

    let attack: AttackSnapshot | null = null;
    if (this.attack) {
      const a = this.attack;
      const phase: AttackSnapshot['phase'] =
        a.elapsedMs < a.hitAtMs
          ? 'windup'
          : a.elapsedMs < a.hitAtMs + STRIKE_PHASE_MS
            ? 'strike'
            : 'recover';
      attack = {
        hand: a.hand,
        kind: a.kind,
        elapsedMs: a.elapsedMs,
        hitAtMs: a.hitAtMs,
        totalMs: a.totalMs,
        resolved: a.resolved,
        progress: clamp(a.elapsedMs / Math.max(1, a.hitAtMs), 0, 1),
        phase,
        ...(a.actionId !== undefined ? { actionId: a.actionId } : {}),
      };
    }

    let dodge: DodgeSnapshot | null = null;
    if (this.dodge) {
      const d = this.dodge;
      dodge = {
        direction: d.direction,
        elapsedMs: d.elapsedMs,
        totalMs: d.totalMs,
        invulnerable: d.elapsedMs >= d.invulnStartMs && d.elapsedMs <= d.invulnEndMs,
      };
    }

    const stateDurationMs =
      this.state === 'attack' && this.attack
        ? this.attack.totalMs
        : this.state === 'dodge' && this.dodge
          ? this.dodge.totalMs
          : this.stateDurationMs;

    const hitFlash = clamp(1 - (nowMs - this.lastHitAtMs) / HIT_FLASH_MS, 0, 1);

    return {
      id: this.id,
      name: this.name,
      hp: this.hp,
      maxHp: this.maxHp,
      stamina: this.stamina,
      maxStamina: this.maxStamina,
      state: this.state,
      stateElapsedMs: this.stateElapsedMs,
      stateDurationMs,
      guardLevel: effectiveGuard,
      attack,
      dodge,
      comboHits: comboActive ? this.combo.hits : 0,
      comboMultiplier: comboActive
        ? 1 +
          Math.min(
            BOXING_RULES.punch.comboMaxBonus,
            BOXING_RULES.punch.comboStepBonus * (this.combo.hits - 1),
          )
        : 1,
      comboExpiresInMs: comboActive
        ? Math.max(0, this.combo.lastHitAtMs + BOXING_RULES.punch.comboWindowMs - nowMs)
        : 0,
      hitFlash,
      score: this.score,
    };
  }
}
