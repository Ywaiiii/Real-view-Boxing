import type { Difficulty, FightOutcome, FinishReason, GameModeId, InputMode } from '../game/core/types';
import type { FightRecord, FightRecordStats } from '../game/core/stats';
import { DIFFICULTY_ORDER } from '../game/core/rules';
import { LEGACY_RECORD_MODE, isGameModeId } from '../game/modes/definitions';
import { RECOGNIZER_PRESETS, type RecognizerPresetId } from '../vision/config';

export interface Settings {
  mirrorCamera: boolean;
  showHints: boolean;
  reduceMotion: boolean;
  defaultDifficulty: Difficulty;
  /** 摄像头动作识别灵敏度档位（映射到识别器阈值预设） */
  recognitionSensitivity: RecognizerPresetId;
}

export interface RecordBuckets {
  camera: FightRecord[];
  keyboard: FightRecord[];
}

export interface PersistedState {
  version: number;
  settings: Settings;
  records: RecordBuckets;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const STORAGE_KEY = 'real-boxing:v1';
export const STORAGE_VERSION = 1;
export const MAX_RECORDS_PER_BUCKET = 50;

export const DEFAULT_SETTINGS: Settings = {
  mirrorCamera: true,
  showHints: true,
  reduceMotion: false,
  defaultDifficulty: 'contender',
  recognitionSensitivity: 'standard',
};

function isSensitivity(value: unknown): value is RecognizerPresetId {
  return (
    typeof value === 'string' && RECOGNIZER_PRESETS.some((preset) => preset.id === value)
  );
}

export function createDefaultState(): PersistedState {
  return {
    version: STORAGE_VERSION,
    settings: { ...DEFAULT_SETTINGS },
    records: { camera: [], keyboard: [] },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDifficulty(value: unknown): value is Difficulty {
  return typeof value === 'string' && (DIFFICULTY_ORDER as string[]).includes(value);
}

function isOutcome(value: unknown): value is FightOutcome {
  return value === 'win' || value === 'lose' || value === 'draw';
}

function isFinishReason(value: unknown): value is FinishReason {
  return value === 'ko' || value === 'timeUp' || value === 'complete';
}

/** 记录所属模式：旧版单模式的 'quickFight' 迁移为 'classic' */
function sanitizeRecordMode(value: unknown): GameModeId | null {
  if (value === LEGACY_RECORD_MODE) return 'classic';
  if (isGameModeId(value)) return value;
  return null;
}

const MAX_EXTRA_KEYS = 24;
const EXTRA_KEY_PATTERN = /^[a-zA-Z0-9_]{1,32}$/;

function sanitizeExtras(raw: unknown): Record<string, number> | undefined {
  if (!isRecord(raw)) return undefined;
  const cleaned: Record<string, number> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (count >= MAX_EXTRA_KEYS) break;
    if (!EXTRA_KEY_PATTERN.test(key)) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue;
    cleaned[key] = Math.round(value * 100) / 100;
    count += 1;
  }
  return count > 0 ? cleaned : undefined;
}

function isInputMode(value: unknown): value is InputMode {
  return value === 'camera' || value === 'keyboard';
}

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function sanitizeSettings(raw: unknown): Settings {
  if (!isRecord(raw)) return { ...DEFAULT_SETTINGS };
  return {
    mirrorCamera:
      typeof raw.mirrorCamera === 'boolean' ? raw.mirrorCamera : DEFAULT_SETTINGS.mirrorCamera,
    showHints: typeof raw.showHints === 'boolean' ? raw.showHints : DEFAULT_SETTINGS.showHints,
    reduceMotion:
      typeof raw.reduceMotion === 'boolean' ? raw.reduceMotion : DEFAULT_SETTINGS.reduceMotion,
    defaultDifficulty: isDifficulty(raw.defaultDifficulty)
      ? raw.defaultDifficulty
      : DEFAULT_SETTINGS.defaultDifficulty,
    recognitionSensitivity: isSensitivity(raw.recognitionSensitivity)
      ? raw.recognitionSensitivity
      : DEFAULT_SETTINGS.recognitionSensitivity,
  };
}

function sanitizeStats(raw: unknown): FightRecordStats {
  const source = isRecord(raw) ? raw : {};
  const punchesThrown = Math.max(0, Math.round(finiteNumber(source.punchesThrown)));
  const punchesLanded = Math.max(0, Math.round(finiteNumber(source.punchesLanded)));
  const fallbackAccuracy =
    punchesThrown > 0 ? Math.round((punchesLanded / punchesThrown) * 100) : 0;
  const accuracy = Math.min(
    100,
    Math.max(0, Math.round(finiteNumber(source.accuracy, fallbackAccuracy))),
  );
  const extras = sanitizeExtras(source.extras);
  const stats: FightRecordStats = {
    punchesThrown,
    punchesLanded,
    accuracy,
    blocks: Math.max(0, Math.round(finiteNumber(source.blocks))),
    dodges: Math.max(0, Math.round(finiteNumber(source.dodges))),
    maxCombo: Math.max(0, Math.round(finiteNumber(source.maxCombo))),
    damageDealt: Math.max(0, finiteNumber(source.damageDealt)),
    damageTaken: Math.max(0, finiteNumber(source.damageTaken)),
  };
  if (extras) stats.extras = extras;
  return stats;
}

/**
 * 清洗单条记录；bucket 参数决定记录归属，inputMode 与分榜不一致的记录直接丢弃，
 * 从数据层保证 CAMERA 与 KEYBOARD ASSIST 绝不混榜。
 */
export function sanitizeRecord(raw: unknown, bucket: InputMode): FightRecord | null {
  if (!isRecord(raw)) return null;
  if (!isInputMode(raw.inputMode) || raw.inputMode !== bucket) return null;
  const mode = sanitizeRecordMode(raw.mode);
  if (!mode) return null;
  if (!isDifficulty(raw.difficulty)) return null;
  if (!isOutcome(raw.outcome)) return null;
  if (!isFinishReason(raw.finishReason)) return null;

  const createdAt = Math.max(0, finiteNumber(raw.createdAt));
  const id =
    typeof raw.id === 'string' && raw.id.length > 0
      ? raw.id
      : `legacy-${Math.round(createdAt).toString(36)}-${Math.round(finiteNumber(raw.score)).toString(36)}`;

  return {
    id,
    mode,
    inputMode: bucket,
    assist: bucket === 'keyboard',
    difficulty: raw.difficulty,
    outcome: raw.outcome,
    score: Math.max(0, Math.round(finiteNumber(raw.score))),
    timerLeftMs: Math.max(0, Math.round(finiteNumber(raw.timerLeftMs))),
    finishReason: raw.finishReason,
    durationMs: Math.max(0, Math.round(finiteNumber(raw.durationMs))),
    stats: sanitizeStats(raw.stats),
    createdAt,
  };
}

/** 按分数降序、同分按时间降序（最新在前） */
export function sortRecords(records: FightRecord[]): FightRecord[] {
  return [...records].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.createdAt - a.createdAt;
  });
}

