import { describe, expect, it } from 'vitest';
import { FightEngine } from '../../src/game/core/FightEngine';
import { SIM_STEP_MS } from '../../src/game/core/rules';
import type { GameEvent, GuardLevel } from '../../src/game/core/types';
import { CameraInputSource, type CameraSourceOptions } from '../../src/game/input/CameraInputSource';
import { InputRouter } from '../../src/game/input/InputRouter';
import { BoxerActor } from '../../src/game/modes/boxer';
import { ActionRecognizer } from '../../src/vision/ActionRecognizer';
import type { ActionEvent, ActionEventType } from '../../src/vision/types';
import { EMPTY, expectEvent, punch } from './helpers';
import { buildPose, FIXTURE_ASPECT, type PoseOptions } from './visionFixtures';

let actionEventSeq = 0;

function actionEvent(
  type: ActionEventType,
  timestamp: number,
  overrides: Partial<ActionEvent> = {},
): ActionEvent {
  actionEventSeq += 1;
  const side =
    type === 'PUNCH_LEFT' || type === 'DODGE_LEFT' || type === 'HOOK_LEFT'
      ? 'left'
      : type === 'PUNCH_RIGHT' || type === 'DODGE_RIGHT' || type === 'HOOK_RIGHT'
        ? 'right'
        : null;
  return {
    id: overrides.id ?? `test-${actionEventSeq}`,
    type,
    timestamp,
    confidence: 0.92,
    side,
    metrics: { speed: 0, extension: 0, amplitude: 0, displacement: 0, visibility: 1 },
    ...overrides,
  };
}

function makeCamera(overrides: Partial<CameraSourceOptions> = {}) {
  let now = 0;
  let guard: GuardLevel = 'none';
  const source = new CameraInputSource({
    now: () => now,
    guardProvider: () => guard,
    ...overrides,
  });
  return {
    source,
    setNow: (value: number) => {
      now = value;
    },
    setGuard: (value: GuardLevel) => {
      guard = value;
    },
  };
}

