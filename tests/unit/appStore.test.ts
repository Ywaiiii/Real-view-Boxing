import { describe, expect, it } from 'vitest';
import type { FightRecord } from '../../src/game/core/stats';
import { createAppStore } from '../../src/store/appStore';
import { STORAGE_KEY, type StorageLike } from '../../src/store/persistence';

class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

function makeRecord(overrides: Partial<FightRecord> = {}): FightRecord {
  const inputMode = overrides.inputMode ?? 'keyboard';
  return {
    id: `id-${Math.random().toString(36).slice(2, 8)}`,
    mode: 'classic',
    inputMode,
    assist: inputMode === 'keyboard',
    difficulty: 'rookie',
    outcome: 'win',
    score: 30,
    timerLeftMs: 0,
    finishReason: 'ko',
    durationMs: 30_000,
    stats: {
      punchesThrown: 5,
      punchesLanded: 4,
      accuracy: 80,
      blocks: 1,
      dodges: 0,
      maxCombo: 2,
      damageDealt: 42,
      damageTaken: 10,
    },
    createdAt: 1000,
    ...overrides,
  };
}

describe('appStore —— 状态管理与分榜写入', () => {
  it('键盘与摄像头记录写入各自分榜，绝不混榜', () => {
    const storage = new MemoryStorage();
    const store = createAppStore({ storage });

    store.getState().addRecord(makeRecord({ id: 'k1', inputMode: 'keyboard', score: 50 }));
    store.getState().addRecord(makeRecord({ id: 'c1', inputMode: 'camera', score: 70, assist: false }));
    store.getState().addRecord(makeRecord({ id: 'k2', inputMode: 'keyboard', score: 80, assist: false }));
    // 故意伪造 assist 标记：写入时以分榜为准
    store.getState().addRecord(makeRecord({ id: 'c2', inputMode: 'camera', score: 10, assist: true }));

    const { records } = store.getState();
    expect(records.keyboard.map((r) => r.id)).toEqual(['k2', 'k1']);
    expect(records.keyboard.every((r) => r.assist)).toBe(true);
    expect(records.camera.map((r) => r.id)).toEqual(['c1', 'c2']);
    expect(records.camera.every((r) => r.assist === false)).toBe(true);
  });

  it('设置修改即时持久化，defaultDifficulty 同步当前难度', () => {
    const storage = new MemoryStorage();
    const store = createAppStore({ storage });
    expect(store.getState().difficulty).toBe('contender');
    expect(store.getState().screen).toBe('home');

    store.getState().updateSetting('mirrorCamera', false);
    store.getState().updateSetting('showHints', false);
    store.getState().updateSetting('reduceMotion', true);
    store.getState().updateSetting('defaultDifficulty', 'champion');
    store.getState().updateSetting('recognitionSensitivity', 'strict');
    expect(store.getState().difficulty).toBe('champion');

    const raw = storage.map.get(STORAGE_KEY);
    expect(raw).toBeTruthy();
    const reloaded = createAppStore({ storage });
    expect(reloaded.getState().settings).toEqual({
      mirrorCamera: false,
      showHints: false,
      reduceMotion: true,
      defaultDifficulty: 'champion',
      recognitionSensitivity: 'strict',
    });
    expect(reloaded.getState().difficulty).toBe('champion');
  });

  it('清空战绩会同时清空两个分榜并写入持久化', () => {
    const storage = new MemoryStorage();
    const store = createAppStore({ storage });
    store.getState().addRecord(makeRecord({ inputMode: 'keyboard' }));
    store.getState().addRecord(makeRecord({ inputMode: 'camera', assist: false }));
    store.getState().clearRecords();
    expect(store.getState().records).toEqual({ camera: [], keyboard: [] });

    const reloaded = createAppStore({ storage });
    expect(reloaded.getState().records).toEqual({ camera: [], keyboard: [] });
  });

  it('navigate / setDifficulty / setLastResult 只改内存状态', () => {
    const store = createAppStore({ storage: null });
    store.getState().navigate('modes');
    store.getState().setDifficulty('rookie');
    const record = makeRecord({ inputMode: 'camera', assist: false });
    store.getState().setLastResult(record);
    expect(store.getState().screen).toBe('modes');
    expect(store.getState().difficulty).toBe('rookie');
    expect(store.getState().lastResult?.id).toBe(record.id);
  });

  it('gameMode 默认 classic，可切换且只存在内存态', () => {
    const storage = new MemoryStorage();
    const store = createAppStore({ storage });
    expect(store.getState().gameMode).toBe('classic');
    store.getState().setGameMode('training');
    expect(store.getState().gameMode).toBe('training');
    // 未产生持久化写入，重载后仍为 classic
    expect(storage.map.size).toBe(0);
    expect(createAppStore({ storage }).getState().gameMode).toBe('classic');
  });

  it('不同模式的记录写入同一分榜时保留各自的 mode 与 extras', () => {
    const store = createAppStore({ storage: null });
    store.getState().addRecord(
      makeRecord({
        id: 't1',
        mode: 'training',
        score: 90,
        stats: {
          punchesThrown: 10,
          punchesLanded: 6,
          accuracy: 60,
          blocks: 0,
          dodges: 0,
          maxCombo: 3,
          damageDealt: 63,
          damageTaken: 0,
          extras: { bestSpeed: 2.4, avgSpeed: 1.7 },
        },
      }),
    );
    store.getState().addRecord(makeRecord({ id: 'c1', mode: 'classic', score: 40 }));
    const list = store.getState().records.keyboard;
    expect(list.map((r) => r.id)).toEqual(['t1', 'c1']);
    expect(list[0]?.mode).toBe('training');
    expect(list[0]?.stats.extras).toEqual({ bestSpeed: 2.4, avgSpeed: 1.7 });
    expect(list[1]?.mode).toBe('classic');
  });
});
