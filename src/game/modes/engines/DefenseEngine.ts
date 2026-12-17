import { BOXING_RULES, DIFFICULTY_PROFILES, PLAYER_NAME } from '../../core/rules';
import type {
  DefenseModeData,
  DefenseResultKind,
  FightOutcome,
  FightSnapshot,
  FightStats,
  FighterId,
  FinishReason,
  GameEvent,
  GuardLevel,
  IncomingAttackInfo,
  InputFrame,
  PunchKind,
  Side,
  SurvivalModeData,
} from '../../core/types';
import { createRng, type Rng } from '../../../shared/rng';
import { BoxerActor } from '../boxer';
import {
  DEFENSE_DURATION_MS,
  DEFENSE_SCORE,
  SURVIVAL_MAX_MS,
  SURVIVAL_WAVE_MS,
  SURVIVAL_WAVE_SCORE_PER_SEC,
} from '../constants';
import type { ModeEngine, ModeEngineOptions, ModeStepResult } from '../types';
import { buildSnapshot, createEmptyStats } from './shared';

type DefenseFamilyMode = 'defense' | 'survival';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * 防守训练 / 生存挑战共用的引擎：
 * - DEFENSE：45 秒内 AI 连续出拳（前摇可读），玩家靠完整格挡、半格挡或闪避接住每一拳；
 *   按防守方式计分并叠加连防奖励，HP 归零挑战失败，撑满时长即成功。
 * - SURVIVAL：每 10 秒提升一波，出拳间隔更短、前摇更快；存活时间持续加分，HP 归零即结束（最长 5 分钟）。
 * 玩家可以出拳但不会对 AI 造成伤害（AI 不掉血、不被打断），只消耗自己的体力。
 */
export class DefenseEngine implements ModeEngine {
  readonly mode: DefenseFamilyMode;

  private readonly difficulty: ModeEngineOptions['difficulty'];
  private readonly profile: (typeof DIFFICULTY_PROFILES)[ModeEngineOptions['difficulty']];
  private readonly rng: Rng;
  private readonly durationMs: number;
  private readonly player = new BoxerActor({ id: 'player', name: PLAYER_NAME });
  private readonly opponent: BoxerActor;

  private elapsedMs = 0;
  private phase: 'fighting' | 'finished' = 'fighting';
  private outcome: FightOutcome | null = null;
  private winner: FighterId | null = null;
  private finishReason: FinishReason | null = null;
  private readonly stats: FightStats = createEmptyStats();

  private nextAttackAtMs: number;
  private lastHand: Side | null = null;

  private streak = 0;
  private maxStreak = 0;
  private successes = 0;
  private fails = 0;
  private totalAttacks = 0;
  private blocksFull = 0;
  private blocksHalf = 0;
  private dodges = 0;
  private lastResult: DefenseResultKind | null = null;
  private lastScoreGain = 0;
  private lastResultAtMs = 0;
  private lastResultSerial = 0;

  private timeScoreCredited = 0;

  private snapshot: FightSnapshot;

  constructor(options: ModeEngineOptions & { mode: DefenseFamilyMode }) {
    this.mode = options.mode;
    this.difficulty = options.difficulty;
    this.profile = DIFFICULTY_PROFILES[options.difficulty];
    this.rng = createRng(options.seed);
    this.durationMs = this.mode === 'defense' ? DEFENSE_DURATION_MS : SURVIVAL_MAX_MS;
    this.opponent = new BoxerActor({ id: 'opponent', name: this.profile.opponentName });
    const firstDelay =
      this.mode === 'defense'
        ? Math.max(650, this.profile.initialAttackDelayMs * 0.8)
        : Math.max(500, this.profile.initialAttackDelayMs * 0.7);
    this.nextAttackAtMs = firstDelay;
    this.snapshot = this.buildCurrentSnapshot();
  }