describe('CameraInputSource 事件映射与去抖', () => {
  it('视觉事件映射为同构 InputFrame，且 poll 后清空', () => {
    const { source } = makeCamera();
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 0))).toBe(true);
    expect(source.ingestEvent(actionEvent('PUNCH_RIGHT', 0))).toBe(true);
    expect(source.ingestEvent(actionEvent('DODGE_LEFT', 0))).toBe(true);

    const frame = source.poll();
    expect(frame.punches).toEqual(['left', 'right']);
    expect(frame.hooks).toEqual([]);
    expect(frame.dodge).toBe('left');
    expect(frame.guard).toBe('none');

    const empty = source.poll();
    expect(empty).toEqual({ punches: [], hooks: [], dodge: null, guard: 'none' });

    expect(source.ingestEvent(actionEvent('DODGE_RIGHT', 10))).toBe(false);
    source.reset();
    expect(source.ingestEvent(actionEvent('DODGE_RIGHT', 10))).toBe(true);
    expect(source.poll().dodge).toBe('right');
  });

  it('同一只手冷却内重复事件被丢弃，左右手独立冷却', () => {
    const { source } = makeCamera({ punchCooldownMs: 320 });
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 0))).toBe(true);
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 120))).toBe(false);
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 319))).toBe(false);
    expect(source.poll().punches).toEqual(['left']);

    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 320))).toBe(true);
    expect(source.ingestEvent(actionEvent('PUNCH_RIGHT', 320))).toBe(true);
    expect(source.poll().punches).toEqual(['left', 'right']);

    // 单帧抖动：同毫秒再来一次同手事件不会重复触发
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 640))).toBe(true);
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 640))).toBe(false);
    expect(source.poll().punches).toEqual(['left']);
  });

  it('待消费队列最多缓存 2 拳，多余事件丢弃', () => {
    const { source } = makeCamera({ punchCooldownMs: 100 });
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 0))).toBe(true);
    expect(source.ingestEvent(actionEvent('PUNCH_RIGHT', 0))).toBe(true);
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 200))).toBe(false);
    expect(source.ingestEvent(actionEvent('PUNCH_RIGHT', 200))).toBe(false);
    expect(source.poll().punches).toEqual(['left', 'right']);
  });

  it('乱序 / 过期时间戳的事件被拒绝，相同时间戳允许', () => {
    const { source } = makeCamera();
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 1000))).toBe(true);
    expect(source.ingestEvent(actionEvent('PUNCH_RIGHT', 900))).toBe(false);
    expect(source.ingestEvent(actionEvent('PUNCH_RIGHT', 1000))).toBe(true);
    expect(source.poll().punches).toEqual(['left', 'right']);
  });

  it('闪避单槽缓存并有独立冷却', () => {
    const { source } = makeCamera({ dodgeCooldownMs: 420 });
    expect(source.ingestEvent(actionEvent('DODGE_LEFT', 0))).toBe(true);
    expect(source.ingestEvent(actionEvent('DODGE_RIGHT', 100))).toBe(false);
    expect(source.poll().dodge).toBe('left');
    // 未消费前第二条闪避也被丢弃
    expect(source.ingestEvent(actionEvent('DODGE_RIGHT', 420))).toBe(true);
    expect(source.ingestEvent(actionEvent('DODGE_LEFT', 420))).toBe(false);
    expect(source.poll().dodge).toBe('right');
  });

  it('禁用后忽略新事件并清空缓存，重新启用后恢复', () => {
    const { source } = makeCamera();
    source.ingestEvent(actionEvent('PUNCH_LEFT', 0));
    source.setEnabled(false);
    expect(source.poll()).toEqual({ punches: [], hooks: [], dodge: null, guard: 'none' });
    expect(source.ingestEvent(actionEvent('PUNCH_RIGHT', 500))).toBe(false);
    expect(source.poll().punches).toEqual([]);

    source.setEnabled(true);
    // 暂停期间的冷却不会被启用后的事件误触发（仍按事件时间戳判断）
    expect(source.ingestEvent(actionEvent('PUNCH_RIGHT', 600))).toBe(true);
    expect(source.poll().punches).toEqual(['right']);
  });

  it('dispose 后不再接受事件，也不抛错', () => {
    const { source } = makeCamera();
    source.dispose();
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 0))).toBe(false);
    expect(source.poll()).toEqual({ punches: [], hooks: [], dodge: null, guard: 'none' });
    expect(() => source.dispose()).not.toThrow();
  });

  it('HOOK_LEFT / HOOK_RIGHT 映射为勾拳输入并与直拳共享同手冷却', () => {
    const { source } = makeCamera({ punchCooldownMs: 320 });
    expect(source.ingestEvent(actionEvent('HOOK_LEFT', 0))).toBe(true);
    // 同一只手冷却内直拳或勾拳都被丢弃
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 120))).toBe(false);
    expect(source.ingestEvent(actionEvent('HOOK_LEFT', 319))).toBe(false);
    // 另一只手独立冷却，可同时打出勾拳（同一时间戳，时间戳不倒退）
    expect(source.ingestEvent(actionEvent('HOOK_RIGHT', 319))).toBe(true);
    let frame = source.poll();
    expect(frame.hooks).toEqual(['left', 'right']);
    expect(frame.punches).toEqual([]);

    // 冷却结束后同一只手可以出直拳，队列分开
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 320))).toBe(true);
    expect(source.ingestEvent(actionEvent('HOOK_LEFT', 320))).toBe(false);
    frame = source.poll();
    expect(frame.punches).toEqual(['left']);
    expect(frame.hooks).toEqual([]);
  });

  it('勾拳与直拳各自队列上限为 2，禁用时一并清空', () => {
    const { source } = makeCamera({ punchCooldownMs: 10 });
    expect(source.ingestEvent(actionEvent('HOOK_LEFT', 0))).toBe(true);
    expect(source.ingestEvent(actionEvent('HOOK_RIGHT', 0))).toBe(true);
    expect(source.ingestEvent(actionEvent('HOOK_LEFT', 100))).toBe(false);
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 200))).toBe(true);
    expect(source.ingestEvent(actionEvent('PUNCH_RIGHT', 200))).toBe(true);
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 300))).toBe(false);
    const frame = source.poll();
    expect(frame.hooks).toEqual(['left', 'right']);
    expect(frame.punches).toEqual(['left', 'right']);

    source.ingestEvent(actionEvent('HOOK_LEFT', 1000));
    source.setEnabled(false);
    expect(source.poll()).toEqual({ punches: [], hooks: [], dodge: null, guard: 'none' });
  });
});

