import { describe, expect, it } from 'vitest';
import type { FightRecord } from '../../src/game/core/stats';
import {
  DEFAULT_SETTINGS,
  MAX_RECORDS_PER_BUCKET,
  STORAGE_KEY,
  STORAGE_VERSION,
  loadPersistedState,
  savePersistedState,
  type RecordBuckets,
  type StorageLike,
} from '../../src/store/persistence';

class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();
  throwOnGet = false;
  throwOnSet = false;

  getItem(key: string): string | null {
    if (this.throwOnGet) throw new Error('get blocked');
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.throwOnSet) throw new Error('set blocked');
    this.map.set(key, value);
  }
}

function makeRecord(
  overrides: Partial<FightRecord> & { inputMode: FightRecord['inputMode'] },
): FightRecord {
  return {
    id: 'rec-1',
    mode: 'classic',
    assist: overrides.inputMode === 'keyboard',
    difficulty: 'contender',
    outcome: 'win',
    score: 40,
    timerLeftMs: 12000,
    finishReason: 'ko',
    durationMs: 48000,
    stats: {
      punchesThrown: 10,
      punchesLanded: 6,
      accuracy: 60,
      blocks: 2,
      dodges: 1,
      maxCombo: 3,
      damageDealt: 63,
      damageTaken: 20,
    },
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe('persistence —— 读写、容错与分榜隔离', () => {
  it('空存储 / 损坏 JSON / 版本不匹配时回退默认值', () => {
    const storage = new MemoryStorage();
    expect(loadPersistedState(storage)).toEqual({
      version: STORAGE_VERSION,
      settings: { ...DEFAULT_SETTINGS },
      records: { camera: [], keyboard: [] },
    });

    storage.map.set(STORAGE_KEY, '{not json');
    expect(loadPersistedState(storage).records).toEqual({ camera: [], keyboard: [] });

    storage.map.set(STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION + 1, settings: {}, records: {} }));
    expect(loadPersistedState(storage).settings).toEqual(DEFAULT_SETTINGS);

    storage.map.set(STORAGE_KEY, '[]');
    expect(loadPersistedState(storage).version).toBe(STORAGE_VERSION);

    expect(loadPersistedState(null).settings).toEqual(DEFAULT_SETTINGS);
  });

  it('设置与战绩可完整往返，且各分榜按分数、时间降序', () => {
    const storage = new MemoryStorage();
    const records: RecordBuckets = {
      camera: [
        makeRecord({ id: 'c-low', inputMode: 'camera', score: 20, assist: false, createdAt: 300 }),
        makeRecord({ id: 'c-high', inputMode: 'camera', score: 80, assist: false, createdAt: 100 }),
        makeRecord({ id: 'c-high-new', inputMode: 'camera', score: 80, assist: false, createdAt: 200 }),
      ],
      keyboard: [
        makeRecord({ id: 'k-old', inputMode: 'keyboard', score: 55, createdAt: 100 }),
        makeRecord({ id: 'k-top', inputMode: 'keyboard', score: 99, createdAt: 50 }),
      ],
    };
    const settings = { ...DEFAULT_SETTINGS, mirrorCamera: false, reduceMotion: true, defaultDifficulty: 'champion' as const };
    expect(savePersistedState({ settings, records }, storage)).toBe(true);

    const loaded = loadPersistedState(storage);
    expect(loaded.settings).toEqual(settings);
    expect(loaded.records.camera.map((r) => r.id)).toEqual(['c-high-new', 'c-high', 'c-low']);
    expect(loaded.records.keyboard.map((r) => r.id)).toEqual(['k-top', 'k-old']);
    expect(loaded.records.camera.every((r) => r.assist === false && r.inputMode === 'camera')).toBe(true);
    expect(loaded.records.keyboard.every((r) => r.assist === true && r.inputMode === 'keyboard')).toBe(true);
  });

  it('分榜隔离：放错分榜的记录被丢弃，缺失 assist 的键盘记录强制标记', () => {
    const storage = new MemoryStorage();
    storage.map.set(
      STORAGE_KEY,
      JSON.stringify({
        version: STORAGE_VERSION,
        settings: {},
        records: {
          camera: [
            makeRecord({ id: 'ok-cam', inputMode: 'camera', assist: false }),
            makeRecord({ id: 'intruder', inputMode: 'keyboard', assist: true }),
          ],
          keyboard: [
            makeRecord({ id: 'ok-key', inputMode: 'keyboard', assist: false }),
            makeRecord({ id: 'wrong-mode', inputMode: 'camera', assist: false }),
          ],
        },
      }),
    );
    const loaded = loadPersistedState(storage);
    expect(loaded.records.camera.map((r) => r.id)).toEqual(['ok-cam']);
    expect(loaded.records.keyboard.map((r) => r.id)).toEqual(['ok-key']);
    expect(loaded.records.keyboard[0]?.assist).toBe(true);
    expect(loaded.settings).toEqual(DEFAULT_SETTINGS);
  });

  it('非法记录被过滤、字段被清洗，每个分榜最多保留 50 条', () => {
    const storage = new MemoryStorage();
    const many = Array.from({ length: 60 }, (_, i) =>
      makeRecord({ id: `k-${i}`, inputMode: 'keyboard', score: i, createdAt: 1000 + i, assist: false }),
    );
    storage.map.set(
      STORAGE_KEY,
      JSON.stringify({
        version: STORAGE_VERSION,
        settings: {
          mirrorCamera: 'yes',
          showHints: false,
          reduceMotion: 1,
          defaultDifficulty: 'immortal',
          recognitionSensitivity: 'turbo',
        },
        records: {
          camera: [
            null,
            'oops',
            { ...makeRecord({ id: 'bad-difficulty', inputMode: 'camera', assist: false }), difficulty: 'god' },
            { ...makeRecord({ id: 'bad-score', inputMode: 'camera', assist: false }), score: Number.NaN },
            makeRecord({ id: 'fallback-assist', inputMode: 'camera', assist: true }),
          ],
          keyboard: many,
        },
      }),
    );

    const loaded = loadPersistedState(storage);
    expect(loaded.settings).toEqual({
      mirrorCamera: true,
      showHints: false,
      reduceMotion: false,
      defaultDifficulty: 'contender',
      recognitionSensitivity: 'standard',
    });
    expect(loaded.records.camera.map((r) => r.id)).toEqual(['fallback-assist', 'bad-score']);
    // fallback-assist 原本 assist=true，但属于 camera 分榜，强制归一为 false
    expect(loaded.records.camera[0]?.assist).toBe(false);
    expect(loaded.records.camera[1]?.score).toBe(0);

    expect(loaded.records.keyboard).toHaveLength(MAX_RECORDS_PER_BUCKET);
    expect(loaded.records.keyboard[0]?.score).toBe(59);
    expect(loaded.records.keyboard[49]?.score).toBe(10);
  });

  it('识别灵敏度设置随存档保存并原样读回', () => {
    const storage = new MemoryStorage();
    const settings = { ...DEFAULT_SETTINGS, recognitionSensitivity: 'sensitive' as const };
    expect(savePersistedState({ settings, records: { camera: [], keyboard: [] } }, storage)).toBe(true);
    const loaded = loadPersistedState(storage);
    expect(loaded.settings.recognitionSensitivity).toBe('sensitive');
  });

  it('存储抛出异常时不崩溃', () => {
    const storage = new MemoryStorage();
    storage.throwOnGet = true;
    storage.throwOnSet = true;
    expect(() => loadPersistedState(storage)).not.toThrow();
    expect(loadPersistedState(storage).settings).toEqual(DEFAULT_SETTINGS);
    expect(
      savePersistedState({ settings: DEFAULT_SETTINGS, records: { camera: [], keyboard: [] } }, storage),
    ).toBe(false);
  });

  it('旧版 quickFight 记录读取时迁移为 classic，未知模式被丢弃', () => {
    const storage = new MemoryStorage();
    const legacy = { ...makeRecord({ id: 'legacy-1', inputMode: 'keyboard' }), mode: 'quickFight' };
    const unknown = { ...makeRecord({ id: 'unknown', inputMode: 'keyboard' }), mode: 'battleRoyale' };
    storage.map.set(
      STORAGE_KEY,
      JSON.stringify({
        version: STORAGE_VERSION,
        settings: {},
        records: { camera: [], keyboard: [legacy, unknown] },
      }),
    );
    const loaded = loadPersistedState(storage);
    expect(loaded.records.keyboard).toHaveLength(1);
    expect(loaded.records.keyboard[0]?.mode).toBe('classic');
    expect(loaded.records.keyboard[0]?.id).toBe('legacy-1');
  });

  it('六种模式记录与 extras 可往返，extras 中非法键值被清洗', () => {
    const storage = new MemoryStorage();
    const modes = ['classic', 'training', 'defense', 'combo', 'survival', 'rhythm'] as const;
    const records: RecordBuckets = {
      camera: [],
      keyboard: modes.map((mode, index) =>
        makeRecord({
          id: `m-${mode}`,
          mode,
          inputMode: 'keyboard',
          score: 100 - index,
          finishReason: mode === 'combo' || mode === 'defense' ? 'complete' : 'ko',
          stats: {
            punchesThrown: 5,
            punchesLanded: 4,
            accuracy: 80,
            blocks: mode === 'defense' ? 3 : 0,
            dodges: 0,
            maxCombo: 2,
            damageDealt: mode === 'training' ? 40 : 0,
            damageTaken: mode === 'defense' ? 5 : 0,
            extras: { bestSpeed: 2.456, avgSpeed: 1.7, bad_key: -3, 'bad key!': 5 },
          },
        }),
      ),
    };
    expect(savePersistedState({ settings: DEFAULT_SETTINGS, records }, storage)).toBe(true);
    const loaded = loadPersistedState(storage);
    expect(loaded.records.keyboard.map((r) => r.mode).sort()).toEqual([...modes].sort());
    const training = loaded.records.keyboard.find((r) => r.mode === 'training');
    expect(training?.finishReason).toBe('ko');
    expect(training?.stats.extras).toEqual({ bestSpeed: 2.46, avgSpeed: 1.7 });
    const combo = loaded.records.keyboard.find((r) => r.mode === 'combo');
    expect(combo?.finishReason).toBe('complete');
  });
});
