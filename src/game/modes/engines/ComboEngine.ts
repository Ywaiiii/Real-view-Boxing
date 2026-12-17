import { BOXING_RULES, PLAYER_NAME } from '../../core/rules';
import type {
  ComboModeData,
  ComboMove,
  FightOutcome,
  FightSnapshot,
  FightStats,
  FighterId,
  FinishReason,
  GameEvent,
  InputFrame,
  PunchKind,
  Side,
} from '../../core/types';
import { createRng, type Rng } from '../../../shared/rng';
import { BoxerActor } from '../boxer';
import {
  COMBO_CLEAN_BONUS,
  COMBO_DURATION_MS,
  COMBO_SHAKY_BONUS,
  COMBO_STEP_BASE_SCORE,
  COMBO_STREAK_MAX_BONUS,
  COMBO_STREAK_STEP_BONUS,
  COMBO_TOTAL_ROUNDS,
} from '../constants';
import type { ModeEngine, ModeEngineOptions, ModeStepResult } from '../types';
import { buildSnapshot, createEmptyStats } from './shared';

const COACH_NAME = 'COMBO COACH';
/** 陪练不扣血：命中事件只用于播放受击/得分反馈 */
const TARGET_DAMAGE = 0;

/** 每组组合的拳数：3 / 3 / 4 / 4 / 5 / 5 逐步递增 */
export function comboSequenceLength(round: number): number {
  return 3 + Math.min(2, Math.floor(round / 2));
}

/** 生成一组左右手交替、直拳/勾拳混合的随机组合 */
export function generateComboSequence(round: number, rng: Rng): ComboMove[] {
  const length = comboSequenceLength(round);
  const firstHand: Side = rng() < 0.5 ? 'left' : 'right';
  const moves: ComboMove[] = [];
  for (let i = 0; i < length; i += 1) {
    const hand: Side = i % 2 === 0 ? firstHand : firstHand === 'left' ? 'right' : 'left';
    const kind: PunchKind = rng() < 0.4 ? 'hook' : 'straight';
    moves.push({ hand, kind });
  }
  return moves;
}

/**
 * 连击挑战：60 秒内按提示顺序完成 6 组随机拳击组合。
 * - 每一拳开始即计入出拳次数，命中瞬间与当前步骤比对；
 * - 正确一步：基础 10 分 + 连击加成（每步 +2，上限 +10），连击按步累计；
 * - 打错：当前组合进度归零、连击清零并记一次失误；
 * - 整组最后一步正确：额外获得整组奖励（零失误 +30，有失误 +15），进入下一组；
 * - 完成第 6 组立即挑战成功；时间到仍未完成则挑战失败。
 */
export class ComboEngine implements ModeEngine {
  readonly mode = 'combo' as const;

  private readonly difficulty: ModeEngineOptions['difficulty'];
  private readonly rng: Rng;
  private readonly player = new BoxerActor({ id: 'player', name: PLAYER_NAME });
  private readonly coach = new BoxerActor({ id: 'opponent', name: COACH_NAME });

  private elapsedMs = 0;
  private phase: 'fighting' | 'finished' = 'fighting';
  private outcome: FightOutcome | null = null;
  private winner: FighterId | null = null;
  private finishReason: FinishReason | null = null;
  private readonly stats: FightStats = createEmptyStats();

  private round = 0;
  private sequence: ComboMove[] = [];
  private stepIndex = 0;
  private streak = 0;
  private maxStreak = 0;
  private mistakes = 0;
  private roundMistakes = 0;
  private combosDone = 0;
  private lastOutcome: ComboModeData['lastOutcome'] = null;
  private lastOutcomeAtMs = 0;
  private lastOutcomeSerial = 0;

  private snapshot: FightSnapshot;

  constructor(options: ModeEngineOptions) {
    this.difficulty = options.difficulty;
    this.rng = createRng(options.seed);
    this.sequence = generateComboSequence(0, this.rng);
    this.snapshot = this.buildCurrentSnapshot();
  }

  step(playerInput: InputFrame, dtMs: number): ModeStepResult {
    const events: GameEvent[] = [];
    if (this.phase === 'finished' || dtMs <= 0) {
      return { snapshot: this.snapshot, events };
    }

    const prevElapsed = this.elapsedMs;
    this.elapsedMs = Math.min(COMBO_DURATION_MS, prevElapsed + dtMs);
    const stepDt = this.elapsedMs - prevElapsed;
    const nowMs = this.elapsedMs;

    this.player.advance(stepDt, nowMs);
    this.coach.advance(stepDt, nowMs);

    if (nowMs < COMBO_DURATION_MS) {
      // 连击挑战不限体力：连续按提示出拳时不被体力耗尽打断组合节奏
      this.player.stamina = this.player.maxStamina;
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
    }

    const strike = this.player.takePendingHit();
    if (strike) {
      this.resolveStrike(strike.hand, strike.kind, nowMs, events);
    }

    this.player.cleanup();
    this.coach.cleanup();

    if (this.phase === 'fighting' && nowMs >= COMBO_DURATION_MS) {
      this.finishTimeout(nowMs, events);
    }

    this.snapshot = this.buildCurrentSnapshot();
    return { snapshot: this.snapshot, events };
  }