  step(playerInput: InputFrame, dtMs: number): ModeStepResult {
    const events: GameEvent[] = [];
    if (this.phase === 'finished' || dtMs <= 0) {
      return { snapshot: this.snapshot, events };
    }

    const prevElapsed = this.elapsedMs;
    this.elapsedMs = Math.min(this.durationMs, prevElapsed + dtMs);
    const stepDt = this.elapsedMs - prevElapsed;
    const nowMs = this.elapsedMs;

    this.player.advance(stepDt, nowMs);
    this.opponent.advance(stepDt, nowMs);

    // 生存挑战：存活时间持续加分（按整秒结算）
    if (this.mode === 'survival' && this.player.hp > 0) {
      const earned = Math.floor(nowMs / 1000) * SURVIVAL_WAVE_SCORE_PER_SEC;
      if (earned > this.timeScoreCredited) {
        this.player.score += earned - this.timeScoreCredited;
        this.timeScoreCredited = earned;
      }
    }

    if (nowMs < this.durationMs) {
      const started = this.player.applyInput(playerInput, nowMs);
      if (started) {
        this.stats.punchesThrown += 1;
        events.push({
          type: 'punchStart',
          by: 'player',
          hand: started.hand,
          kind: started.kind,
          windupMs: started.windupMs,
          totalMs: started.totalMs,
          atMs: nowMs,
          ...(started.actionId !== undefined ? { actionId: started.actionId } : {}),
        });
      }

      if (this.opponent.state === 'idle' && nowMs >= this.nextAttackAtMs) {
        this.spawnAttack(nowMs, events);
      }
    }

    const strike = this.opponent.takePendingHit();
    if (strike) {
      this.resolveIncoming(strike.hand, strike.kind, nowMs, events);
    }

    this.player.cleanup();
    this.opponent.cleanup();

    if (this.player.hp <= 0) {
      this.finishKnockout(nowMs, events);
    } else if (nowMs >= this.durationMs) {
      this.finishTimeUp(nowMs, events);
    }

    this.snapshot = this.buildCurrentSnapshot();
    return { snapshot: this.snapshot, events };
  }

  getSnapshot(): FightSnapshot {
    return this.snapshot;
  }

  // ---------------------------------------------------------------- internal

  private currentWave(nowMs: number): number {
    return 1 + Math.floor(nowMs / SURVIVAL_WAVE_MS);
  }

  private streakBonus(streak: number): number {
    return Math.min(DEFENSE_SCORE.streakMaxBonus, Math.max(0, streak - 1) * DEFENSE_SCORE.streakStep);
  }

  private spawnAttack(nowMs: number, events: GameEvent[]): void {
    const wave = this.currentWave(nowMs);
    const hand: Side =
      this.lastHand === null
        ? this.rng() < 0.5
          ? 'left'
          : 'right'
        : this.lastHand === 'left'
          ? 'right'
          : 'left';
    this.lastHand = hand;
    const kind: PunchKind = this.rng() < 0.35 ? 'hook' : 'straight';

    const windup =
      this.mode === 'defense'
        ? Math.max(300, this.profile.windupMs)
        : Math.max(260, this.profile.windupMs - (wave - 1) * 55);

    const started = this.opponent.startAttack(hand, kind, nowMs, windup);
    this.totalAttacks += 1;
    events.push({
      type: 'punchStart',
      by: 'opponent',
      hand,
      kind,
      windupMs: started.windupMs,
      totalMs: started.totalMs,
      atMs: nowMs,
    });

    const [minInterval, maxInterval] = this.profile.attackIntervalMs;
    const span = minInterval + this.rng() * (maxInterval - minInterval);
    const gap =
      this.mode === 'defense'
        ? Math.max(520, span * 0.72)
        : Math.max(360, span * 0.62 * Math.pow(0.86, wave - 1));
    this.nextAttackAtMs = nowMs + started.totalMs + gap;
  }