describe('CameraInputSource 格挡状态', () => {
  it('没有 guardProvider 时仅依赖 GUARD 事件锁存完整格挡', () => {
    const { source, setNow } = makeCamera({ guardLatchMs: 260 });
    setNow(1000);
    expect(source.poll().guard).toBe('none');

    expect(source.ingestEvent(actionEvent('GUARD', 1000))).toBe(true);
    setNow(1050);
    expect(source.poll().guard).toBe('full');
    setNow(1259);
    expect(source.poll().guard).toBe('full');
    setNow(1260);
    expect(source.poll().guard).toBe('none');

    // 新的 GUARD 事件刷新锁存窗口
    expect(source.ingestEvent(actionEvent('GUARD', 2000))).toBe(true);
    expect(source.ingestEvent(actionEvent('GUARD', 2100))).toBe(true);
    setNow(2350);
    expect(source.poll().guard).toBe('full');
    setNow(2400);
    expect(source.poll().guard).toBe('none');
  });

  it('实时 guardLevel：单手半格挡、双手完整格挡直通', () => {
    const { source, setGuard } = makeCamera({ guardReleaseGraceMs: 0 });
    expect(source.poll().guard).toBe('none');
    setGuard('half');
    expect(source.poll().guard).toBe('half');
    setGuard('full');
    expect(source.poll().guard).toBe('full');
    setGuard('none');
    expect(source.poll().guard).toBe('none');
  });

  it('单帧识别波动不会让防御闪烁：释放宽限内保持原格挡等级', () => {
    const { source, setGuard, setNow } = makeCamera({ guardReleaseGraceMs: 160 });
    setNow(1000);
    setGuard('full');
    expect(source.poll().guard).toBe('full');

    // 单帧掉到 none：宽限内仍视为完整格挡
    setNow(1050);
    setGuard('none');
    expect(source.poll().guard).toBe('full');

    // 紧接着恢复 full，保持计时刷新
    setNow(1080);
    setGuard('full');
    expect(source.poll().guard).toBe('full');

    setNow(1100);
    setGuard('none');
    expect(source.poll().guard).toBe('full');
    setNow(1240);
    expect(source.poll().guard).toBe('full');

    // 宽限耗尽后才真正放开
    setNow(1241);
    expect(source.poll().guard).toBe('none');
  });

  it('GUARD 事件锁存可以把半格挡临时提升为完整格挡，实时等级下降时降级', () => {
    const { source, setGuard, setNow } = makeCamera({
      guardLatchMs: 300,
      guardReleaseGraceMs: 0,
    });
    setNow(1000);
    setGuard('half');
    expect(source.poll().guard).toBe('half');

    source.ingestEvent(actionEvent('GUARD', 1000));
    setNow(1100);
    expect(source.poll().guard).toBe('full');

    setNow(1300);
    expect(source.poll().guard).toBe('half');

    setNow(1350);
    setGuard('none');
    expect(source.poll().guard).toBe('none');
  });
});