  getSnapshot(): FightSnapshot {
    return this.snapshot;
  }

  // ---------------------------------------------------------------- internal

  private resolveStrike(hand: Side, kind: PunchKind, nowMs: number, events: GameEvent[]): void {
    const expected = this.sequence[this.stepIndex];
    const matched = expected !== undefined && expected.hand === hand && expected.kind === kind;

    if (!matched) {
      this.mistakes += 1;
      this.roundMistakes += 1;
      this.streak = 0;
      this.player.resetCombo();
      this.stepIndex = 0;
      this.lastOutcome = 'wrong';
      this.lastOutcomeAtMs = nowMs;
      this.lastOutcomeSerial += 1;
      return;
    }

    this.stepIndex += 1;
    this.player.registerHit(hand, nowMs);
    this.streak += 1;
    this.maxStreak = Math.max(this.maxStreak, this.streak);
    this.stats.maxCombo = Math.max(this.stats.maxCombo, this.streak);
    this.stats.punchesLanded += 1;

    let scoreGain =
      COMBO_STEP_BASE_SCORE +
      Math.min(COMBO_STREAK_MAX_BONUS, (this.streak - 1) * COMBO_STREAK_STEP_BONUS);

    const cleared = this.stepIndex >= this.sequence.length;
    if (cleared) {
      scoreGain += this.roundMistakes === 0 ? COMBO_CLEAN_BONUS : COMBO_SHAKY_BONUS;
      this.combosDone += 1;
    }

    this.player.score += scoreGain;
    this.coach.reactHit(nowMs, 140);

    this.lastOutcome = cleared ? 'clear' : 'correct';
    this.lastOutcomeAtMs = nowMs;
    this.lastOutcomeSerial += 1;

    const comboMultiplier =
      1 +
      Math.min(
        BOXING_RULES.punch.comboMaxBonus,
        BOXING_RULES.punch.comboStepBonus * (this.streak - 1),
      );
    events.push({
      type: 'hit',
      by: 'player',
      target: 'opponent',
      hand,
      kind,
      rawDamage: TARGET_DAMAGE,
      damage: TARGET_DAMAGE,
      counter: false,
      comboHits: Math.max(1, this.streak),
      comboMultiplier,
      scoreGain,
      hpAfter: this.coach.hp,
      lethal: false,
      atMs: nowMs,
    });

    if (!cleared) return;

    if (this.combosDone >= COMBO_TOTAL_ROUNDS) {
      this.finishComplete(nowMs, events);
      return;
    }

    this.round += 1;
    this.roundMistakes = 0;
    this.stepIndex = 0;
    this.sequence = generateComboSequence(this.round, this.rng);
  }

  private finishComplete(nowMs: number, events: GameEvent[]): void {
    this.phase = 'finished';
    this.outcome = 'win';
    this.winner = 'player';
    this.finishReason = 'complete';
    events.push({
      type: 'fightEnd',
      outcome: 'win',
      winner: 'player',
      reason: 'complete',
      atMs: nowMs,
    });
  }

  private finishTimeout(nowMs: number, events: GameEvent[]): void {
    this.phase = 'finished';
    this.outcome = 'lose';
    this.winner = 'opponent';
    this.finishReason = 'timeUp';
    events.push({ type: 'timeUp', atMs: nowMs });
    events.push({
      type: 'fightEnd',
      outcome: 'lose',
      winner: 'opponent',
      reason: 'timeUp',
      atMs: nowMs,
    });
  }

  private buildCurrentSnapshot(): FightSnapshot {
    const nowMs = this.elapsedMs;
    const modeData: ComboModeData = {
      kind: 'combo',
      round: Math.min(this.round, COMBO_TOTAL_ROUNDS - 1),
      totalRounds: COMBO_TOTAL_ROUNDS,
      sequence: this.sequence,
      step: this.stepIndex,
      streak: this.streak,
      maxStreak: this.maxStreak,
      mistakes: this.mistakes,
      combosDone: this.combosDone,
      lastOutcome: this.lastOutcome,
      lastOutcomeAtMs: this.lastOutcomeAtMs,
      lastOutcomeSerial: this.lastOutcomeSerial,
    };
    return buildSnapshot({
      mode: 'combo',
      modeData,
      difficulty: this.difficulty,
      elapsedMs: nowMs,
      timeLeftMs: COMBO_DURATION_MS - nowMs,
      roundDurationMs: COMBO_DURATION_MS,
      player: this.player,
      opponent: this.coach,
      stats: this.stats,
      outcome: this.outcome,
      winner: this.winner,
      finishReason: this.finishReason,
      phase: this.phase,
    });
  }
}

export { COACH_NAME };
