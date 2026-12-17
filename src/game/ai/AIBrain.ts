import type { Difficulty, FightSnapshot, GuardLevel, InputFrame, Side } from '../core/types';
import { BOXING_RULES, DIFFICULTY_PROFILES, type DifficultyProfile } from '../core/rules';
import { createRng, randomSeed, type Rng } from '../../shared/rng';

type AiMode = 'neutral' | 'guard' | 'attack' | 'recover';

interface TimedPattern {
  sides: Side[];
  index: number;
}

const EMPTY_FRAME: InputFrame = { punches: [], hooks: [], dodge: null, guard: 'none' };
const PREDICT_WINDOW_MS = 1500;

/**
 * AI 对手大脑：状态机 + 轻量预判。
 * 只通过 InputFrame 出拳与防守，与玩家共用同一套体力、冷却、破防与计分规则。
 * 不做“0 延迟读指令”：防守是在中立阶段主动选择的站姿，进攻带可反应前摇。
 */
export class AIBrain {
  readonly profile: DifficultyProfile;

  private readonly rng: Rng;
  private mode: AiMode = 'neutral';
  private modeTimerMs = 0;
  private attackCooldownMs: number;
  private pattern: TimedPattern = { sides: [], index: 0 };
  private stunned = false;
  private pendingWakeGuard = false;

  private lastSeenPunches = 0;
  private playerPunchTimes: number[] = [];

  constructor(difficulty: Difficulty, seed: number = randomSeed()) {
    this.profile = DIFFICULTY_PROFILES[difficulty];
    this.rng = createRng(seed);
    this.modeTimerMs = this.rand(this.profile.neutralMinMs, this.profile.neutralMaxMs);
    this.attackCooldownMs = this.profile.initialAttackDelayMs;
  }

  think(snapshot: FightSnapshot, dtMs: number): InputFrame {
    if (snapshot.phase !== 'fighting') return EMPTY_FRAME;

    const self = snapshot.opponent;
    if (self.state === 'ko') return EMPTY_FRAME;

    this.observePlayer(snapshot);

    if (self.state === 'hitstun' || self.state === 'guardBroken') {
      if (!this.stunned) {
        this.stunned = true;
        this.onStunned();
      }
      return EMPTY_FRAME;
    }
    this.stunned = false;

    this.attackCooldownMs = Math.max(0, this.attackCooldownMs - dtMs);
    this.modeTimerMs = Math.max(0, this.modeTimerMs - dtMs);

    if (self.state !== 'idle') {
      return EMPTY_FRAME;
    }

    if (this.pendingWakeGuard) {
      this.pendingWakeGuard = false;
      this.enterGuard(this.profile.wakeGuardMs);
    }

    this.transitionIfNeeded(self.guardLevel);

    switch (this.mode) {
      case 'guard':
        return { punches: [], hooks: [], dodge: null, guard: 'full' };
      case 'attack': {
        if (this.pattern.index < this.pattern.sides.length) {
          if (self.stamina >= BOXING_RULES.punch.staminaCost) {
            const hand = this.pattern.sides[this.pattern.index];
            this.pattern.index += 1;
            if (hand) {
              return { punches: [hand], hooks: [], dodge: null, guard: 'none' };
            }
          }
          this.finishPattern();
          return EMPTY_FRAME;
        }
        // 连击中的最后一拳已完成收招
        this.finishPattern();
        return EMPTY_FRAME;
      }
      case 'recover':
      case 'neutral':
      default:
        return EMPTY_FRAME;
    }
  }

  // ---------------------------------------------------------------- internal

  private observePlayer(snapshot: FightSnapshot): void {
    const thrown = snapshot.stats.punchesThrown;
    const now = snapshot.elapsedMs;
    while (this.lastSeenPunches < thrown) {
      this.lastSeenPunches += 1;
      this.playerPunchTimes.push(now);
    }
    this.playerPunchTimes = this.playerPunchTimes.filter((t) => now - t <= PREDICT_WINDOW_MS);
  }

  private recentPlayerPunches(): number {
    return this.playerPunchTimes.length;
  }

  private transitionIfNeeded(currentGuard: GuardLevel): void {
    if (this.mode === 'neutral' && this.modeTimerMs <= 0) {
      const pressure = this.recentPlayerPunches() >= 2 ? this.profile.predictiveGuardBonus : 0;
      const guardChance = Math.min(0.92, this.profile.neutralGuardChance + pressure);
      if (this.rng() < guardChance) {
        this.enterGuard();
      } else if (this.attackCooldownMs <= 0 && currentGuard === 'none') {
        this.startPattern();
      } else {
        this.modeTimerMs = this.rand(90, 180);
      }
      return;
    }

    if (this.mode === 'guard' && this.modeTimerMs <= 0) {
      if (this.attackCooldownMs <= 0 && this.rng() < this.profile.guardToAttackChance) {
        this.startPattern();
      } else {
        this.mode = 'neutral';
        this.modeTimerMs = this.rand(this.profile.neutralMinMs, this.profile.neutralMaxMs);
      }
      return;
    }

    if (this.mode === 'recover' && this.modeTimerMs <= 0) {
      this.mode = 'neutral';
      this.modeTimerMs = this.rand(this.profile.neutralMinMs, this.profile.neutralMaxMs);
    }
  }

  private enterGuard(holdMs: [number, number] = this.profile.guardHoldMs): void {
    this.mode = 'guard';
    this.modeTimerMs = this.rand(holdMs[0], holdMs[1]);
  }

  private startPattern(): void {
    const length = 1 + Math.floor(this.rng() * this.profile.maxCombo);
    const first: Side = this.rng() < 0.5 ? 'left' : 'right';
    const sides: Side[] = [];
    for (let i = 0; i < length; i += 1) {
      sides.push(i % 2 === 0 ? first : first === 'left' ? 'right' : 'left');
    }
    this.mode = 'attack';
    this.pattern = { sides, index: 0 };
    this.modeTimerMs = 0;
  }

  private finishPattern(): void {
    this.mode = 'recover';
    this.modeTimerMs = this.profile.recoverMs;
    this.pattern = { sides: [], index: 0 };
    this.attackCooldownMs = this.rand(this.profile.attackIntervalMs[0], this.profile.attackIntervalMs[1]);
  }

  private onStunned(): void {
    this.mode = 'neutral';
    this.modeTimerMs = 0;
    this.pattern = { sides: [], index: 0 };
    this.attackCooldownMs = Math.max(this.attackCooldownMs, 500);
    this.pendingWakeGuard = true;
  }

  private rand(min: number, max: number): number {
    return min + this.rng() * (max - min);
  }
}
