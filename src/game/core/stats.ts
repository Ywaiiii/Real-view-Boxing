import type {
  Difficulty,
  FightOutcome,
  FightSnapshot,
  FinishReason,
  GameModeId,
  InputMode,
} from './types';

export interface FightRecordStats {
  punchesThrown: number;
  punchesLanded: number;
  accuracy: number;
  blocks: number;
  dodges: number;
  maxCombo: number;
  damageDealt: number;
  damageTaken: number;
  /** 各模式专属的汇总指标（拳速、连防、节奏准确度等），仅保留有限数值 */
  extras?: Record<string, number>;
}

export interface FightRecord {
  id: string;
  mode: GameModeId;
  inputMode: InputMode;
  assist: boolean;
  difficulty: Difficulty;
  outcome: FightOutcome;
  score: number;
  timerLeftMs: number;
  finishReason: FinishReason;
  durationMs: number;
  stats: FightRecordStats;
  createdAt: number;
}

export function accuracyPercent(landed: number, thrown: number): number {
  if (thrown <= 0) return 0;
  return Math.round((landed / thrown) * 100);
}

/** 构建基础记录字段（各模式通用部分） */
export function buildRecordBase(
  snapshot: FightSnapshot,
  inputMode: InputMode,
  now: number = Date.now(),
): Omit<FightRecord, 'mode' | 'stats'> | null {
  if (snapshot.phase !== 'finished' || snapshot.outcome === null || snapshot.finishReason === null) {
    return null;
  }
  return {
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    inputMode,
    assist: inputMode === 'keyboard',
    difficulty: snapshot.difficulty,
    outcome: snapshot.outcome,
    score: snapshot.playerScore,
    timerLeftMs: Math.max(0, Math.round(snapshot.timeLeftMs)),
    finishReason: snapshot.finishReason,
    durationMs: Math.round(snapshot.elapsedMs),
    createdAt: now,
  };
}

/** 基础八项战斗统计（经典对战完整使用，其它模式按需复用其中几项） */
export function baseStats(snapshot: FightSnapshot): FightRecordStats {
  return {
    punchesThrown: snapshot.stats.punchesThrown,
    punchesLanded: snapshot.stats.punchesLanded,
    accuracy: accuracyPercent(snapshot.stats.punchesLanded, snapshot.stats.punchesThrown),
    blocks: snapshot.stats.blocks,
    dodges: snapshot.stats.dodges,
    maxCombo: snapshot.stats.maxCombo,
    damageDealt: snapshot.stats.damageDealt,
    damageTaken: snapshot.stats.damageTaken,
  };
}

/** 由终局快照构建经典对战的持久化记录；仅已结束的对局可生成记录 */
export function buildFightRecord(
  snapshot: FightSnapshot,
  inputMode: InputMode,
  now: number = Date.now(),
): FightRecord | null {
  const base = buildRecordBase(snapshot, inputMode, now);
  if (!base) return null;
  return {
    ...base,
    mode: 'classic',
    stats: baseStats(snapshot),
  };
}
