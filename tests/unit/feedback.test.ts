import { describe, expect, it } from 'vitest';
import { triggerHaptics, vibrationForEvent } from '../../src/app/haptics';
import { FightAudio } from '../../src/audio/FightAudio';
import type { FighterId, GameEvent } from '../../src/game/core/types';

type HitEvent = Extract<GameEvent, { type: 'hit' }>;
type BlockEvent = Extract<GameEvent, { type: 'block' }>;

function punchStart(by: FighterId, kind: 'straight' | 'hook' = 'straight'): GameEvent {
  return { type: 'punchStart', by, hand: 'left', kind, windupMs: 80, totalMs: 280, atMs: 0 };
}

function hitEvent(overrides: Partial<HitEvent> = {}): HitEvent {
  return {
    type: 'hit',
    by: 'player',
    target: 'opponent',
    hand: 'left',
    kind: 'straight',
    rawDamage: 10,
    damage: 10,
    counter: false,
    comboHits: 1,
    comboMultiplier: 1,
    scoreGain: 10,
    hpAfter: 90,
    lethal: false,
    atMs: 0,
    ...overrides,
  };
}

function blockEvent(overrides: Partial<BlockEvent> = {}): BlockEvent {
  return {
    type: 'block',
    by: 'opponent',
    target: 'player',
    hand: 'left',
    guard: 'full',
    rawDamage: 10,
    damage: 1.5,
    staminaCost: 12,
    guardBroken: false,
    scoreGain: 3,
    atMs: 0,
    ...overrides,
  };
}

function guardBreakEvent(target: FighterId): GameEvent {
  return { type: 'guardBreak', target, by: target === 'player' ? 'opponent' : 'player', atMs: 0 };
}

function dodgeEvent(by: FighterId): GameEvent {
  return {
    type: 'dodge',
    by,
    direction: 'left',
    attacker: by === 'player' ? 'opponent' : 'player',
    hand: 'left',
    scoreGain: by === 'player' ? 8 : 0,
    atMs: 0,
  };
}

function koEvent(): GameEvent {
  return { type: 'ko', winner: 'player', loser: 'opponent', atMs: 0 };
}

function fightEndEvent(): GameEvent {
  return { type: 'fightEnd', outcome: 'win', winner: 'player', reason: 'ko', atMs: 0 };
}

function allEvents(): GameEvent[] {
  return [
    punchStart('player'),
    punchStart('opponent'),
    punchStart('player', 'hook'),
    hitEvent(),
    hitEvent({ by: 'opponent', target: 'player', hpAfter: 90 }),
    hitEvent({ counter: true, lethal: true, hpAfter: 0 }),
    hitEvent({ kind: 'hook', rawDamage: 13, damage: 13, hpAfter: 87 }),
    hitEvent({ by: 'opponent', target: 'player', kind: 'hook', hpAfter: 87 }),
    blockEvent(),
    blockEvent({ guard: 'half', guardBroken: true, scoreGain: 0 }),
    guardBreakEvent('player'),
    guardBreakEvent('opponent'),
    dodgeEvent('player'),
    dodgeEvent('opponent'),
    koEvent(),
    { type: 'timeUp', atMs: 0 },
    fightEndEvent(),
  ];
}

describe('vibrationForEvent', () => {
  it('玩家命中对手：普通轻震，COUNTER 与 KO 加重', () => {
    expect(vibrationForEvent(hitEvent())).toBe(24);
    expect(vibrationForEvent(hitEvent({ counter: true }))).toEqual([30, 18, 30]);
    expect(vibrationForEvent(hitEvent({ lethal: true }))).toEqual([24, 20, 48]);
  });

  it('玩家受击、格挡、破防、闪避、KO 与时间到都有明确的震动模式', () => {
    expect(vibrationForEvent(hitEvent({ by: 'opponent', target: 'player' }))).toEqual([55]);
    expect(vibrationForEvent(hitEvent({ by: 'opponent', target: 'player', lethal: true }))).toEqual([
      90, 40, 90,
    ]);
    expect(vibrationForEvent(blockEvent({ guard: 'full' }))).toBe(14);
    expect(vibrationForEvent(blockEvent({ guard: 'half' }))).toBe(10);
    expect(vibrationForEvent(blockEvent({ guardBroken: true, scoreGain: 0 }))).toBeNull();
    expect(vibrationForEvent(guardBreakEvent('player'))).toEqual([40, 30, 70]);
    expect(vibrationForEvent(guardBreakEvent('opponent'))).toEqual([30, 24, 46]);
    expect(vibrationForEvent(dodgeEvent('player'))).toBe(16);
    expect(vibrationForEvent(dodgeEvent('opponent'))).toBeNull();
    expect(vibrationForEvent(koEvent())).toEqual([80, 50, 130]);
    expect(vibrationForEvent({ type: 'timeUp', atMs: 0 })).toEqual([30, 40, 30]);
    expect(vibrationForEvent(punchStart('player'))).toBeNull();
    expect(vibrationForEvent(fightEndEvent())).toBeNull();
  });
});

