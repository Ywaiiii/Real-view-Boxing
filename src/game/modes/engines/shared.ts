import type {
  Difficulty,
  FightOutcome,
  FightSnapshot,
  FightStats,
  FighterId,
  FinishReason,
  GameModeId,
  ModeSnapshotData,
} from '../../core/types';
import { BoxerActor } from '../boxer';
import { DEFAULT_PUNCH_SPEED, MAX_PUNCH_SPEED, MIN_PUNCH_SPEED } from '../constants';

export function createEmptyStats(): FightStats {
  return {
    punchesThrown: 0,
    punchesLanded: 0,
    blocks: 0,
    dodges: 0,
    maxCombo: 0,
    damageDealt: 0,
    damageTaken: 0,
  };
}

export function copyStats(stats: FightStats): FightStats {
  return { ...stats };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 拳速归一化：缺省或非法值回落到默认拳速，并夹在合理区间 */
export function normalizePunchSpeed(speed: number | null | undefined): number {
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed <= 0) {
    return DEFAULT_PUNCH_SPEED;
  }
  return clamp(speed, MIN_PUNCH_SPEED, MAX_PUNCH_SPEED);
}

export interface SnapshotInput {
  mode: GameModeId;
  modeData: ModeSnapshotData;
  difficulty: Difficulty;
  elapsedMs: number;
  timeLeftMs: number;
  roundDurationMs: number;
  player: BoxerActor;
  opponent: BoxerActor;
  stats: FightStats;
  outcome: FightOutcome | null;
  winner: FighterId | null;
  finishReason: FinishReason | null;
  phase: 'fighting' | 'finished';
}

/** 统一装配 FightSnapshot：两名拳手快照 + 模式专属数据 */
export function buildSnapshot(input: SnapshotInput): FightSnapshot {
  const nowMs = input.elapsedMs;
  return {
    phase: input.phase,
    elapsedMs: nowMs,
    timeLeftMs: Math.max(0, input.timeLeftMs),
    roundDurationMs: input.roundDurationMs,
    player: input.player.snapshot(nowMs),
    opponent: input.opponent.snapshot(nowMs),
    playerScore: input.player.score,
    opponentScore: input.opponent.score,
    stats: copyStats(input.stats),
    outcome: input.outcome,
    winner: input.winner,
    finishReason: input.finishReason,
    difficulty: input.difficulty,
    mode: input.mode,
    modeData: input.modeData,
  };
}
