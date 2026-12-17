import { describe, expect, it } from 'vitest';
import {
  BAG_NAME,
  BoxerActor,
  COACH_NAME,
  COMBO_CLEAN_BONUS,
  COMBO_DURATION_MS,
  COMBO_SHAKY_BONUS,
  COMBO_STEP_BASE_SCORE,
  COMBO_STREAK_MAX_BONUS,
  COMBO_STREAK_STEP_BONUS,
  COMBO_TOTAL_ROUNDS,
  ClassicEngine,
  ComboEngine,
  DefenseEngine,
  DEFENSE_DURATION_MS,
  RHYTHM_BEAT_MS,
  RHYTHM_BPM,
  RHYTHM_COACH_NAME,
  RHYTHM_DURATION_MS,
  RHYTHM_GOOD_MS,
  RHYTHM_GOOD_SCORE,
  RHYTHM_PERFECT_MS,
  RHYTHM_PERFECT_SCORE,
  RhythmEngine,
  SURVIVAL_WAVE_MS,
  SURVIVAL_WAVE_SCORE_PER_SEC,
  TRAINING_BAG_REBOUND_MS,
  TRAINING_DURATION_MS,
  TrainingEngine,
  buildModeRecord,
  buildModeResultView,
  comboSequenceLength,
  createModeEngine,
  generateComboSequence,
  generateRhythmCues,
  modeOpponentName,
  rhythmGrade,
  type ModeEngine,
} from '../../src/game/modes';
import { BOXING_RULES, DIFFICULTY_PROFILES, SIM_STEP_MS } from '../../src/game/core/rules';
import type {
  ComboMove,
  FightSnapshot,
  GameEvent,
  GameModeId,
  GuardLevel,
  InputFrame,
  ModeSnapshotData,
  PunchKind,
  Side,
} from '../../src/game/core/types';
import { createRng } from '../../src/shared/rng';
import { EMPTY, expectEvent } from './helpers';

// ---------------------------------------------------------------- 单帧 ModeEngine 辅助

function straight(hand: Side, opts: { speed?: number; guard?: GuardLevel } = {}): InputFrame {
  return {
    punches: [hand],
    hooks: [],
    dodge: null,
    guard: opts.guard ?? 'none',
    ...(opts.speed !== undefined ? { punchSpeed: opts.speed } : {}),
  };
}

function hookFrame(hand: Side, opts: { speed?: number; guard?: GuardLevel } = {}): InputFrame {
  return {
    punches: [],
    hooks: [hand],
    dodge: null,
    guard: opts.guard ?? 'none',
    ...(opts.speed !== undefined ? { punchSpeed: opts.speed } : {}),
  };
}

function guardFrame(guard: GuardLevel): InputFrame {
  return { punches: [], hooks: [], dodge: null, guard };
}

function dodgeFrame(direction: 'left' | 'right' | 'duck'): InputFrame {
  return { punches: [], hooks: [], dodge: direction, guard: 'none' };
}

function stepOnce(engine: ModeEngine, frame: InputFrame = EMPTY): GameEvent[] {
  return engine.step(frame, SIM_STEP_MS).events;
}

function advance(
  engine: ModeEngine,
  ms: number,
  inputFor?: (snapshot: FightSnapshot, elapsedMs: number) => InputFrame,
): GameEvent[] {
  const all: GameEvent[] = [];
  const steps = Math.ceil(ms / SIM_STEP_MS - 1e-9);
  for (let i = 0; i < steps; i += 1) {
    const before = engine.getSnapshot();
    const result = engine.step(inputFor ? inputFor(before, before.elapsedMs) : EMPTY, SIM_STEP_MS);
    all.push(...result.events);
  }
  return all;
}

function advanceUntil(
  engine: ModeEngine,
  stop: (events: GameEvent[], snapshot: FightSnapshot) => boolean,
  maxMs: number,
  inputFor?: (snapshot: FightSnapshot, elapsedMs: number) => InputFrame,
): GameEvent[] {
  const all: GameEvent[] = [];
  const steps = Math.ceil(maxMs / SIM_STEP_MS - 1e-9);
  for (let i = 0; i < steps; i += 1) {
    const before = engine.getSnapshot();
    const result = engine.step(inputFor ? inputFor(before, before.elapsedMs) : EMPTY, SIM_STEP_MS);
    all.push(...result.events);
    if (stop(result.events, result.snapshot)) break;
  }
  return all;
}

function advanceToElapsed(engine: ModeEngine, targetMs: number): GameEvent[] {
  const all: GameEvent[] = [];
  let guard = 0;
  while (
    engine.getSnapshot().elapsedMs < targetMs &&
    engine.getSnapshot().phase === 'fighting' &&
    guard < 4000
  ) {
    all.push(...stepOnce(engine));
    guard += 1;
  }
  return all;
}

function modeDataOf<K extends ModeSnapshotData['kind']>(
  engine: ModeEngine,
  kind: K,
): Extract<ModeSnapshotData, { kind: K }> {
  const data = engine.getSnapshot().modeData;
  expect(data?.kind).toBe(kind);
  if (!data || data.kind !== kind) {
    throw new Error(`expected modeData ${kind}, got ${data?.kind ?? 'none'}`);
  }
  return data as Extract<ModeSnapshotData, { kind: K }>;
}

type HitEvent = Extract<GameEvent, { type: 'hit' }>;
type BlockEvent = Extract<GameEvent, { type: 'block' }>;

// ---------------------------------------------------------------- 工厂与确定性