describe('triggerHaptics', () => {
  it('设备支持时按事件模式调用 vibrate；无需震动、不支持或调用抛错时静默返回 false', () => {
    const calls: unknown[] = [];
    const target = {
      vibrate: (pattern: number | number[]) => {
        calls.push(pattern);
        return true;
      },
    };
    expect(triggerHaptics(hitEvent(), target)).toBe(true);
    expect(calls).toEqual([24]);

    expect(triggerHaptics(punchStart('player'), target)).toBe(false);
    expect(calls).toHaveLength(1);

    expect(triggerHaptics(hitEvent(), {})).toBe(false);
    expect(
      triggerHaptics(hitEvent(), {
        vibrate: () => {
          throw new Error('blocked');
        },
      }),
    ).toBe(false);
    expect(triggerHaptics(punchStart('player'), undefined)).toBe(false);
  });
});

// ---------------------------------------------------------------- Fake Web Audio

class FakeParam {
  value = 0;
  setValueAtTime(_value: number, _time: number): void {}
  linearRampToValueAtTime(_value: number, _time: number): void {}
  exponentialRampToValueAtTime(_value: number, _time: number): void {}
}

class FakeNode {
  connect(_target: unknown): void {}
}

class FakeGainNode extends FakeNode {
  gain = new FakeParam();
}

class FakeOscillatorNode extends FakeNode {
  type = 'sine';
  frequency = new FakeParam();
  started = false;
  stopped = false;
  start(_when?: number): void {
    this.started = true;
  }
  stop(_when?: number): void {
    this.stopped = true;
  }
}

class FakeFilterNode extends FakeNode {
  type = 'lowpass';
  frequency = new FakeParam();
  Q = new FakeParam();
}

class FakeBufferSourceNode extends FakeNode {
  buffer: unknown = null;
  started = false;
  start(_when?: number): void {
    this.started = true;
  }
  stop(_when?: number): void {}
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  currentTime = 0;
  sampleRate = 48000;
  destination = new FakeNode();
  oscillators: FakeOscillatorNode[] = [];
  bufferSources: FakeBufferSourceNode[] = [];
  resumeCalls = 0;

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  createGain(): FakeGainNode {
    return new FakeGainNode();
  }

  createOscillator(): FakeOscillatorNode {
    const node = new FakeOscillatorNode();
    this.oscillators.push(node);
    return node;
  }

  createBuffer(_channels: number, length: number): { getChannelData: () => Float32Array } {
    return { getChannelData: () => new Float32Array(length) };
  }

  createBufferSource(): FakeBufferSourceNode {
    const node = new FakeBufferSourceNode();
    this.bufferSources.push(node);
    return node;
  }

  createBiquadFilter(): FakeFilterNode {
    return new FakeFilterNode();
  }

  resume(): Promise<void> {
    this.resumeCalls += 1;
    this.state = 'running';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
}

describe('FightAudio', () => {
  it('没有 AudioContext 的环境下静默降级，解锁 / 播放 / 释放都不抛错', () => {
    const audio = new FightAudio();
    expect(audio.state).toBe('unsupported');
    expect(() => audio.unlock()).not.toThrow();
    expect(() => audio.play(hitEvent())).not.toThrow();
    expect(() => audio.dispose()).not.toThrow();
    expect(audio.state).toBe('closed');
    expect(() => audio.dispose()).not.toThrow();
  });

  it('用户手势解锁后按事件合成音效，未解锁与已释放时不创建音频节点', () => {
    const scope = globalThis as unknown as { window?: unknown };
    const previous = scope.window;
    FakeAudioContext.instances = [];
    scope.window = { AudioContext: FakeAudioContext };
    try {
      const audio = new FightAudio();
      expect(audio.state).toBe('uninitialized');

      // 解锁前不创建 AudioContext，也不会播放
      audio.play(hitEvent());
      expect(FakeAudioContext.instances).toHaveLength(0);

      audio.unlock();
      expect(FakeAudioContext.instances).toHaveLength(1);
      const ctx = FakeAudioContext.instances[0];
      expect(ctx).toBeTruthy();
      if (!ctx) return;
      expect(audio.state).toBe('running');
      expect(ctx.resumeCalls).toBe(1);

      // 解锁后重复调用 unlock 不再新建上下文
      audio.unlock();
      expect(FakeAudioContext.instances).toHaveLength(1);

      const before = ctx.oscillators.length;
      audio.play(hitEvent());
      expect(ctx.oscillators.length).toBeGreaterThan(before);
      expect(ctx.oscillators[before]?.started).toBe(true);
      expect(ctx.oscillators[before]?.stopped).toBe(true);
      expect(ctx.bufferSources.length).toBeGreaterThan(0);

      // 所有事件类型都能安全调度（含只在对手 / 玩家一侧发声的分支）
      for (const event of allEvents()) {
        expect(() => audio.play(event)).not.toThrow();
      }
      expect(ctx.oscillators.length).toBeGreaterThan(before + 5);

      const oscCount = ctx.oscillators.length;
      const srcCount = ctx.bufferSources.length;
      audio.dispose();
      expect(audio.state).toBe('closed');
      expect(ctx.state).toBe('closed');
      audio.play(hitEvent());
      expect(ctx.oscillators.length).toBe(oscCount);
      expect(ctx.bufferSources.length).toBe(srcCount);
    } finally {
      scope.window = previous;
    }
  });
});