  private resolveIncoming(hand: Side, kind: PunchKind, nowMs: number, events: GameEvent[]): void {
    const rawDamage = kind === 'hook' ? BOXING_RULES.hook.damage : BOXING_RULES.punch.damage;

    // 1) 闪避无敌
    if (this.player.isInvulnerable()) {
      const direction = this.player.dodge?.direction ?? 'left';
      this.recordSuccess('dodge', nowMs);
      this.dodges += 1;
      this.stats.dodges += 1;
      const scoreGain = DEFENSE_SCORE.dodge + this.streakBonus(this.streak);
      this.player.score += scoreGain;
      this.lastScoreGain = scoreGain;
      events.push({
        type: 'dodge',
        by: 'player',
        direction,
        attacker: 'opponent',
        hand,
        scoreGain,
        atMs: nowMs,
      });
      return;
    }

    // 2) 格挡（仅待机状态且按住防守时生效）
    if (this.player.state === 'idle' && this.player.guardLevel !== 'none') {
      const guard: Exclude<GuardLevel, 'none'> = this.player.guardLevel;
      const rule = BOXING_RULES.guard[guard];
      const staminaCost = rule.staminaCost;

      if (this.player.stamina >= staminaCost) {
        this.player.stamina = Math.max(0, this.player.stamina - staminaCost);
        this.player.lastStaminaSpendAtMs = nowMs;
        const damage = round1(rawDamage * rule.damageMultiplier);
        const result = this.player.applyDamageOnly(damage, nowMs);
        this.stats.damageTaken = round1(this.stats.damageTaken + damage);

        if (result.lethal) {
          this.recordFail('hit', nowMs);
          events.push({
            type: 'block',
            by: 'opponent',
            target: 'player',
            hand,
            guard,
            rawDamage,
            damage,
            staminaCost,
            guardBroken: false,
            scoreGain: 0,
            atMs: nowMs,
          });
          return;
        }

        this.recordSuccess(guard, nowMs);
        if (guard === 'full') this.blocksFull += 1;
        else this.blocksHalf += 1;
        this.stats.blocks += 1;
        const base = guard === 'full' ? DEFENSE_SCORE.fullBlock : DEFENSE_SCORE.halfBlock;
        const scoreGain = base + this.streakBonus(this.streak);
        this.player.score += scoreGain;
        this.lastScoreGain = scoreGain;
        events.push({
          type: 'block',
          by: 'opponent',
          target: 'player',
          hand,
          guard,
          rawDamage,
          damage,
          staminaCost,
          guardBroken: false,
          scoreGain,
          atMs: nowMs,
        });
        return;
      }

      // 体力不足以支付格挡消耗 → 破防
      const damage = round1(rawDamage * BOXING_RULES.guard.guardBreakDamageMultiplier);
      this.player.stamina = 0;
      this.player.lastStaminaSpendAtMs = nowMs;
      this.player.applyHit(damage, nowMs, { guardBroken: true });
      this.stats.damageTaken = round1(this.stats.damageTaken + damage);
      this.recordFail('guardBreak', nowMs);
      events.push({
        type: 'block',
        by: 'opponent',
        target: 'player',
        hand,
        guard,
        rawDamage,
        damage,
        staminaCost,
        guardBroken: true,
        scoreGain: 0,
        atMs: nowMs,
      });
      events.push({
        type: 'guardBreak',
        target: 'player',
        by: 'opponent',
        atMs: nowMs,
      });
      return;
    }

    // 3) 干净命中
    const result = this.player.applyHit(rawDamage, nowMs, { stunMs: BOXING_RULES.hitstunMs });
    this.stats.damageTaken = round1(this.stats.damageTaken + rawDamage);
    this.recordFail('hit', nowMs);
    events.push({
      type: 'hit',
      by: 'opponent',
      target: 'player',
      hand,
      kind,
      rawDamage,
      damage: rawDamage,
      counter: false,
      comboHits: 1,
      comboMultiplier: 1,
      scoreGain: 0,
      hpAfter: result.hpAfter,
      lethal: result.lethal,
      atMs: nowMs,
    });
  }