describe('CameraInputSource 接入输入路由与战斗引擎', () => {
  it('InputRouter.setEnabled 同步开关所有输入源（含视觉源）', () => {
    const router = new InputRouter('keyboard');
    const cam = makeCamera();
    router.register(cam.source);
    expect(router.setMode('camera')).toBe(true);

    cam.source.ingestEvent(actionEvent('PUNCH_LEFT', 0));
    router.setEnabled(false);
    expect(cam.source.ingestEvent(actionEvent('PUNCH_RIGHT', 500))).toBe(false);
    expect(router.poll()).toEqual({ punches: [], hooks: [], dodge: null, guard: 'none' });

    router.setEnabled(true);
    expect(cam.source.ingestEvent(actionEvent('PUNCH_RIGHT', 600))).toBe(true);
    expect(router.poll().punches).toEqual(['right']);
    router.dispose();
  });

  it('视觉出拳事件驱动引擎命中，同手抖动重复事件不会二次出拳', () => {
    const router = new InputRouter('keyboard');
    const cam = makeCamera();
    router.register(cam.source);
    expect(router.setMode('camera')).toBe(true);

    const engine = new FightEngine({ difficulty: 'rookie' });
    expect(cam.source.ingestEvent(actionEvent('PUNCH_LEFT', 0))).toBe(true);
    expect(cam.source.ingestEvent(actionEvent('PUNCH_LEFT', 33))).toBe(false);
    expect(cam.source.ingestEvent(actionEvent('PUNCH_LEFT', 66))).toBe(false);

    const events: GameEvent[] = [];
    for (let i = 0; i < 24; i += 1) {
      cam.setNow(engine.getSnapshot().elapsedMs);
      const result = engine.step({ player: router.poll(), opponent: EMPTY }, SIM_STEP_MS);
      events.push(...result.events);
    }

    const starts = events.filter((event) => event.type === 'punchStart');
    expect(starts).toHaveLength(1);
    const hit = expectEvent(events, 'hit');
    expect(hit.by).toBe('player');
    expect(hit.target).toBe('opponent');
    expect(hit.hand).toBe('left');
    expect(hit.hpAfter).toBe(90);
    expect(engine.getSnapshot().opponent.hp).toBe(90);
    expect(engine.getSnapshot().player.score).toBe(10);
    // 出拳进入收招后回到待机，状态机防止同一拳重复结算
    expect(engine.getSnapshot().player.state).toBe('idle');
  });

  it('视觉勾拳事件驱动引擎：伤害 13、前摇 100ms、事件与快照带 hook 类型', () => {
    const router = new InputRouter('keyboard');
    const cam = makeCamera({ punchCooldownMs: 320 });
    router.register(cam.source);
    expect(router.setMode('camera')).toBe(true);

    const engine = new FightEngine({ difficulty: 'rookie' });
    expect(cam.source.ingestEvent(actionEvent('HOOK_LEFT', 0))).toBe(true);
    expect(cam.source.ingestEvent(actionEvent('HOOK_LEFT', 33))).toBe(false);
    expect(cam.source.ingestEvent(actionEvent('HOOK_LEFT', 66))).toBe(false);

    const events: GameEvent[] = [];
    for (let i = 0; i < 24; i += 1) {
      cam.setNow(engine.getSnapshot().elapsedMs);
      const result = engine.step({ player: router.poll(), opponent: EMPTY }, SIM_STEP_MS);
      events.push(...result.events);
    }

    const starts = events.filter((event) => event.type === 'punchStart');
    expect(starts).toHaveLength(1);
    expect(starts[0]?.kind).toBe('hook');
    const hit = expectEvent(events, 'hit');
    expect(hit.kind).toBe('hook');
    expect(hit.hand).toBe('left');
    expect(hit.damage).toBe(13);
    expect(hit.hpAfter).toBe(87);
    expect(engine.getSnapshot().opponent.hp).toBe(87);
    expect(engine.getSnapshot().player.score).toBe(10);
    expect(engine.getSnapshot().player.state).toBe('idle');
  });

  it('直拳与勾拳事件交替可形成连击，勾拳享受连击加成', () => {
    const router = new InputRouter('keyboard');
    const cam = makeCamera({ punchCooldownMs: 320 });
    router.register(cam.source);
    router.setMode('camera');

    const engine = new FightEngine({ difficulty: 'rookie' });
    const events: GameEvent[] = [];
    let stepMs = 0;
    const feed = (ms: number) => {
      const steps = Math.round(ms / (1000 / 60));
      for (let i = 0; i < steps; i += 1) {
        const frame = engine.step({ player: router.poll(), opponent: EMPTY }, SIM_STEP_MS);
        events.push(...frame.events);
        stepMs += SIM_STEP_MS;
        cam.setNow(stepMs);
      }
    };

    cam.source.ingestEvent(actionEvent('HOOK_LEFT', 0));
    feed(360);
    cam.source.ingestEvent(actionEvent('HOOK_RIGHT', stepMs));
    feed(360);

    const hits = events.filter((event) => event.type === 'hit');
    expect(hits).toHaveLength(2);
    expect(hits[0]?.kind).toBe('hook');
    expect(hits[0]?.comboHits).toBe(1);
    expect(hits[0]?.damage).toBe(13);
    expect(hits[1]?.kind).toBe('hook');
    expect(hits[1]?.hand).toBe('right');
    expect(hits[1]?.comboHits).toBe(2);
    expect(hits[1]?.damage).toBeGreaterThan(13);
    expect(engine.getSnapshot().opponent.hp).toBeCloseTo(100 - hits[0]!.damage - hits[1]!.damage, 5);
  });

  it('同一帧同时收到直拳与勾拳时勾拳优先（hooks 优先于 punches）', () => {
    const router = new InputRouter('keyboard');
    const cam = makeCamera({ punchCooldownMs: 100 });
    router.register(cam.source);
    router.setMode('camera');
    cam.source.ingestEvent(actionEvent('PUNCH_LEFT', 0));
    expect(cam.source.ingestEvent(actionEvent('HOOK_RIGHT', 0))).toBe(true);

    const engine = new FightEngine({ difficulty: 'rookie' });
    const events: GameEvent[] = [];
    for (let i = 0; i < 24; i += 1) {
      cam.setNow(engine.getSnapshot().elapsedMs);
      const result = engine.step({ player: router.poll(), opponent: EMPTY }, SIM_STEP_MS);
      events.push(...result.events);
    }
    const starts = events.filter((event) => event.type === 'punchStart');
    expect(starts).toHaveLength(1);
    expect(starts[0]?.kind).toBe('hook');
    expect(starts[0]?.hand).toBe('right');
    const hit = expectEvent(events, 'hit');
    expect(hit.kind).toBe('hook');
    expect(hit.hand).toBe('right');
    expect(engine.getSnapshot().player.score).toBe(10);
  });

  it('视觉冷却结束后的另一只手出拳可以接上连击', () => {
    const router = new InputRouter('keyboard');
    const cam = makeCamera({ punchCooldownMs: 320 });
    router.register(cam.source);
    router.setMode('camera');

    const engine = new FightEngine({ difficulty: 'rookie' });
    const events: GameEvent[] = [];
    let stepMs = 0;
    const feed = (ms: number) => {
      const steps = Math.round(ms / (1000 / 60));
      for (let i = 0; i < steps; i += 1) {
        const frame = engine.step({ player: router.poll(), opponent: EMPTY }, SIM_STEP_MS);
        events.push(...frame.events);
        stepMs += SIM_STEP_MS;
        cam.setNow(stepMs);
      }
    };

    cam.source.ingestEvent(actionEvent('PUNCH_LEFT', 0));
    feed(340);
    cam.source.ingestEvent(actionEvent('PUNCH_RIGHT', stepMs));
    feed(340);

    const hits = events.filter((event) => event.type === 'hit');
    expect(hits).toHaveLength(2);
    expect(hits[0]?.comboHits).toBe(1);
    expect(hits[1]?.hand).toBe('right');
    expect(hits[1]?.comboHits).toBe(2);
    expect(engine.getSnapshot().opponent.hp).toBeLessThan(80);
  });

  it('持续完整格挡能挡下对手攻击并获得奖励分', () => {
    const router = new InputRouter('keyboard');
    const cam = makeCamera({ guardReleaseGraceMs: 0 });
    router.register(cam.source);
    router.setMode('camera');
    cam.setGuard('full');

    const engine = new FightEngine({ difficulty: 'rookie' });
    const events: GameEvent[] = [];
    for (let i = 0; i < 40; i += 1) {
      cam.setNow(engine.getSnapshot().elapsedMs);
      const result = engine.step(
        { player: router.poll(), opponent: i === 0 ? punch('left') : EMPTY },
        SIM_STEP_MS,
      );
      events.push(...result.events);
    }

    const block = expectEvent(events, 'block');
    expect(block.by).toBe('opponent');
    expect(block.target).toBe('player');
    expect(block.guard).toBe('full');
    expect(block.guardBroken).toBe(false);
    expect(block.scoreGain).toBe(3);
    expect(engine.getSnapshot().player.score).toBeGreaterThanOrEqual(3);
    expect(engine.getSnapshot().player.hp).toBeLessThan(100);
    expect(engine.getSnapshot().player.hp).toBeGreaterThan(95);
  });

  it('单帧丢失人体 → guardProvider 掉到 none，宽限后放开防御', () => {
    const router = new InputRouter('keyboard');
    const cam = makeCamera({ guardReleaseGraceMs: 160 });
    router.register(cam.source);
    router.setMode('camera');

    // 先保持完整格挡，在中途模拟一帧丢失
    cam.setGuard('full');
    cam.setNow(0);
    expect(router.poll().guard).toBe('full');
    cam.setGuard('none');
    cam.setNow(80);
    expect(router.poll().guard).toBe('full');
    cam.setNow(170);
    expect(router.poll().guard).toBe('none');
  });

  it('视觉闪避事件让玩家进入闪避并在无敌窗口内躲开对手攻击得分', () => {
    const router = new InputRouter('keyboard');
    const cam = makeCamera();
    router.register(cam.source);
    router.setMode('camera');

    const engine = new FightEngine({ difficulty: 'rookie' });
    const events: GameEvent[] = [];
    let dodgeSent = false;
    for (let i = 0; i < 60; i += 1) {
      const elapsed = engine.getSnapshot().elapsedMs;
      // 对手第 0ms 出拳（ROOKIE 前摇 620ms）；玩家在 550ms 后收到视觉 DODGE_LEFT 事件
      if (!dodgeSent && elapsed >= 550) {
        cam.setNow(elapsed);
        expect(cam.source.ingestEvent(actionEvent('DODGE_LEFT', elapsed))).toBe(true);
        dodgeSent = true;
      }
      const result = engine.step(
        { player: router.poll(), opponent: i === 0 ? punch('left') : EMPTY },
        SIM_STEP_MS,
      );
      events.push(...result.events);
    }

    expect(dodgeSent).toBe(true);
    const dodgeEvent = expectEvent(events, 'dodge');
    expect(dodgeEvent.by).toBe('player');
    expect(dodgeEvent.direction).toBe('left');
    expect(dodgeEvent.scoreGain).toBe(8);
    expect(engine.getSnapshot().player.hp).toBe(100);
    expect(engine.getSnapshot().player.score).toBeGreaterThanOrEqual(8);
  });
});