export function sanitizeBuckets(raw: unknown): RecordBuckets {
  const source = isRecord(raw) ? raw : {};
  const readBucket = (mode: InputMode): FightRecord[] => {
    const list = source[mode];
    if (!Array.isArray(list)) return [];
    const cleaned: FightRecord[] = [];
    for (const item of list) {
      const record = sanitizeRecord(item, mode);
      if (record) cleaned.push(record);
    }
    return sortRecords(cleaned).slice(0, MAX_RECORDS_PER_BUCKET);
  };
  return { camera: readBucket('camera'), keyboard: readBucket('keyboard') };
}

export function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // 隐私模式或沙箱环境访问 localStorage 可能抛错
  }
  return null;
}

export function loadPersistedState(storage?: StorageLike | null): PersistedState {
  const fallback = createDefaultState();
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return fallback;

  let text: string | null = null;
  try {
    text = target.getItem(STORAGE_KEY);
  } catch {
    return fallback;
  }
  if (!text) return fallback;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fallback;
  }
  if (!isRecord(parsed)) return fallback;
  // 版本不匹配：当前仅有 v1，直接丢弃旧版本数据（未来在此处接入迁移）
  if (parsed.version !== STORAGE_VERSION) return fallback;

  return {
    version: STORAGE_VERSION,
    settings: sanitizeSettings(parsed.settings),
    records: sanitizeBuckets(parsed.records),
  };
}

export function savePersistedState(
  state: { settings: Settings; records: RecordBuckets },
  storage?: StorageLike | null,
): boolean {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return false;
  try {
    const payload: PersistedState = {
      version: STORAGE_VERSION,
      settings: sanitizeSettings(state.settings),
      records: sanitizeBuckets(state.records),
    };
    target.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    // 配额不足或隐私模式：静默失败，不影响当前对局
    return false;
  }
}
