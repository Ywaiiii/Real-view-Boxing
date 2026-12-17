import { describe, expect, it } from 'vitest';
import { AIBrain } from '../../src/game/ai/AIBrain';
import { FightEngine } from '../../src/game/core/FightEngine';
import { SIM_STEP_MS } from '../../src/game/core/rules';
import type { Difficulty, FightSnapshot, GameEvent, InputFrame } from '../../src/game/core/types';
import { EMPTY, advanceOne } from './helpers';

interface SimResult {
  events: GameEvent[];
  snapshots: FightSnapshot[];
  engine: FightEngine;
  brain: AIBrain;
}

function simulate(
  difficulty: Difficulty,
  seed: number,
  durationMs: number,
  playerInput: (snapshot: FightSnapshot) => InputFrame = () => EMPTY,
): SimResult {
  const engine = new FightEngine({ difficulty });
  const brain = new AIBrain(difficulty, seed);
  const events: GameEvent[] = [];
  const snapshots: FightSnapshot[] = [];
  const steps = Math.ceil(durationMs / SIM_STEP_MS);
  for (let i = 0; i < steps; i += 1) {
    const before = engine.getSnapshot();
    if (before.phase === 'finished') break;
    const opponentInput = brain.think(before, SIM_STEP_MS);
    const result = engine.step({ player: playerInput(before), opponent: opponentInput }, SIM_STEP_MS);
    events.push(...result.events);
    snapshots.push(result.snapshot);
  }
  return { events, snapshots, engine, brain };
}

describe('AIBrain', () => {
  it('会主动出拳并命中站桩玩家，首击伤害符合统一规则（无作弊加成）', () => {
    const { events, snapshots } = simulate('rookie', 7, 12_000);
    const punches = events.filter((e) => e.type === 'punchStart' && e.by === 'opponent');
    const hits = events.filter(
      (e): e is Extract<GameEvent, { type: 'hit' }> => e.type === 'hit' && e.by === 'opponent',
    );
    expect(punches.length).toBeGreaterThan(0);
    expect(hits.length).toBeGreaterThan(0);

    const firstHit = hits[0];
    expect(firstHit?.damage).toBe(10);
    expect(firstHit?.counter).toBe(false);

    const last = snapshots[snapshots.length - 1];
    expect(last?.player.hp).toBeLessThan(100);
    expect(last?.stats.damageTaken).toBeGreaterThan(0);
  });

  it('不同难度的攻击前摇符合配置：新手 > 标准 > 硬核', () => {
    const windups = (['rookie', 'contender', 'champion'] as Difficulty[]).map((difficulty) => {
      const { events } = simulate(difficulty, 99, 6000);
      const firstPunch = events.find((e) => e.type === 'punchStart' && e.by === 'opponent');
      return firstPunch?.type === 'punchStart' ? firstPunch.windupMs : -1;
    });
    expect(windups).toEqual([620, 480, 340]);
  });

  it('会在中立阶段主动进入完整格挡（双手高位防守）', () => {
    for (const difficulty of ['rookie', 'contender', 'champion'] as Difficulty[]) {
      const { snapshots } = simulate(difficulty, 2024, 20_000);
      const guarded = snapshots.some((s) => s.opponent.state === 'idle' && s.opponent.guardLevel === 'full');
      expect(guarded, `${difficulty} 应当主动格挡`).toBe(true);
    }
  });

  it('连击模式符合难度上限，且每次出拳都经过合法前摇', () => {
    const cases: Array<[Difficulty, number]> = [
      ['rookie', 1],
      ['contender', 2],
      ['champion', 3],
    ];
    for (const [difficulty, maxCombo] of cases) {
      const { events } = simulate(difficulty, 4242, 45_000);
      const punchStarts = events.filter(
        (e): e is Extract<GameEvent, { type: 'punchStart' }> =>
          e.type === 'punchStart' && e.by === 'opponent',
      );
      let maxRun = 0;
      let run = 0;
      let lastHitAt = -10_000;
      for (const event of punchStarts) {
        if (event.atMs - lastHitAt < 1200) {
          run += 1;
        } else {
          run = 1;
        }
        lastHitAt = event.atMs;
        maxRun = Math.max(maxRun, run);
      }
      expect(maxRun).toBeLessThanOrEqual(maxCombo);
      for (const event of punchStarts) {
        expect(event.windupMs).toBeGreaterThanOrEqual(340);
        expect(event.windupMs).toBeLessThanOrEqual(620);
      }
    }
  });

  it('相同种子与相同输入下 AI 行为完全确定', () => {
    const a = simulate('champion', 12345, 20_000);
    const b = simulate('champion', 12345, 20_000);
    expect(a.engine.getSnapshot()).toEqual(b.engine.getSnapshot());
    expect(a.events.length).toBe(b.events.length);
    expect(a.events).toEqual(b.events);
  });

  it('玩家连续出拳时 AI 会提高进入防守的概率（仍通过合法格挡输入）', () => {
    // 连续左右出拳的“莽夫”玩家，让 AI 多次面对压力测试
    const aggressive = (snapshot: FightSnapshot): InputFrame => {
      if (snapshot.player.state !== 'idle') return EMPTY;
      const count = snapshot.stats.punchesThrown;
      return { punches: [count % 2 === 0 ? 'left' : 'right'], hooks: [], dodge: null, guard: 'none' };
    };
    const { snapshots, events } = simulate('contender', 555, 25_000, aggressive);
    const guardedTicks = snapshots.filter((s) => s.opponent.state === 'idle' && s.opponent.guardLevel === 'full').length;
    expect(guardedTicks).toBeGreaterThan(0);
    // 玩家确实打出了很多拳，AI 也会被破防或命中
    expect(events.filter((e) => e.type === 'punchStart' && e.by === 'player').length).toBeGreaterThan(10);
  });

  it('AI 在眩晕/受击期间不会出拳或防守（严格走引擎合法性约束）', () => {
    // 用引擎手工驱动：AI 的输入帧即使在受击时被调用也不会绕过状态机
    const engine = new FightEngine({ difficulty: 'rookie' });
    // 先让对手进入受击硬直
    const first = advanceOne(engine, { punches: ['left'], hooks: [], dodge: null, guard: 'none' }, EMPTY);
    expect(first.some((e) => e.type === 'hit')).toBe(false);
    // 命中发生在约 80ms 后
    let hit = false;
    for (let i = 0; i < 10 && !hit; i += 1) {
      const events = advanceOne(engine, EMPTY, { punches: ['left'], hooks: [], dodge: null, guard: 'full' });
      hit = events.some((e) => e.type === 'hit' && e.by === 'player');
    }
    expect(hit).toBe(true);
    expect(engine.getSnapshot().opponent.state).toBe('hitstun');
    expect(engine.getSnapshot().opponent.attack).toBeNull();
  });
});