describe('动作 ID 去重与传递', () => {
  it('同一动作 ID 重复投递只兑换一次输入（即使冷却已过、时间戳不同）', () => {
    const { source } = makeCamera({ punchCooldownMs: 100 });
    const ev = actionEvent('PUNCH_LEFT', 1000, { id: 'act-x-1' });
    expect(source.ingestEvent(ev)).toBe(true);
    expect(source.poll().punches).toEqual(['left']);
    expect(source.ingestEvent({ ...ev, timestamp: 2000 })).toBe(false);
    expect(source.poll().punches).toEqual([]);
    // 新 ID 的同手事件在冷却结束后正常生效
    expect(source.ingestEvent(actionEvent('PUNCH_LEFT', 2100, { id: 'act-x-2' }))).toBe(true);
    expect(source.poll().punches).toEqual(['left']);
  });

  it('strikeIds 随 InputFrame 进入引擎，punchStart 事件与攻击快照携带 actionId', () => {
    const router = new InputRouter('keyboard');
    const cam = makeCamera();
    router.register(cam.source);
    router.setMode('camera');

    expect(cam.source.ingestEvent(actionEvent('PUNCH_LEFT', 0, { id: 'act-a-1' }))).toBe(true);
    expect(cam.source.ingestEvent(actionEvent('HOOK_RIGHT', 0, { id: 'act-a-2' }))).toBe(true);

    const engine = new FightEngine({ difficulty: 'rookie' });
    const result = engine.step({ player: router.poll(), opponent: EMPTY }, SIM_STEP_MS);
    const start = result.events.find((event) => event.type === 'punchStart');
    expect(start).toBeDefined();
    // 同一帧直拳与勾拳同时到达时勾拳优先 → 携带右勾拳事件 ID
    expect(start?.kind).toBe('hook');
    expect(start?.hand).toBe('right');
    expect(start?.actionId).toBe('act-a-2');
    expect(engine.getSnapshot().player.attack?.actionId).toBe('act-a-2');
  });

  it('BoxerActor：带 strikeIds 的输入帧启动攻击后，AttackStarted / AttackState / 快照均携带 actionId', () => {
    const actor = new BoxerActor({ id: 'player', name: '玩家' });
    const started = actor.applyInput(
      { punches: ['left'], hooks: [], dodge: null, guard: 'none', strikeIds: { left: 'act-b-1' } },
      0,
    );
    expect(started?.actionId).toBe('act-b-1');
    expect(actor.attack?.actionId).toBe('act-b-1');
    expect(actor.snapshot(0).attack?.actionId).toBe('act-b-1');

    // 键盘式输入（无 strikeIds）不携带 actionId
    actor.cleanup();
    actor.state = 'idle';
    actor.attack = null;
    const plain = actor.applyInput(
      { punches: ['right'], hooks: [], dodge: null, guard: 'none' },
      1000,
    );
    expect(plain?.actionId).toBeUndefined();
    expect(actor.snapshot(1000).attack).not.toHaveProperty('actionId');
  });

  it('识别器为每次出拳生成唯一动作 ID（reset 后不复用）', () => {
    const rec = new ActionRecognizer({}, FIXTURE_ASPECT);
    let t = 0;
    const ids: string[] = [];
    const step = (opts: PoseOptions) => {
      t += 1000 / 60;
      const pose = buildPose(opts);
      const events = rec.process(pose.landmarks, pose.worldLandmarks, t);
      for (const ev of events ?? []) {
        if (
          ev.type === 'PUNCH_LEFT' ||
          ev.type === 'PUNCH_RIGHT' ||
          ev.type === 'HOOK_LEFT' ||
          ev.type === 'HOOK_RIGHT'
        ) {
          ids.push(ev.id);
        }
      }
    };
    const runStraight = (side: 'left' | 'right') => {
      for (let i = 0; i < 12; i += 1) step({});
      for (let i = 1; i <= 10; i += 1) {
        const k = i / 10;
        step(side === 'left' ? { leftPunch: k } : { rightPunch: k });
      }
      for (let i = 0; i < 6; i += 1) step(side === 'left' ? { leftPunch: 1 } : { rightPunch: 1 });
      for (let i = 1; i <= 10; i += 1) {
        const k = 1 - i / 10;
        step(side === 'left' ? { leftPunch: k } : { rightPunch: k });
      }
      for (let i = 0; i < 60; i += 1) step({});
    };
    runStraight('left');
    const firstCount = ids.length;
    expect(firstCount).toBeGreaterThanOrEqual(1);
    rec.reset(false);
    runStraight('left');
    expect(ids.length).toBeGreaterThan(firstCount);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id.length).toBeGreaterThan(0);
  });
});
