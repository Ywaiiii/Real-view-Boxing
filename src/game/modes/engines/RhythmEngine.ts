import { PLAYER_NAME } from '../../core/rules';
import type {
  FightOutcome,
  FightSnapshot,
  FightStats,
  FighterId,
  FinishReason,
  GameEvent,
  InputFrame,
  PunchKind,
  RhythmCueSnapshot,
  RhythmLastResult,
  RhythmModeData,
  RhythmRating,
  Side,
} from '../../core/types';
import { createRng, type Rng } from '../../../shared/rng';
import { BoxerActor } from '../boxer';
import {
  RHYTHM_BEAT_MS,
  RHYTHM_BPM,
  RHYTHM_CUE_STRIDE,
  RHYTHM_DRAW_ACCURACY,
  RHYTHM_DURATION_MS,
  RHYTHM_FIRST_CUE_BEAT,
  RHYTHM_GOOD_MS,
  RHYTHM_GOOD_SCORE,
  RHYTHM_GRADE_THRESHOLDS,
  RHYTHM_PERFECT_MS,
  RHYTHM_PERFECT_SCORE,
  RHYTHM_TOTAL_BEATS,
  RHYTHM_WIN_ACCURACY,
} from '../constants';
import type { ModeEngine, ModeEngineOptions, ModeStepResult } from '../types';
import { buildSnapshot, createEmptyStats } from './shared';

const COACH_NAME = 'RHYTHM COACH';
/** 陪练不扣血：命中事件只用于播放受击/得分反馈 */
const TARGET_DAMAGE = 0;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function rhythmGrade(accuracy: number): RhythmModeData['grade'] {
  for (const threshold of RHYTHM_GRADE_THRESHOLDS) {
    if (accuracy >= threshold.min) return threshold.grade;
  }
  return 'D';
}

/** 按种子生成拍点提示：从第 4 拍开始每 2 拍一个，左右手交替，前两拍固定直拳 */
export function generateRhythmCues(rng: Rng): RhythmCueSnapshot[] {
  const firstHand: Side = rng() < 0.5 ? 'left' : 'right';
  const cues: RhythmCueSnapshot[] = [];
  let index = 0;
  for (
    let beat = RHYTHM_FIRST_CUE_BEAT;
    beat <= RHYTHM_TOTAL_BEATS - 2;
    beat += RHYTHM_CUE_STRIDE
  ) {
    const hand: Side = index % 2 === 0 ? firstHand : firstHand === 'left' ? 'right' : 'left';
    const kind: PunchKind = index < 2 ? 'straight' : rng() < 0.4 ? 'hook' : 'straight';
    cues.push({
      id: index,
      beat,
      timeMs: beat * RHYTHM_BEAT_MS,
      hand,
      kind,
      state: 'pending',
      rating: null,
      deltaMs: 0,
    });
    index += 1;
  }
  return cues;
}

/**
 * 节奏拳击：100 BPM、32 拍（19.2 秒）的程序化节拍。
 * - 拍点到达前后 ±100ms 内完成对应手与拳种 → PERFECT +30；±200ms 内 → GOOD +15；
 * - 出错拳或错过拍点 → MISS，连击清零；窗口外的乱出拳不扣分但计入出拳次数；
 * - 按准确度（得分 / 满分）评级 S/A/B/C/D 并决定胜负：≥60% 通过，≥35% 平局。
 */
export class RhythmEngine implements ModeEngine {
  readonly mode = 'rhythm' as const;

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

  private cues: RhythmCueSnapshot[] = [];
  private perfect = 0;
  private good = 0;
  private miss = 0;
  private streak = 0;
  private maxStreak = 0;
  private lastResult: RhythmLastResult | null = null;
  private lastResultSerial = 0;

  private snapshot: FightSnapshot;

  constructor(options: ModeEngineOptions) {
    this.difficulty = options.difficulty;
    this.rng = createRng(options.seed);
    this.cues = generateRhythmCues(this.rng);
    this.snapshot = this.buildCurrentSnapshot();
  }