  private recordSuccess(kind: 'full' | 'half' | 'dodge', nowMs: number): void {
    this.streak += 1;
    this.maxStreak = Math.max(this.maxStreak, this.streak);
    this.successes += 1;
    this.stats.maxCombo = Math.max(this.stats.maxCombo, this.streak);
    this.lastResult = kind;
    this.lastResultAtMs = nowMs;
    this.lastResultSerial += 1;
  }

  private recordFail(kind: 'hit' | 'guardBreak', nowMs: number): void {
    this.fails += 1;
    this.streak = 0;
    this.lastResult = kind;
    this.lastScoreGain = 0;
    this.lastResultAtMs = nowMs;
    this.lastResultSerial += 1;
  }

  private finishKnockout(nowMs: number, events: GameEvent[]): void {
    this.phase = 'finished';
    this.outcome = 'lose';
    this.winner = 'opponent';
    this.finishReason = 'ko';
    this.player.ko();
    events.push({ type: 'ko', winner: 'opponent', loser: 'player', atMs: nowMs });
    events.push({
      type: 'fightEnd',
      outcome: 'lose',
      winner: 'opponent',
      reason: 'ko',
      atMs: nowMs,
    });
  }

  private finishTimeUp(nowMs: number, events: GameEvent[]): void {
    this.phase = 'finished';
    this.outcome = 'win';
    this.winner = 'player';
    this.finishReason = this.mode === 'defense' ? 'complete' : 'timeUp';
    // 时间到瞬间尚在空中的来拳没有落地，不计入一次攻防、也不算失误
    if (this.currentIncoming() !== null) {
      this.opponent.attack = null;
      this.opponent.state = 'idle';
      this.opponent.stateElapsedMs = 0;
      this.opponent.stateDurationMs = 0;
      this.totalAttacks = Math.max(0, this.totalAttacks - 1);
    }
    events.push({ type: 'timeUp', atMs: nowMs });
    events.push({
      type: 'fightEnd',
      outcome: 'win',
      winner: 'player',
      reason: this.finishReason,
      atMs: nowMs,
    });
  }

  private currentIncoming(): IncomingAttackInfo | null {
    const attack = this.opponent.attack;
    if (!attack || attack.resolved || this.opponent.state !== 'attack') return null;
    return {
      hand: attack.hand,
      kind: attack.kind,
      progress: clamp(attack.elapsedMs / Math.max(1, attack.hitAtMs), 0, 1),
      windupMs: attack.hitAtMs,
      totalMs: attack.totalMs,
    };
  }

  private buildCurrentSnapshot(): FightSnapshot {
    const nowMs = this.elapsedMs;
    const incoming = this.currentIncoming();
    const shared = {
      incoming,
      streak: this.streak,
      maxStreak: this.maxStreak,
      successes: this.successes,
      fails: this.fails,
      totalAttacks: this.totalAttacks,
      blocksFull: this.blocksFull,
      blocksHalf: this.blocksHalf,
      dodges: this.dodges,
      lastResult: this.lastResult,
      lastScoreGain: this.lastScoreGain,
      lastResultAtMs: this.lastResultAtMs,
      lastResultSerial: this.lastResultSerial,
    };
    const modeData: DefenseModeData | SurvivalModeData =
      this.mode === 'defense'
        ? { kind: 'defense', durationMs: DEFENSE_DURATION_MS, ...shared }
        : {
            kind: 'survival',
            wave: this.currentWave(nowMs),
            survivedMs: Math.round(nowMs),
            ...shared,
          };
    return buildSnapshot({
      mode: this.mode,
      modeData,
      difficulty: this.difficulty,
      elapsedMs: nowMs,
      timeLeftMs: this.durationMs - nowMs,
      roundDurationMs: this.durationMs,
      player: this.player,
      opponent: this.opponent,
      stats: this.stats,
      outcome: this.outcome,
      winner: this.winner,
      finishReason: this.finishReason,
      phase: this.phase,
    });
  }
}