describe('createModeEngine 工厂', () => {
  const base = { difficulty: 'contender' as const, seed: 42 };

  it('按模式 id 装配对应引擎并在快照中标记 mode', () => {
    const classic = createModeEngine({ ...base, mode: 'classic' });
    expect(classic).toBeInstanceOf(ClassicEngine);
    expect(classic.mode).toBe('classic');
    expect(classic.getSnapshot().mode).toBe('classic');
    expect(classic.getSnapshot().modeData).toEqual({ kind: 'classic' });

    const training = createModeEngine({ ...base, mode: 'training' });
    expect(training).toBeInstanceOf(TrainingEngine);
    expect(training.getSnapshot().mode).toBe('training');
    expect(modeDataOf(training, 'training').durationMs).toBe(TRAINING_DURATION_MS);

    const defense = createModeEngine({ ...base, mode: 'defense' });
    expect(defense).toBeInstanceOf(DefenseEngine);
    expect(defense.mode).toBe('defense');
    expect(defense.getSnapshot().mode).toBe('defense');
    expect(modeDataOf(defense, 'defense').durationMs).toBe(DEFENSE_DURATION_MS);

    const survival = createModeEngine({ ...base, mode: 'survival' });
    expect(survival).toBeInstanceOf(DefenseEngine);
    expect(survival.mode).toBe('survival');
    expect(modeDataOf(survival, 'survival').wave).toBe(1);

    const combo = createModeEngine({ ...base, mode: 'combo' });
    expect(combo).toBeInstanceOf(ComboEngine);
    const comboData = modeDataOf(combo, 'combo');
    expect(comboData.totalRounds).toBe(COMBO_TOTAL_ROUNDS);
    expect(comboData.sequence).toHaveLength(3);

    const rhythm = createModeEngine({ ...base, mode: 'rhythm' });
    expect(rhythm).toBeInstanceOf(RhythmEngine);
    const rhythmData = modeDataOf(rhythm, 'rhythm');
    expect(rhythmData.bpm).toBe(RHYTHM_BPM);
    expect(rhythmData.beatMs).toBe(RHYTHM_BEAT_MS);
    expect(rhythmData.cues).toHaveLength(14);
  });

  it('每个模式 id 都返回带对应 mode 的引擎', () => {
    const ids: GameModeId[] = ['classic', 'training', 'defense', 'combo', 'survival', 'rhythm'];
    for (const mode of ids) {
      const engine = createModeEngine({ mode, difficulty: 'rookie', seed: 1 });
      expect(engine.mode).toBe(mode);
      expect(engine.getSnapshot().mode).toBe(mode);
      expect(engine.getSnapshot().modeData?.kind).toBe(mode);
    }
  });

  it('相同种子生成完全一致的组合与节拍序列', () => {
    const comboA = modeDataOf(createModeEngine({ mode: 'combo', difficulty: 'rookie', seed: 7 }), 'combo');
    const comboB = modeDataOf(createModeEngine({ mode: 'combo', difficulty: 'rookie', seed: 7 }), 'combo');
    expect(comboA.sequence).toEqual(comboB.sequence);

    const rhythmA = modeDataOf(createModeEngine({ mode: 'rhythm', difficulty: 'rookie', seed: 7 }), 'rhythm');
    const rhythmB = modeDataOf(createModeEngine({ mode: 'rhythm', difficulty: 'rookie', seed: 7 }), 'rhythm');
    expect(rhythmA.cues).toEqual(rhythmB.cues);

    const sequences = new Set<string>();
    for (let seed = 1; seed <= 8; seed += 1) {
      sequences.add(JSON.stringify(generateComboSequence(4, createRng(seed))));
    }
    expect(sequences.size).toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------- BoxerActor

describe('BoxerActor', () => {
  it('出拳有前摇、命中瞬间只取一次，动作结束回到待机', () => {
    const actor = new BoxerActor({ id: 'player', name: 'TESTER' });
    const started = actor.applyInput(straight('left'), 0);
    expect(started).toEqual({ hand: 'left', kind: 'straight', windupMs: 80, totalMs: 280 });
    expect(actor.state).toBe('attack');
    expect(actor.stamina).toBe(BOXING_RULES.maxStamina - BOXING_RULES.punch.staminaCost);

    let now = 0;
    let pending: { hand: Side; kind: PunchKind } | null = null;
    let steps = 0;
    while (!pending && steps < 20) {
      now += SIM_STEP_MS;
      actor.advance(SIM_STEP_MS, now);
      pending = actor.takePendingHit();
      steps += 1;
    }
    expect(pending).toEqual({ hand: 'left', kind: 'straight' });
    expect(now).toBeGreaterThanOrEqual(BOXING_RULES.punch.playerWindupMs);
    expect(now).toBeLessThan(BOXING_RULES.punch.playerWindupMs + SIM_STEP_MS);
    expect(actor.takePendingHit()).toBeNull();

    // 收招期间再次输入不会立刻接第二拳
    expect(actor.applyInput(straight('right'), now)).toBeNull();
    expect(actor.state).toBe('attack');

    let guard = 0;
    while (actor.state !== 'idle' && guard < 40) {
      now += SIM_STEP_MS;
      actor.advance(SIM_STEP_MS, now);
      actor.cleanup();
      guard += 1;
    }
    expect(actor.state).toBe('idle');
    expect(actor.takePendingHit()).toBeNull();
    expect(now).toBeGreaterThanOrEqual(BOXING_RULES.punch.playerWindupMs + BOXING_RULES.punch.recoveryMs);

    // 勾拳前摇更长
    actor.resetCombo();
    const hookStarted = actor.applyInput(hookFrame('right'), now);
    expect(hookStarted?.windupMs).toBe(BOXING_RULES.hook.playerWindupMs);
    expect(hookStarted?.totalMs).toBe(BOXING_RULES.hook.playerWindupMs + BOXING_RULES.hook.recoveryMs);
  });

  it('闪避只在 0.04–0.30s 无敌窗口内免伤；交替连击按窗口累计倍率', () => {
    const actor = new BoxerActor({ id: 'player', name: 'TESTER' });
    actor.applyInput(dodgeFrame('left'), 0);
    expect(actor.state).toBe('dodge');
    expect(actor.stamina).toBe(BOXING_RULES.maxStamina - BOXING_RULES.dodge.staminaCost);

    let now = 0;
    let invulnFrom = Number.POSITIVE_INFINITY;
    let invulnUntil = 0;
    for (let i = 0; i < 25; i += 1) {
      now += SIM_STEP_MS;
      actor.advance(SIM_STEP_MS, now);
      if (actor.isInvulnerable()) {
        invulnFrom = Math.min(invulnFrom, now);
        invulnUntil = Math.max(invulnUntil, now);
      }
      actor.cleanup();
    }
    expect(Number.isFinite(invulnFrom)).toBe(true);
    expect(invulnFrom).toBeGreaterThanOrEqual(BOXING_RULES.dodge.invulnStartMs);
    expect(invulnUntil).toBeLessThanOrEqual(BOXING_RULES.dodge.invulnEndMs);
    expect(actor.state).toBe('idle');
    expect(actor.isInvulnerable()).toBe(false);

    const first = actor.registerHit('left', 1000);
    expect(first).toEqual({ hits: 1, multiplier: 1 });
    expect(actor.registerHit('left', 1100).hits).toBe(1);
    const second = actor.registerHit('right', 1200);
    expect(second.hits).toBe(2);
    expect(second.multiplier).toBeCloseTo(1.05, 10);
    const third = actor.registerHit('left', 1300);
    expect(third.hits).toBe(3);
    expect(third.multiplier).toBeCloseTo(1.1, 10);
    const expired = actor.registerHit('right', 1300 + BOXING_RULES.punch.comboWindowMs + 1);
    expect(expired).toEqual({ hits: 1, multiplier: 1 });

    actor.resetCombo();
    expect(actor.combo.hits).toBe(0);
  });
});

// ---------------------------------------------------------------- TRAINING

describe('TrainingEngine 沙袋训练', () => {
  it('干净命中：直拳得分 = 10 + 拳速加成，沙袋进入回摆', () => {
    const engine = createModeEngine({ mode: 'training', difficulty: 'rookie', seed: 1 });
    const startEvents = stepOnce(engine, straight('left', { speed: 1 }));
    const start = expectEvent(startEvents, 'punchStart');
    expect(start).toMatchObject({ by: 'player', hand: 'left', kind: 'straight', windupMs: 80 });
    expect(engine.getSnapshot().stats.punchesThrown).toBe(1);

    const events = advance(engine, 200);
    const hit = expectEvent(events, 'hit');
    expect(hit.by).toBe('player');
    expect(hit.target).toBe('opponent');
    expect(hit.hand).toBe('left');
    expect(hit.kind).toBe('straight');
    expect(hit.rawDamage).toBe(10);
    expect(hit.damage).toBe(10);
    expect(hit.scoreGain).toBe(14); // round(10 * 1) + round(1 * 4)
    expect(hit.atMs).toBeCloseTo(100, 5);

    const snap = engine.getSnapshot();
    expect(snap.playerScore).toBe(14);
    expect(snap.stats).toMatchObject({ punchesThrown: 1, punchesLanded: 1, damageDealt: 10, maxCombo: 1 });
    expect(snap.opponent.hp).toBe(snap.opponent.maxHp);
    const data = modeDataOf(engine, 'training');
    expect(data.lastQuality).toBe('clean');
    expect(data.lastScoreGain).toBe(14);
    expect(data.lastSpeed).toBe(1);
    expect(data.punchesThrown).toBe(1);
    expect(data.punchesLanded).toBe(1);
    expect(data.bagSwingLeftMs).toBeGreaterThan(0);
    expect(data.bagSwingLeftMs).toBeLessThanOrEqual(TRAINING_BAG_REBOUND_MS);
  });

  it('未提供拳速时按默认 1.6 身位/秒计算加成', () => {
    const engine = createModeEngine({ mode: 'training', difficulty: 'rookie', seed: 1 });
    stepOnce(engine, straight('left'));
    const hit = expectEvent(advance(engine, 200), 'hit');
    expect(hit.scoreGain).toBe(16); // 10 + round(1.6 * 4)
    const data = modeDataOf(engine, 'training');
    expect(data.lastSpeed).toBe(1.6);
    expect(data.bestSpeed).toBe(1.6);
  });

  it('回摆期间出拳只算擦碰：不得分、不计命中、断连击、不重置回摆', () => {
    const engine = createModeEngine({ mode: 'training', difficulty: 'rookie', seed: 1 });
    stepOnce(engine, straight('left', { speed: 1.6 }));
    const firstHit = expectEvent(advance(engine, 200), 'hit');
    expect(firstHit.scoreGain).toBe(16);

    // 等玩家收招回到待机（首次命中 100ms + 回摆 330ms = 430ms，待机约 300ms）
    const idleEvents = advanceUntil(engine, (_evs, snap) => snap.player.state === 'idle', 200);
    expect(idleEvents.some((e) => e.type === 'hit')).toBe(false);
    expect(engine.getSnapshot().elapsedMs).toBeLessThan(100 + TRAINING_BAG_REBOUND_MS);
    expect(modeDataOf(engine, 'training').bagSwingLeftMs).toBeGreaterThan(0);

    stepOnce(engine, straight('right', { speed: 2 }));
    const glanceEvents = advanceUntil(engine, (evs) => evs.some((e) => e.type === 'hit'), 200);
    const glance = expectEvent(glanceEvents, 'hit');
    expect(glance.by).toBe('player');
    expect(glance.rawDamage).toBe(2);
    expect(glance.damage).toBe(2);
    expect(glance.scoreGain).toBe(0);
    expect(glance.comboHits).toBe(1);

    const snap = engine.getSnapshot();
    expect(snap.playerScore).toBe(16);
    expect(snap.stats.punchesThrown).toBe(2);
    expect(snap.stats.punchesLanded).toBe(1);
    expect(snap.stats.damageDealt).toBe(10);
    expect(snap.player.comboHits).toBe(0);
    const data = modeDataOf(engine, 'training');
    expect(data.lastQuality).toBe('glance');
    expect(data.lastScoreGain).toBe(0);
    expect(data.punchesLanded).toBe(1);
    expect(data.bestSpeed).toBe(1.6);
    expect(data.avgSpeed).toBe(1.6);
    // 擦碰不重置回摆：剩余时间仍按首次干净命中（100ms + 330ms）计算，而不是 330ms
    expect(data.bagSwingLeftMs).toBeGreaterThan(0);
    expect(data.bagSwingLeftMs).toBeLessThanOrEqual(30);

    // 回摆结束后再次干净命中
    advance(engine, 400);
    expect(modeDataOf(engine, 'training').bagSwingLeftMs).toBe(0);
    stepOnce(engine, straight('left', { speed: 2 }));
    const third = expectEvent(advance(engine, 200), 'hit');
    expect(third.scoreGain).toBe(18); // 连击已断：10 + round(2 * 4)
    expect(third.comboHits).toBe(1);
    const after = modeDataOf(engine, 'training');
    expect(after.lastQuality).toBe('clean');
    expect(after.punchesThrown).toBe(3);
    expect(after.punchesLanded).toBe(2);
    expect(after.bestSpeed).toBe(2);
    expect(after.avgSpeed).toBe(1.8);
    expect(engine.getSnapshot().playerScore).toBe(34);
  });

  it('交替命中获得连击倍率，拳速统计只取干净命中', () => {
    const engine = createModeEngine({ mode: 'training', difficulty: 'rookie', seed: 1 });
    stepOnce(engine, straight('left', { speed: 1 }));
    const first = expectEvent(advance(engine, 500), 'hit');
    expect(first).toMatchObject({ scoreGain: 14, damage: 10, comboHits: 1, comboMultiplier: 1 });

    expect(engine.getSnapshot().player.state).toBe('idle');
    stepOnce(engine, hookFrame('right', { speed: 2.5 }));
    const second = expectEvent(advance(engine, 200), 'hit');
    expect(second.hand).toBe('right');
    expect(second.kind).toBe('hook');
    expect(second.rawDamage).toBe(13);
    expect(second.comboHits).toBe(2);
    expect(second.comboMultiplier).toBeCloseTo(1.05, 10);
    expect(second.damage).toBe(13.7);
    expect(second.scoreGain).toBe(21); // round(10 * 1.05) + round(2.5 * 4)

    const snap = engine.getSnapshot();
    expect(snap.playerScore).toBe(35);
    expect(snap.stats).toMatchObject({ punchesThrown: 2, punchesLanded: 2, maxCombo: 2 });
    expect(snap.stats.damageDealt).toBe(23.7);
    const data = modeDataOf(engine, 'training');
    expect(data.bestSpeed).toBe(2.5);
    expect(data.avgSpeed).toBe(1.75);
    expect(data.lastQuality).toBe('clean');
    expect(data.lastScoreGain).toBe(21);
  });

  it('30 秒结束：timeUp + fightEnd(win)，并生成 training 记录与结算视图', () => {
    const engine = createModeEngine({ mode: 'training', difficulty: 'rookie', seed: 1 });
    stepOnce(engine, straight('left', { speed: 2 }));
    const hit = expectEvent(advance(engine, 200), 'hit');
    expect(hit.scoreGain).toBe(18);
    expect(buildModeRecord(engine.getSnapshot(), 'camera')).toBeNull();

    const events = advance(engine, TRAINING_DURATION_MS);
    const timeUp = expectEvent(events, 'timeUp');
    expect(timeUp.atMs).toBeCloseTo(TRAINING_DURATION_MS, 5);
    const end = expectEvent(events, 'fightEnd');
    expect(end).toMatchObject({ outcome: 'win', winner: 'player', reason: 'timeUp' });

    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('finished');
    expect(snap.outcome).toBe('win');
    expect(snap.finishReason).toBe('timeUp');
    expect(snap.timeLeftMs).toBe(0);
    expect(snap.playerScore).toBe(18);
    expect(modeDataOf(engine, 'training').lastQuality).toBe('clean');
    expect(stepOnce(engine)).toEqual([]);

    const record = buildModeRecord(snap, 'camera', 1_700_000_000_000);
    if (!record) throw new Error('expected training record');
    expect(record.mode).toBe('training');
    expect(record.outcome).toBe('win');
    expect(record.finishReason).toBe('timeUp');
    expect(record.inputMode).toBe('camera');
    expect(record.assist).toBe(false);
    expect(record.score).toBe(18);
    expect(record.durationMs).toBe(TRAINING_DURATION_MS);
    expect(record.timerLeftMs).toBe(0);
    expect(record.stats).toMatchObject({
      punchesThrown: 1,
      punchesLanded: 1,
      accuracy: 100,
      blocks: 0,
      dodges: 0,
      maxCombo: 1,
      damageDealt: 10,
      damageTaken: 0,
      extras: { bestSpeed: 2, avgSpeed: 2 },
    });

    const view = buildModeResultView(record);
    expect(view.eyebrow).toBe('TRAINING RESULT · 训练结算');
    expect(view.outcome).toBe('win');
    expect(view.title).toBe('训练完成 · COMPLETE');
    expect(view.reason).toBe('训练时间到');
    expect(view.sub).toContain(BAG_NAME);
    expect(view.statItems.map((item) => item.label)).toEqual([
      '出拳次数',
      '命中沙袋',
      '命中率',
      '最快拳速',
      '平均拳速',
      '最高连击',
      '累计伤害',
    ]);
    expect(view.statItems[0]).toEqual({ label: '出拳次数', value: '1' });
    expect(view.statItems[1]).toEqual({ label: '命中沙袋', value: '1' });
    expect(view.statItems[3]).toEqual({ label: '最快拳速', value: '2 身位/秒' });
  });
});

// ---------------------------------------------------------------- DEFENSE / SURVIVAL

describe('DefenseEngine 防守训练 / 生存挑战', () => {
  it('完整格挡：双手高位防住来拳，伤害 15%，+10 分并按连防递增', () => {
    const engine = createModeEngine({ mode: 'defense', difficulty: 'rookie', seed: 3 });

    // 前摇期间 HUD 可读取 incoming 进度
    advanceUntil(
      engine,
      (_evs, snap) =>
        snap.modeData !== undefined && snap.modeData.kind === 'defense' && snap.modeData.incoming !== null,
      1500,
    );
    const incoming = modeDataOf(engine, 'defense').incoming;
    expect(incoming).not.toBeNull();
    expect(incoming?.progress).toBeGreaterThanOrEqual(0);
    expect(incoming?.progress).toBeLessThanOrEqual(1);
    expect(['left', 'right']).toContain(incoming?.hand);
    expect(['straight', 'hook']).toContain(incoming?.kind);
    expect(incoming?.windupMs).toBe(DIFFICULTY_PROFILES.rookie.windupMs);

    const hold = () => guardFrame('full');
    const events = advanceUntil(engine, (evs) => evs.some((e) => e.type === 'block'), 3000, hold);
    const block = expectEvent(events, 'block');
    expect(block.by).toBe('opponent');
    expect(block.target).toBe('player');
    expect(block.guard).toBe('full');
    expect(block.guardBroken).toBe(false);
    expect([10, 13]).toContain(block.rawDamage);
    expect(block.damage).toBe(Math.round(block.rawDamage * 0.15 * 10) / 10);
    expect(block.staminaCost).toBe(BOXING_RULES.guard.full.staminaCost);
    expect(block.scoreGain).toBe(10);

    const snap = engine.getSnapshot();
    expect(snap.playerScore).toBe(10);
    expect(snap.player.hp).toBeCloseTo(100 - block.damage, 5);
    expect(snap.player.stamina).toBe(BOXING_RULES.maxStamina - BOXING_RULES.guard.full.staminaCost);
    expect(snap.stats).toMatchObject({ blocks: 1, punchesThrown: 0, dodges: 0 });
    const data = modeDataOf(engine, 'defense');
    expect(data.incoming).toBeNull();
    expect(data).toMatchObject({
      totalAttacks: 1,
      successes: 1,
      fails: 0,
      streak: 1,
      maxStreak: 1,
      blocksFull: 1,
      blocksHalf: 0,
      dodges: 0,
      lastResult: 'full',
      lastScoreGain: 10,
    });

    // 第二次完整格挡：连防 +2
    const secondEvents = advanceUntil(engine, (evs) => evs.some((e) => e.type === 'block'), 4000, hold);
    const secondBlock = expectEvent(secondEvents, 'block');
    expect(secondBlock.guard).toBe('full');
    expect(secondBlock.guardBroken).toBe(false);
    expect(secondBlock.scoreGain).toBe(12);
    expect(modeDataOf(engine, 'defense')).toMatchObject({
      totalAttacks: 2,
      successes: 2,
      streak: 2,
      maxStreak: 2,
      blocksFull: 2,
      lastResult: 'full',
      lastScoreGain: 12,
    });
    expect(engine.getSnapshot().playerScore).toBe(22);
  });

  it('半格挡：单手高位伤害减半、+5 分', () => {
    const engine = createModeEngine({ mode: 'defense', difficulty: 'rookie', seed: 3 });
    const events = advanceUntil(engine, (evs) => evs.some((e) => e.type === 'block'), 3000, () =>
      guardFrame('half'),
    );
    const block = expectEvent(events, 'block');
    expect(block.guard).toBe('half');
    expect(block.guardBroken).toBe(false);
    expect(block.damage).toBe(Math.round(block.rawDamage * 0.5 * 10) / 10);
    expect(block.staminaCost).toBe(BOXING_RULES.guard.half.staminaCost);
    expect(block.scoreGain).toBe(5);
    expect(engine.getSnapshot().playerScore).toBe(5);
    expect(modeDataOf(engine, 'defense')).toMatchObject({
      totalAttacks: 1,
      successes: 1,
      fails: 0,
      streak: 1,
      blocksHalf: 1,
      blocksFull: 0,
      lastResult: 'half',
      lastScoreGain: 5,
    });
  });

  it('闪避无敌：在命中前闪开得 +15 分且不掉血', () => {
    const engine = createModeEngine({ mode: 'defense', difficulty: 'rookie', seed: 3 });
    const all: GameEvent[] = [];
    let issued = false;
    for (let i = 0; i < 300; i += 1) {
      const snap = engine.getSnapshot();
      const atk = snap.opponent.attack;
      const shouldDodge =
        !issued &&
        atk !== null &&
        !atk.resolved &&
        atk.elapsedMs >= atk.hitAtMs - 80 &&
        snap.player.state === 'idle';
      const evs = stepOnce(engine, shouldDodge ? dodgeFrame('left') : EMPTY);
      if (shouldDodge) issued = true;
      all.push(...evs);
      if (evs.some((e) => e.type === 'dodge')) break;
    }
    expect(issued).toBe(true);
    const dodge = expectEvent(all, 'dodge');
    expect(dodge.by).toBe('player');
    expect(dodge.attacker).toBe('opponent');
    expect(dodge.direction).toBe('left');
    expect(dodge.scoreGain).toBe(15);
    expect(all.some((e) => e.type === 'hit')).toBe(false);

    const snap = engine.getSnapshot();
    expect(snap.player.hp).toBe(100);
    expect(snap.playerScore).toBe(15);
    expect(snap.stats).toMatchObject({ dodges: 1, punchesThrown: 0, blocks: 0 });
    expect(modeDataOf(engine, 'defense')).toMatchObject({
      totalAttacks: 1,
      successes: 1,
      fails: 0,
      streak: 1,
      dodges: 1,
      lastResult: 'dodge',
      lastScoreGain: 15,
    });
  });

  it('完全不防会被击中：不得分、掉血、连防清零', () => {
    const engine = createModeEngine({ mode: 'defense', difficulty: 'rookie', seed: 3 });
    const events = advanceUntil(engine, (evs) => evs.some((e) => e.type === 'hit'), 3000);
    const hit = expectEvent(events, 'hit');
    expect(hit.by).toBe('opponent');
    expect(hit.target).toBe('player');
    expect(hit.counter).toBe(false);
    expect(hit.scoreGain).toBe(0);
    expect([10, 13]).toContain(hit.rawDamage);
    expect(hit.damage).toBe(hit.rawDamage);
    expect(hit.hpAfter).toBeCloseTo(100 - hit.rawDamage, 5);
    expect(hit.lethal).toBe(false);

    const snap = engine.getSnapshot();
    expect(snap.playerScore).toBe(0);
    expect(snap.player.hp).toBe(hit.hpAfter);
    expect(snap.player.state).toBe('hitstun');
    expect(snap.stats).toMatchObject({ damageTaken: hit.rawDamage, blocks: 0, dodges: 0 });
    expect(modeDataOf(engine, 'defense')).toMatchObject({
      totalAttacks: 1,
      successes: 0,
      fails: 1,
      streak: 0,
      maxStreak: 0,
      lastResult: 'hit',
      lastScoreGain: 0,
    });
  });

  it('体力不足以支付格挡时破防：受伤 50%、进入破防眩晕并清零连防', () => {
    const engine = createModeEngine({ mode: 'defense', difficulty: 'champion', seed: 3 });
    const internals = engine as unknown as { player: BoxerActor };
    // 第一拳命中前体力不足以支付完整格挡（12）
    internals.player.stamina = 5;

    const events = advanceUntil(
      engine,
      (evs) => evs.some((e) => e.type === 'guardBreak'),
      3000,
      () => guardFrame('full'),
    );
    const block = expectEvent(events, 'block');
    expect(block.guard).toBe('full');
    expect(block.guardBroken).toBe(true);
    expect(block.scoreGain).toBe(0);
    expect(block.damage).toBe(Math.round(block.rawDamage * 0.5 * 10) / 10);
    expect(expectEvent(events, 'guardBreak')).toMatchObject({ target: 'player', by: 'opponent' });

    const snap = engine.getSnapshot();
    expect(snap.player.state).toBe('guardBroken');
    expect(snap.player.stateDurationMs).toBe(BOXING_RULES.guard.guardBreakStunMs);
    expect(snap.player.stamina).toBe(0);
    expect(snap.player.hp).toBeCloseTo(100 - block.damage, 5);
    expect(snap.playerScore).toBe(0);
    expect(modeDataOf(engine, 'defense')).toMatchObject({
      totalAttacks: 1,
      successes: 0,
      fails: 1,
      streak: 0,
      lastResult: 'guardBreak',
      lastScoreGain: 0,
    });
  });

  it('HP 归零即 KO 落败，并生成防守失败记录与结算视图', () => {
    const engine = createModeEngine({ mode: 'defense', difficulty: 'champion', seed: 3 });
    const internals = engine as unknown as { player: BoxerActor };
    internals.player.hp = 4;

    const events = advanceUntil(engine, (evs) => evs.some((e) => e.type === 'fightEnd'), 4000);
    const hit = expectEvent(events, 'hit');
    expect(hit.lethal).toBe(true);
    expect(hit.hpAfter).toBe(0);
    expect(expectEvent(events, 'ko')).toMatchObject({ winner: 'opponent', loser: 'player' });
    const end = expectEvent(events, 'fightEnd');
    expect(end).toMatchObject({ outcome: 'lose', winner: 'opponent', reason: 'ko' });

    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('finished');
    expect(snap.outcome).toBe('lose');
    expect(snap.finishReason).toBe('ko');
    expect(snap.player.hp).toBe(0);
    expect(snap.player.state).toBe('ko');
    expect(snap.stats.damageTaken).toBe(hit.rawDamage);
    expect(stepOnce(engine)).toEqual([]);

    const record = buildModeRecord(snap, 'keyboard', 1_700_000_000_000);
    if (!record) throw new Error('expected defense record');
    expect(record.mode).toBe('defense');
    expect(record.assist).toBe(true);
    expect(record.outcome).toBe('lose');
    expect(record.finishReason).toBe('ko');
    expect(record.stats).toMatchObject({
      blocks: 0,
      dodges: 0,
      maxCombo: 0,
      damageDealt: 0,
      extras: {
        defenseSuccess: 0,
        defenseTotal: 1,
        fullBlocks: 0,
        halfBlocks: 0,
        maxStreak: 0,
      },
    });

    const view = buildModeResultView(record);
    expect(view.eyebrow).toBe('DEFENSE RESULT · 防守结算');
    expect(view.outcome).toBe('lose');
    expect(view.word).toBe('BREACHED');
    expect(view.title).toBe('防线失守 · FAILED');
    expect(view.reason).toBe('HP 归零 · 防守失败');
    expect(view.statItems).toContainEqual({ label: '防守成功率', value: '0%' });
    expect(view.statItems).toContainEqual({ label: '失误次数', value: '1' });
  });

  it('防守训练撑满 45 秒：complete 胜利，连防奖励封顶 +10', () => {
    const engine = createModeEngine({ mode: 'defense', difficulty: 'rookie', seed: 3 });
    const hold = () => guardFrame('full');
    const events = advanceUntil(
      engine,
      (evs) => evs.some((e) => e.type === 'fightEnd'),
      DEFENSE_DURATION_MS + 100,
      hold,
    );

    expect(events.some((e) => e.type === 'hit')).toBe(false);
    expect(events.some((e) => e.type === 'guardBreak')).toBe(false);
    expect(expectEvent(events, 'timeUp').atMs).toBeCloseTo(DEFENSE_DURATION_MS, 5);
    const end = expectEvent(events, 'fightEnd');
    expect(end).toMatchObject({ outcome: 'win', winner: 'player', reason: 'complete' });

    const blocks = events.filter((e): e is BlockEvent => e.type === 'block');
    expect(blocks.length).toBeGreaterThan(10);
    blocks.forEach((block, index) => {
      expect(block.guard).toBe('full');
      expect(block.guardBroken).toBe(false);
      expect(block.scoreGain).toBe(10 + Math.min(10, index * 2));
    });

    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('finished');
    expect(snap.outcome).toBe('win');
    expect(snap.finishReason).toBe('complete');
    expect(snap.timeLeftMs).toBe(0);
    expect(snap.elapsedMs).toBeCloseTo(DEFENSE_DURATION_MS, 5);

    const data = modeDataOf(engine, 'defense');
    expect(data.totalAttacks).toBe(blocks.length);
    expect(data.successes).toBe(blocks.length);
    expect(data.fails).toBe(0);
    expect(data.blocksFull).toBe(blocks.length);
    expect(data.blocksHalf).toBe(0);
    expect(data.streak).toBe(blocks.length);
    expect(data.maxStreak).toBe(blocks.length);
    const expectedScore = blocks.reduce((sum, block) => sum + block.scoreGain, 0);
    expect(snap.playerScore).toBe(expectedScore);
    const totalDamage = blocks.reduce((sum, block) => sum + block.damage, 0);
    expect(snap.player.hp).toBeCloseTo(100 - totalDamage, 5);
    expect(snap.player.hp).toBeGreaterThan(0);

    const record = buildModeRecord(snap, 'camera', 1_700_000_000_000);
    if (!record) throw new Error('expected defense record');
    expect(record.mode).toBe('defense');
    expect(record.outcome).toBe('win');
    expect(record.finishReason).toBe('complete');
    expect(record.score).toBe(expectedScore);
    expect(record.durationMs).toBe(DEFENSE_DURATION_MS);
    expect(record.timerLeftMs).toBe(0);
    expect(record.stats).toMatchObject({
      punchesThrown: 0,
      punchesLanded: 0,
      accuracy: 0,
      blocks: blocks.length,
      dodges: 0,
      maxCombo: blocks.length,
      damageDealt: 0,
      extras: {
        defenseSuccess: blocks.length,
        defenseTotal: blocks.length,
        fullBlocks: blocks.length,
        halfBlocks: 0,
        maxStreak: blocks.length,
      },
    });

    const view = buildModeResultView(record);
    expect(view.eyebrow).toBe('DEFENSE RESULT · 防守结算');
    expect(view.outcome).toBe('win');
    expect(view.word).toBe('DEFENDED');
    expect(view.title).toBe('防守成功 · CLEAR');
    expect(view.reason).toBe('撑满时长 · 防守成功');
    expect(view.statItems).toContainEqual({ label: '防守成功率', value: '100%' });
    expect(view.statItems).toContainEqual({ label: '失误次数', value: '0' });
    expect(view.statItems).toContainEqual({ label: '最大连防', value: String(blocks.length) });
  });

  it('生存挑战：存活按整秒 +3 分、每 10 秒升级波次并加快出拳', () => {
    const engine = createModeEngine({ mode: 'survival', difficulty: 'rookie', seed: 5 });
    const events: GameEvent[] = [];
    const blockScores: number[] = [];
    const waveSeen = new Set<number>();
    const spawnTimes = new Map<number, number[]>();
    const firstIncomingByWave = new Map<number, number>();
    let sawIncoming = false;

    while (engine.getSnapshot().elapsedMs < 29_000) {
      const res = engine.step(guardFrame('full'), SIM_STEP_MS);
      events.push(...res.events);
      for (const ev of res.events) {
        if (ev.type === 'block') {
          expect(ev.guardBroken).toBe(false);
          blockScores.push(ev.scoreGain);
        }
        if (ev.type === 'punchStart' && ev.by === 'opponent') {
          const spawnWave = 1 + Math.floor(ev.atMs / SURVIVAL_WAVE_MS);
          expect(ev.windupMs).toBe(Math.max(260, DIFFICULTY_PROFILES.rookie.windupMs - (spawnWave - 1) * 55));
          const list = spawnTimes.get(spawnWave) ?? [];
          list.push(ev.atMs);
          spawnTimes.set(spawnWave, list);
        }
      }

      const snap = engine.getSnapshot();
      expect(snap.phase).toBe('fighting');
      const data = modeDataOf(engine, 'survival');
      const expectedWave = 1 + Math.floor(snap.elapsedMs / SURVIVAL_WAVE_MS);
      expect(data.wave).toBe(expectedWave);
      expect(data.survivedMs).toBe(Math.round(snap.elapsedMs));
      waveSeen.add(data.wave);

      if (data.incoming) {
        sawIncoming = true;
        expect(data.incoming.progress).toBeGreaterThanOrEqual(0);
        expect(data.incoming.progress).toBeLessThanOrEqual(1);
        if (!firstIncomingByWave.has(data.wave)) {
          firstIncomingByWave.set(data.wave, data.incoming.windupMs);
        }
      }

      const blocksScore = blockScores.reduce((sum, value) => sum + value, 0);
      expect(snap.playerScore).toBe(
        Math.floor(snap.elapsedMs / 1000) * SURVIVAL_WAVE_SCORE_PER_SEC + blocksScore,
      );
    }

    expect(sawIncoming).toBe(true);
    expect([...waveSeen].sort()).toEqual([1, 2, 3]);
    expect(blockScores.length).toBeGreaterThan(5);
    expect(events.some((e) => e.type === 'hit')).toBe(false);

    const spawnsOf = (wave: number): number[] => spawnTimes.get(wave) ?? [];
    expect(spawnsOf(1).length).toBeGreaterThanOrEqual(3);
    expect(spawnsOf(3).length).toBeGreaterThanOrEqual(3);
    const intervals = (times: number[]): number[] =>
      times.slice(1).map((time, index) => time - (times[index] ?? time));
    const maxInterval = (values: number[]): number => values.reduce((max, value) => Math.max(max, value), 0);
    const minInterval = (values: number[]): number =>
      values.reduce((min, value) => Math.min(min, value), Number.POSITIVE_INFINITY);
    // 第 3 波的出拳间隔整体短于第 1 波
    expect(maxInterval(intervals(spawnsOf(3)))).toBeLessThan(minInterval(intervals(spawnsOf(1))));

    const totalAttacks = modeDataOf(engine, 'survival').totalAttacks;
    const opponentStarts = events.filter((e) => e.type === 'punchStart' && e.by === 'opponent');
    expect(totalAttacks).toBe(opponentStarts.length);
  });

  it('生存挑战：HP 归零落败，记录坚持时间与到达波次', () => {
    const engine = createModeEngine({ mode: 'survival', difficulty: 'rookie', seed: 5 });
    while (engine.getSnapshot().elapsedMs < 21_000) {
      engine.step(guardFrame('full'), SIM_STEP_MS);
    }
    const before = engine.getSnapshot();
    expect(before.phase).toBe('fighting');
    expect(before.player.hp).toBeGreaterThan(0);

    const internals = engine as unknown as { player: BoxerActor };
    internals.player.hp = 1;

    const events = advanceUntil(
      engine,
      (evs) => evs.some((e) => e.type === 'fightEnd'),
      5000,
      () => guardFrame('full'),
    );
    const end = expectEvent(events, 'fightEnd');
    expect(end).toMatchObject({ outcome: 'lose', winner: 'opponent', reason: 'ko' });
    expect(events.some((e) => e.type === 'ko')).toBe(true);

    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('finished');
    expect(snap.outcome).toBe('lose');
    expect(snap.finishReason).toBe('ko');
    expect(snap.player.hp).toBe(0);

    const data = modeDataOf(engine, 'survival');
    expect(data.wave).toBe(3);
    const survived = Math.round(snap.elapsedMs);
    expect(survived).toBeGreaterThanOrEqual(21_000);
    expect(survived).toBeLessThan(30_000);

    const record = buildModeRecord(snap, 'camera', 1_700_000_000_000);
    if (!record) throw new Error('expected survival record');
    expect(record.mode).toBe('survival');
    expect(record.outcome).toBe('lose');
    expect(record.finishReason).toBe('ko');
    expect(record.score).toBe(snap.playerScore);
    expect(record.stats.maxCombo).toBe(data.maxStreak);
    expect(record.stats.damageDealt).toBe(0);
    expect(record.stats.extras).toMatchObject({
      survivalMs: survived,
      wave: 3,
      defenseSuccess: data.successes,
      defenseTotal: data.totalAttacks,
      maxStreak: data.maxStreak,
    });

    const view = buildModeResultView(record);
    expect(view.eyebrow).toBe('SURVIVAL RESULT · 生存结算');
    expect(view.word).toBe('RUN OVER');
    expect(view.title).toBe('挑战结束 · RUN OVER');
    expect(view.reason).toBe('止步第 3 波 · HP 归零');
    expect(view.statItems).toContainEqual({ label: '到达波次', value: '第 3 波' });
  });
});

// ---------------------------------------------------------------- COMBO

function comboFrame(move: ComboMove): InputFrame {
  return move.kind === 'hook' ? hookFrame(move.hand) : straight(move.hand);
}

/** 等待玩家待机后出一拳，再推进到收招结束（直拳 280ms / 勾拳 340ms） */
function deliverComboMove(engine: ModeEngine, move: ComboMove): GameEvent[] {
  const events: GameEvent[] = [];
  let guard = 0;
  while (
    engine.getSnapshot().player.state !== 'idle' &&
    engine.getSnapshot().phase === 'fighting' &&
    guard < 60
  ) {
    events.push(...stepOnce(engine));
    guard += 1;
  }
  events.push(...stepOnce(engine, comboFrame(move)));
  events.push(...advance(engine, 400));
  return events;
}

describe('ComboEngine 连击挑战', () => {
  it('每组步数随组数递增（3 / 3 / 4 / 4 / 5 / 5），组合内左右手交替', () => {
    expect([0, 1, 2, 3, 4, 5].map(comboSequenceLength)).toEqual([3, 3, 4, 4, 5, 5]);
    const sequence = generateComboSequence(4, createRng(9));
    expect(sequence).toHaveLength(5);
    for (let i = 1; i < sequence.length; i += 1) {
      expect(sequence[i]?.hand).not.toBe(sequence[i - 1]?.hand);
    }
    expect(generateComboSequence(4, createRng(9))).toEqual(sequence);
  });

  it('按提示顺序出拳：逐步加分、整组无失误 +30、有失误 +15，完成 6 组即胜利', () => {
    const engine = createModeEngine({ mode: 'combo', difficulty: 'rookie', seed: 11 });
    const allEvents: GameEvent[] = [];
    let expectedScore = 0;
    let expectedStreak = 0;
    let expectedMaxStreak = 0;
    let expectedMistakes = 0;
    let expectedThrown = 0;
    let expectedLanded = 0;

    for (let round = 0; round < COMBO_TOTAL_ROUNDS; round += 1) {
      const before = modeDataOf(engine, 'combo');
      expect(before.round).toBe(round);
      expect(before.combosDone).toBe(round);
      expect(before.step).toBe(0);
      const sequence = before.sequence;
      expect(sequence).toHaveLength(comboSequenceLength(round));
      for (let i = 1; i < sequence.length; i += 1) {
        expect(sequence[i]?.hand).not.toBe(sequence[i - 1]?.hand);
      }

      let clean = true;
      if (round === 1) {
        // 第 2 组先故意打错一步：进度与连击清零、失误 +1
        clean = false;
        const first = sequence[0];
        if (!first) throw new Error('expected first move');
        const wrongMove: ComboMove = {
          hand: first.hand === 'left' ? 'right' : 'left',
          kind: first.kind === 'hook' ? 'straight' : 'hook',
        };
        const wrongEvents = deliverComboMove(engine, wrongMove);
        allEvents.push(...wrongEvents);
        expectedThrown += 1;
        expectedMistakes += 1;
        expectedStreak = 0;
        expect(wrongEvents.some((e) => e.type === 'hit')).toBe(false);
        expect(modeDataOf(engine, 'combo')).toMatchObject({
          round: 1,
          step: 0,
          streak: 0,
          mistakes: 1,
          combosDone: 1,
          lastOutcome: 'wrong',
        });
        const snapAfterWrong = engine.getSnapshot();
        expect(snapAfterWrong.playerScore).toBe(expectedScore);
        expect(snapAfterWrong.stats.punchesThrown).toBe(expectedThrown);
        expect(snapAfterWrong.stats.punchesLanded).toBe(expectedLanded);
      }

      let lastEvents: GameEvent[] = [];
      for (let stepIdx = 0; stepIdx < sequence.length; stepIdx += 1) {
        const move = sequence[stepIdx];
        if (!move) throw new Error('missing combo move');
        const events = deliverComboMove(engine, move);
        allEvents.push(...events);
        lastEvents = events;
        expectedThrown += 1;
        expectedLanded += 1;
        const hit = expectEvent(events, 'hit');
        expectedStreak += 1;
        expectedMaxStreak = Math.max(expectedMaxStreak, expectedStreak);

        const last = stepIdx === sequence.length - 1;
        const expectedGain =
          COMBO_STEP_BASE_SCORE +
          Math.min(COMBO_STREAK_MAX_BONUS, (expectedStreak - 1) * COMBO_STREAK_STEP_BONUS) +
          (last ? (clean ? COMBO_CLEAN_BONUS : COMBO_SHAKY_BONUS) : 0);
        expectedScore += expectedGain;

        expect(hit.by).toBe('player');
        expect(hit.target).toBe('opponent');
        expect(hit.hand).toBe(move.hand);
        expect(hit.kind).toBe(move.kind);
        expect(hit.scoreGain).toBe(expectedGain);
        expect(hit.damage).toBe(0);
        expect(hit.comboHits).toBe(expectedStreak);

        const snapAfterHit = engine.getSnapshot();
        expect(snapAfterHit.playerScore).toBe(expectedScore);
        expect(snapAfterHit.stats.punchesLanded).toBe(expectedLanded);
        expect(snapAfterHit.stats.punchesThrown).toBe(expectedThrown);
        expect(snapAfterHit.opponent.hp).toBe(snapAfterHit.opponent.maxHp);

        const dataAfterHit = modeDataOf(engine, 'combo');
        expect(dataAfterHit.streak).toBe(expectedStreak);
        expect(dataAfterHit.mistakes).toBe(expectedMistakes);
        expect(dataAfterHit.lastOutcome).toBe(last ? 'clear' : 'correct');
        if (!last) {
          expect(dataAfterHit.step).toBe(stepIdx + 1);
          expect(dataAfterHit.round).toBe(round);
        }
      }

      const afterRound = modeDataOf(engine, 'combo');
      expect(afterRound.combosDone).toBe(round + 1);
      expect(afterRound.lastOutcome).toBe('clear');
      expect(afterRound.streak).toBe(expectedStreak);
      expect(afterRound.maxStreak).toBe(expectedMaxStreak);
      if (round < COMBO_TOTAL_ROUNDS - 1) {
        expect(afterRound.round).toBe(round + 1);
        expect(afterRound.step).toBe(0);
        expect(engine.getSnapshot().phase).toBe('fighting');
      } else {
        const end = expectEvent(lastEvents, 'fightEnd');
        expect(end).toMatchObject({ outcome: 'win', winner: 'player', reason: 'complete' });
        expect(lastEvents.some((e) => e.type === 'timeUp')).toBe(false);
      }
    }

    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('finished');
    expect(snap.outcome).toBe('win');
    expect(snap.finishReason).toBe('complete');
    expect(snap.playerScore).toBe(expectedScore);
    expect(snap.playerScore).toBe(591);
    expect(snap.elapsedMs).toBeLessThan(COMBO_DURATION_MS);
    expect(allEvents.some((e) => e.type === 'timeUp')).toBe(false);
    expect(snap.stats.maxCombo).toBe(expectedMaxStreak);
    expect(snap.stats.maxCombo).toBe(21);
    expect(snap.stats.punchesThrown).toBe(25);
    expect(snap.stats.punchesLanded).toBe(24);
    const finalData = modeDataOf(engine, 'combo');
    expect(finalData.combosDone).toBe(COMBO_TOTAL_ROUNDS);
    expect(finalData.mistakes).toBe(1);
    expect(finalData.totalRounds).toBe(COMBO_TOTAL_ROUNDS);
    expect(stepOnce(engine)).toEqual([]);

    const record = buildModeRecord(snap, 'keyboard', 1_700_000_000_000);
    if (!record) throw new Error('expected combo record');
    expect(record.mode).toBe('combo');
    expect(record.outcome).toBe('win');
    expect(record.finishReason).toBe('complete');
    expect(record.score).toBe(591);
    expect(record.assist).toBe(true);
    expect(record.stats).toMatchObject({
      punchesThrown: 25,
      punchesLanded: 24,
      accuracy: 96,
      blocks: 0,
      dodges: 0,
      maxCombo: 21,
      damageDealt: 0,
      damageTaken: 0,
      extras: { sequencesDone: 6, sequencesTotal: 6, mistakes: 1 },
    });

    const view = buildModeResultView(record);
    expect(view.eyebrow).toBe('COMBO RESULT · 连击结算');
    expect(view.outcome).toBe('win');
    expect(view.word).toBe('COMBO CLEAR');
    expect(view.title).toBe('全部完成 · CLEAR');
    expect(view.reason).toBe('完成全部 6 组组合');
    expect(view.statItems[0]).toEqual({ label: '完成组合', value: '6 / 6' });
  });

  it('60 秒内未完成全部组合：timeUp 失败并生成连击记录', () => {
    const engine = createModeEngine({ mode: 'combo', difficulty: 'rookie', seed: 11 });
    const events = advance(engine, COMBO_DURATION_MS + 50);
    expect(expectEvent(events, 'timeUp').atMs).toBeCloseTo(COMBO_DURATION_MS, 5);
    const end = expectEvent(events, 'fightEnd');
    expect(end).toMatchObject({ outcome: 'lose', winner: 'opponent', reason: 'timeUp' });

    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('finished');
    expect(snap.outcome).toBe('lose');
    expect(snap.finishReason).toBe('timeUp');
    expect(snap.timeLeftMs).toBe(0);
    expect(snap.playerScore).toBe(0);
    expect(stepOnce(engine)).toEqual([]);

    const record = buildModeRecord(snap, 'camera', 1_700_000_000_000);
    if (!record) throw new Error('expected combo record');
    expect(record.mode).toBe('combo');
    expect(record.outcome).toBe('lose');
    expect(record.finishReason).toBe('timeUp');
    expect(record.durationMs).toBe(COMBO_DURATION_MS);
    expect(record.stats).toMatchObject({
      punchesThrown: 0,
      punchesLanded: 0,
      accuracy: 0,
      blocks: 0,
      dodges: 0,
      maxCombo: 0,
      damageDealt: 0,
      damageTaken: 0,
      extras: { sequencesDone: 0, sequencesTotal: 6, mistakes: 0 },
    });

    const view = buildModeResultView(record);
    expect(view.word).toBe('TIME UP');
    expect(view.title).toBe('时间到 · FAILED');
    expect(view.reason).toBe('完成 0/6 组 · 时间到');
    expect(view.statItems[0]).toEqual({ label: '完成组合', value: '0 / 6' });
  });
});

// ---------------------------------------------------------------- RHYTHM

function rhythmFrame(cue: { hand: Side; kind: PunchKind }): InputFrame {
  return cue.kind === 'hook' ? hookFrame(cue.hand) : straight(cue.hand);
}

describe('RhythmEngine 节奏拳击', () => {
  it('generateRhythmCues：第 4 拍起每 2 拍一个提示共 14 个，前两拍固定直拳且左右交替', () => {
    const cues = generateRhythmCues(createRng(3));
    expect(cues).toHaveLength(14);
    expect(cues.map((cue) => cue.beat)).toEqual([4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30]);
    cues.forEach((cue, index) => {
      expect(cue.id).toBe(index);
      expect(cue.timeMs).toBe(cue.beat * RHYTHM_BEAT_MS);
      expect(cue.state).toBe('pending');
      expect(cue.rating).toBeNull();
      if (index > 0) expect(cue.hand).not.toBe(cues[index - 1]?.hand);
    });
    expect(cues[0]?.kind).toBe('straight');
    expect(cues[1]?.kind).toBe('straight');
    expect(cues.filter((cue) => cue.kind === 'hook').length).toBeGreaterThan(0);
    expect(cues.filter((cue) => cue.kind === 'straight').length).toBeGreaterThan(2);
    expect(generateRhythmCues(createRng(3))).toEqual(cues);
  });

  it('rhythmGrade 评级门槛：S ≥90 / A ≥80 / B ≥65 / C ≥50 / D', () => {
    expect(rhythmGrade(100)).toBe('S');
    expect(rhythmGrade(90)).toBe('S');
    expect(rhythmGrade(89.9)).toBe('A');
    expect(rhythmGrade(80)).toBe('A');
    expect(rhythmGrade(79.9)).toBe('B');
    expect(rhythmGrade(65)).toBe('B');
    expect(rhythmGrade(64.9)).toBe('C');
    expect(rhythmGrade(50)).toBe('C');
    expect(rhythmGrade(49.9)).toBe('D');
    expect(rhythmGrade(0)).toBe('D');
  });

  it('在拍点 ±100ms 内完成对应出拳判定 PERFECT +30，全 PERFECT 通关评级 S', () => {
    const engine = createModeEngine({ mode: 'rhythm', difficulty: 'rookie', seed: 3 });
    const cues = modeDataOf(engine, 'rhythm').cues;
    expect(cues).toHaveLength(14);

    for (const cue of cues) {
      const windup =
        cue.kind === 'hook' ? BOXING_RULES.hook.playerWindupMs : BOXING_RULES.punch.playerWindupMs;
      advanceToElapsed(engine, cue.timeMs - windup - SIM_STEP_MS);
      expect(engine.getSnapshot().player.state).toBe('idle');

      stepOnce(engine, rhythmFrame(cue));
      let hit: HitEvent | null = null;
      for (let i = 0; i < 12 && !hit; i += 1) {
        const evs = stepOnce(engine);
        const found = evs.find((e): e is HitEvent => e.type === 'hit');
        if (found) hit = found;
      }
      if (!hit) throw new Error(`cue ${cue.id} did not hit`);
      expect(hit.by).toBe('player');
      expect(hit.target).toBe('opponent');
      expect(hit.hand).toBe(cue.hand);
      expect(hit.kind).toBe(cue.kind);
      expect(hit.scoreGain).toBe(RHYTHM_PERFECT_SCORE);
      expect(hit.damage).toBe(0);

      const mid = modeDataOf(engine, 'rhythm');
      expect(mid.lastResult?.rating).toBe('perfect');
      expect(mid.lastResult?.hand).toBe(cue.hand);
      expect(mid.lastResult?.kind).toBe(cue.kind);
      expect(Math.abs(mid.lastResult?.deltaMs ?? 999)).toBeLessThanOrEqual(RHYTHM_PERFECT_MS);
    }

    const tail = advanceUntil(engine, (evs) => evs.some((e) => e.type === 'fightEnd'), RHYTHM_DURATION_MS);
    expect(expectEvent(tail, 'timeUp').atMs).toBeCloseTo(RHYTHM_DURATION_MS, 5);
    const end = expectEvent(tail, 'fightEnd');
    expect(end).toMatchObject({ outcome: 'win', winner: 'player', reason: 'timeUp' });

    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('finished');
    expect(snap.elapsedMs).toBeCloseTo(RHYTHM_DURATION_MS, 5);
    expect(snap.timeLeftMs).toBe(0);
    expect(snap.playerScore).toBe(14 * RHYTHM_PERFECT_SCORE);
    expect(snap.stats).toMatchObject({ punchesThrown: 14, punchesLanded: 14, maxCombo: 14 });
    const data = modeDataOf(engine, 'rhythm');
    expect(data).toMatchObject({
      bpm: RHYTHM_BPM,
      perfect: 14,
      good: 0,
      miss: 0,
      streak: 14,
      maxStreak: 14,
      accuracy: 100,
      grade: 'S',
    });
    expect(data.cues.every((cue) => cue.state === 'hit' && cue.rating === 'perfect')).toBe(true);

    const record = buildModeRecord(snap, 'camera', 1_700_000_000_000);
    if (!record) throw new Error('expected rhythm record');
    expect(record.mode).toBe('rhythm');
    expect(record.outcome).toBe('win');
    expect(record.stats.maxCombo).toBe(14);
    expect(record.stats.extras).toEqual({
      rhythmAccuracy: 100,
      perfect: 14,
      good: 0,
      miss: 0,
      bpm: RHYTHM_BPM,
    });
    const view = buildModeResultView(record);
    expect(view.eyebrow).toBe('RHYTHM RESULT · 节奏结算');
    expect(view.word).toBe('RHYTHM STAR');
    expect(view.title).toBe('节奏大师 · WIN');
    expect(view.reason).toBe('准确度 100% · 评级 S');
    expect(view.statItems).toContainEqual({ label: '评级', value: 'S' });
  });

  it('提前约 150ms 出拳判定 GOOD +15；出错拳或错过拍点记 MISS 并断连击', () => {
    const engine = createModeEngine({ mode: 'rhythm', difficulty: 'rookie', seed: 3 });
    const cues = modeDataOf(engine, 'rhythm').cues;

    for (const cue of cues.slice(0, 4)) {
      const windup =
        cue.kind === 'hook' ? BOXING_RULES.hook.playerWindupMs : BOXING_RULES.punch.playerWindupMs;
      advanceToElapsed(engine, cue.timeMs - windup - SIM_STEP_MS - 150);
      expect(engine.getSnapshot().player.state).toBe('idle');
      stepOnce(engine, rhythmFrame(cue));
      advance(engine, 260);
      const data = modeDataOf(engine, 'rhythm');
      expect(data.lastResult?.rating).toBe('good');
      expect(data.lastResult?.hand).toBe(cue.hand);
      expect(data.lastResult?.kind).toBe(cue.kind);
      expect(data.lastResult?.deltaMs ?? 0).toBeLessThan(-RHYTHM_PERFECT_MS);
      expect(data.lastResult?.deltaMs ?? 0).toBeGreaterThanOrEqual(-RHYTHM_GOOD_MS);
    }

    let data = modeDataOf(engine, 'rhythm');
    expect(data).toMatchObject({ perfect: 0, good: 4, miss: 0, streak: 4, maxStreak: 4 });
    expect(engine.getSnapshot().playerScore).toBe(4 * RHYTHM_GOOD_SCORE);

    // 第 5 个提示故意出反手拳 → MISS
    const wrongCue = cues[4];
    if (!wrongCue) throw new Error('expected cue 4');
    {
      const windup =
        wrongCue.kind === 'hook' ? BOXING_RULES.hook.playerWindupMs : BOXING_RULES.punch.playerWindupMs;
      advanceToElapsed(engine, wrongCue.timeMs - windup - SIM_STEP_MS);
      stepOnce(engine, rhythmFrame({ hand: wrongCue.hand === 'left' ? 'right' : 'left', kind: wrongCue.kind }));
      advance(engine, 200);
      data = modeDataOf(engine, 'rhythm');
      expect(data).toMatchObject({
        perfect: 0,
        good: 4,
        miss: 1,
        streak: 0,
        maxStreak: 4,
        lastResult: { rating: 'miss', hand: wrongCue.hand, kind: wrongCue.kind },
      });
      expect(data.cues[4]?.state).toBe('miss');
      expect(data.cues[4]?.rating).toBe('miss');
      expect(engine.getSnapshot().stats.punchesThrown).toBe(5);
      expect(engine.getSnapshot().stats.punchesLanded).toBe(4);
    }

    // 其余拍点全部错过
    const tail = advanceUntil(engine, (evs) => evs.some((e) => e.type === 'fightEnd'), RHYTHM_DURATION_MS);
    const end = expectEvent(tail, 'fightEnd');
    expect(end).toMatchObject({ outcome: 'lose', winner: 'opponent', reason: 'timeUp' });

    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('finished');
    expect(snap.outcome).toBe('lose');
    expect(snap.finishReason).toBe('timeUp');
    expect(snap.playerScore).toBe(4 * RHYTHM_GOOD_SCORE);
    expect(snap.stats).toMatchObject({ punchesThrown: 5, punchesLanded: 4, maxCombo: 4 });
    data = modeDataOf(engine, 'rhythm');
    expect(data).toMatchObject({ perfect: 0, good: 4, miss: 10, streak: 0, maxStreak: 4, accuracy: 14.3, grade: 'D' });
    expect(data.cues.filter((cue) => cue.state === 'miss')).toHaveLength(10);
    expect(data.cues.filter((cue) => cue.state === 'pending')).toHaveLength(0);

    const record = buildModeRecord(snap, 'camera', 1_700_000_000_000);
    if (!record) throw new Error('expected rhythm record');
    expect(record.mode).toBe('rhythm');
    expect(record.outcome).toBe('lose');
    expect(record.stats.punchesThrown).toBe(5);
    expect(record.stats.punchesLanded).toBe(4);
    expect(record.stats.extras).toEqual({
      rhythmAccuracy: 14.3,
      perfect: 0,
      good: 4,
      miss: 10,
      bpm: RHYTHM_BPM,
    });

    const view = buildModeResultView(record);
    expect(view.word).toBe('OFF BEAT');
    expect(view.title).toBe('节奏迷失 · LOSE');
    expect(view.reason).toBe('准确度 14.3% · 评级 D');
    expect(view.statItems).toContainEqual({ label: '评级', value: 'D' });
    expect(view.statItems).toContainEqual({ label: '准确度', value: '14.3%' });
    expect(view.statItems).toContainEqual({ label: 'MISS', value: '10' });
  });

  it('准确度 ≥35 且 <60 判定平局 DRAW', () => {
    const engine = createModeEngine({ mode: 'rhythm', difficulty: 'rookie', seed: 3 });
    const cues = modeDataOf(engine, 'rhythm').cues;

    for (const cue of cues.slice(0, 5)) {
      const windup =
        cue.kind === 'hook' ? BOXING_RULES.hook.playerWindupMs : BOXING_RULES.punch.playerWindupMs;
      advanceToElapsed(engine, cue.timeMs - windup - SIM_STEP_MS);
      stepOnce(engine, rhythmFrame(cue));
      advance(engine, 200);
    }

    const tail = advanceUntil(engine, (evs) => evs.some((e) => e.type === 'fightEnd'), RHYTHM_DURATION_MS);
    const end = expectEvent(tail, 'fightEnd');
    expect(end).toMatchObject({ outcome: 'draw', winner: null, reason: 'timeUp' });

    const snap = engine.getSnapshot();
    expect(snap.outcome).toBe('draw');
    expect(snap.playerScore).toBe(5 * RHYTHM_PERFECT_SCORE);
    const data = modeDataOf(engine, 'rhythm');
    expect(data).toMatchObject({ perfect: 5, good: 0, miss: 9, accuracy: 35.7, grade: 'D' });

    const record = buildModeRecord(snap, 'keyboard', 1_700_000_000_000);
    if (!record) throw new Error('expected rhythm record');
    expect(record.mode).toBe('rhythm');
    expect(record.outcome).toBe('draw');
    expect(record.assist).toBe(true);
    const view = buildModeResultView(record);
    expect(view.word).toBe('STEADY BEAT');
    expect(view.title).toBe('节拍稳住 · DRAW');
    expect(view.outcome).toBe('draw');
  });
});

// ---------------------------------------------------------------- 统一记录 / 结果视图

describe('buildModeRecord / buildModeResultView 统一结果', () => {
  it('未结束的对局不生成记录', () => {
    const engine = createModeEngine({ mode: 'training', difficulty: 'rookie', seed: 1 });
    expect(buildModeRecord(engine.getSnapshot(), 'camera')).toBeNull();
    advance(engine, 100);
    expect(buildModeRecord(engine.getSnapshot(), 'camera')).toBeNull();
  });

  it('modeOpponentName 按模式返回目标 / 教练名称', () => {
    expect(modeOpponentName('training', 'rookie')).toBe(BAG_NAME);
    expect(modeOpponentName('combo', 'rookie')).toBe(COACH_NAME);
    expect(modeOpponentName('rhythm', 'rookie')).toBe(RHYTHM_COACH_NAME);
    expect(modeOpponentName('classic', 'champion')).toBe(DIFFICULTY_PROFILES.champion.opponentName);
    expect(modeOpponentName('defense', 'rookie')).toBe(DIFFICULTY_PROFILES.rookie.opponentName);
    expect(modeOpponentName('survival', 'rookie')).toBe(DIFFICULTY_PROFILES.rookie.opponentName);
    expect([BAG_NAME, COACH_NAME, RHYTHM_COACH_NAME]).toEqual(['HEAVY BAG', 'COMBO COACH', 'RHYTHM COACH']);
  });

  it('经典对战引擎可完整打完一局，并回退为经典记录与经典结果文案', () => {
    const engine = createModeEngine({ mode: 'classic', difficulty: 'rookie', seed: 21 });
    const events = advanceUntil(
      engine,
      (_evs, snap) => snap.phase === 'finished',
      BOXING_RULES.roundDurationMs + 200,
      (snap) => (snap.player.state === 'idle' ? straight('left') : EMPTY),
    );
    const end = expectEvent(events, 'fightEnd');
    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('finished');
    expect(snap.mode).toBe('classic');
    expect(snap.outcome).toBe(end.outcome);

    const record = buildModeRecord(snap, 'camera', 1_700_000_000_000);
    if (!record) throw new Error('expected classic record');
    expect(record.mode).toBe('classic');
    expect(record.outcome).toBe(end.outcome);
    expect(record.finishReason).toBe(end.reason);
    expect(record.stats.extras).toBeUndefined();
    expect(record.stats.punchesThrown).toBe(snap.stats.punchesThrown);

    const view = buildModeResultView(record);
    expect(view.eyebrow).toBe('FIGHT RESULT · 对战结算');
    expect(view.reason).toBe(end.reason === 'ko' ? 'KO 终结' : '时间到 · 点数判定');
    expect(view.word).toBe(
      end.outcome === 'win' ? 'VICTORY' : end.outcome === 'lose' ? 'DEFEAT' : 'DRAW',
    );
    expect(view.statItems.map((item) => item.label)).toEqual([
      '出拳次数',
      '命中次数',
      '命中率',
      '格挡成功',
      '闪避成功',
      '最大连击',
      '造成伤害',
      '承受伤害',
    ]);
  });

  it('缺少 mode 字段的旧快照按 classic 处理，不让残留模式数据污染经典记录', () => {
    const engine = createModeEngine({ mode: 'training', difficulty: 'rookie', seed: 1 });
    advance(engine, TRAINING_DURATION_MS + 50);
    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('finished');
    const legacy: FightSnapshot = { ...snap, mode: undefined, modeData: undefined };
    const record = buildModeRecord(legacy, 'keyboard', 1_700_000_000_000);
    if (!record) throw new Error('expected fallback record');
    expect(record.mode).toBe('classic');
    expect(record.assist).toBe(true);
    expect(record.stats.extras).toBeUndefined();
  });
});