  step(playerInput: InputFrame, dtMs: number): ModeStepResult {
    const events: GameEvent[] = [];
    if (this.phase === 'finished' || dtMs <= 0) {
      return { snapshot: this.snapshot, events };
    }

    const prevElapsed = this.elapsedMs;
    this.elapsedMs = Math.min(RHYTHM_DURATION_MS, prevElapsed + dtMs);
    const stepDt = this.elapsedMs - prevElapsed;
    const nowMs = this.elapsedMs;

    this.player.advance(stepDt, nowMs);
    this.coach.advance(stepDt, nowMs);

    if (nowMs < RHYTHM_DURATION_MS) {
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

    this.expireCues(nowMs);

    this.player.cleanup();
    this.coach.cleanup();

    if (nowMs >= RHYTHM_DURATION_MS) {
      this.finish(nowMs, events);
    }

    this.snapshot = this.buildCurrentSnapshot();
    return { snapshot: this.snapshot, events };
  }

  getSnapshot(): FightSnapshot {
    return this.snapshot;
  }

  // ---------------------------------------------------------------- internal

  private resolvedAccuracy(): number {
    const resolved = this.perfect + this.good + this.miss;
    if (resolved <= 0) return 100;
    const score = this.perfect * RHYTHM_PERFECT_SCORE + this.good * RHYTHM_GOOD_SCORE;
    return round1((score / (resolved * RHYTHM_PERFECT_SCORE)) * 100);
  }

  private recordMiss(cue: RhythmCueSnapshot, nowMs: number, deltaMs: number): void {
    cue.state = 'miss';
    cue.rating = 'miss';
    cue.deltaMs = deltaMs;
    this.miss += 1;
    this.streak = 0;
    this.player.resetCombo();
    this.lastResultSerial += 1;
    this.lastResult = {
      rating: 'miss',
      hand: cue.hand,
      kind: cue.kind,
      deltaMs,
      atMs: nowMs,
      serial: this.lastResultSerial,
    };
  }

  private resolveStrike(hand: Side, kind: PunchKind, nowMs: number, events: GameEvent[]): void {
    const cue = this.cues.find(
      (item) => item.state === 'pending' && Math.abs(nowMs - item.timeMs) <= RHYTHM_GOOD_MS,
    );
    if (!cue) return; // 窗口外出拳：不计分也不扣分

    if (cue.hand !== hand || cue.kind !== kind) {
      this.recordMiss(cue, nowMs, Math.round(nowMs - cue.timeMs));
      return;
    }

    const deltaMs = Math.round(nowMs - cue.timeMs);
    const rating: RhythmRating = Math.abs(deltaMs) <= RHYTHM_PERFECT_MS ? 'perfect' : 'good';
    const scoreGain = rating === 'perfect' ? RHYTHM_PERFECT_SCORE : RHYTHM_GOOD_SCORE;

    cue.state = 'hit';
    cue.rating = rating;
    cue.deltaMs = deltaMs;
    if (rating === 'perfect') this.perfect += 1;
    else this.good += 1;

    this.streak += 1;
    this.maxStreak = Math.max(this.maxStreak, this.streak);
    this.stats.maxCombo = Math.max(this.stats.maxCombo, this.streak);
    this.stats.punchesLanded += 1;

    const combo = this.player.registerHit(hand, nowMs);
    this.player.score += scoreGain;
    this.coach.reactHit(nowMs, 120);

    this.lastResultSerial += 1;
    this.lastResult = {
      rating,
      hand,
      kind,
      deltaMs,
      atMs: nowMs,
      serial: this.lastResultSerial,
    };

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
      comboMultiplier: combo.multiplier,
      scoreGain,
      hpAfter: this.coach.hp,
      lethal: false,
      atMs: nowMs,
    });
  }

  private expireCues(nowMs: number): void {
    for (const cue of this.cues) {
      if (cue.state === 'pending' && nowMs > cue.timeMs + RHYTHM_GOOD_MS) {
        this.recordMiss(cue, nowMs, RHYTHM_GOOD_MS);
      }
    }
  }

  private finish(nowMs: number, events: GameEvent[]): void {
    const accuracy = this.resolvedAccuracy();
    this.phase = 'finished';
    if (accuracy >= RHYTHM_WIN_ACCURACY) {
      this.outcome = 'win';
      this.winner = 'player';
    } else if (accuracy >= RHYTHM_DRAW_ACCURACY) {
      this.outcome = 'draw';
      this.winner = null;
    } else {
      this.outcome = 'lose';
      this.winner = 'opponent';
    }
    this.finishReason = 'timeUp';
    events.push({ type: 'timeUp', atMs: nowMs });
    events.push({
      type: 'fightEnd',
      outcome: this.outcome,
      winner: this.winner,
      reason: 'timeUp',
      atMs: nowMs,
    });
  }

  private buildCurrentSnapshot(): FightSnapshot {
    const nowMs = this.elapsedMs;
    const accuracy = this.resolvedAccuracy();
    const modeData: RhythmModeData = {
      kind: 'rhythm',
      bpm: RHYTHM_BPM,
      beatMs: RHYTHM_BEAT_MS,
      beatIndex: Math.min(RHYTHM_TOTAL_BEATS - 1, Math.floor(nowMs / RHYTHM_BEAT_MS)),
      beatPhase: (nowMs % RHYTHM_BEAT_MS) / RHYTHM_BEAT_MS,
      totalMs: RHYTHM_DURATION_MS,
      cues: this.cues.map((cue) => ({ ...cue })),
      perfect: this.perfect,
      good: this.good,
      miss: this.miss,
      streak: this.streak,
      maxStreak: this.maxStreak,
      accuracy,
      grade: rhythmGrade(accuracy),
      lastResult: this.lastResult,
    };
    return buildSnapshot({
      mode: 'rhythm',
      modeData,
      difficulty: this.difficulty,
      elapsedMs: nowMs,
      timeLeftMs: RHYTHM_DURATION_MS - nowMs,
      roundDurationMs: RHYTHM_DURATION_MS,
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

export { COACH_NAME as RHYTHM_COACH_NAME };
