import { describe, expect, it } from 'vitest';
import { FightEngine } from '../../src/game/core/FightEngine';
import { BOXING_RULES, SIM_STEP_MS } from '../../src/game/core/rules';
import { buildFightRecord } from '../../src/game/core/stats';
import {
  EMPTY,
  advance,
  advanceOne,
  autoPuncher,
  dodge,
  expectEvent,
  hook,
  input,
  punch,
} from './helpers';

function newEngine(difficulty: 'rookie' | 'contender' | 'champion' = 'rookie'): FightEngine {
  return new FightEngine({ difficulty });
}

/** 出拳并在 300ms 内推进，返回事件 */
function throwPunch(engine: FightEngine, hand: 'left' | 'right', opponent = EMPTY) {
  const events = advanceOne(engine, punch(hand), opponent);
  events.push(...advance(engine, 300, () => EMPTY, () => opponent));
  return events;
}

describe('FightEngine —— 基础命中与计分', () => {
  it('左直拳命中待机对手：扣 10 HP、得 10 分并记录统计', () => {
    const engine = newEngine();
    const events = throwPunch(engine, 'left');
    const hit = expectEvent(events, 'hit');
    expect(hit.by).toBe('player');
    expect(hit.hand).toBe('left');
    expect(hit.damage).toBe(10);
    expect(hit.counter).toBe(false);
    expect(hit.comboHits).toBe(1);
    expect(hit.scoreGain).toBe(10);

    const snap = engine.getSnapshot();
    expect(snap.opponent.hp).toBe(90);
    expect(snap.playerScore).toBe(10);
    expect(snap.stats.punchesThrown).toBe(1);
    expect(snap.stats.punchesLanded).toBe(1);
    expect(snap.stats.damageDealt).toBe(10);
    expect(snap.stats.maxCombo).toBe(1);
  });

  it('命中后对手进入 220ms 受击硬直，期间按拳无效', () => {
    const engine = newEngine();
    const events = advanceOne(engine, punch('left'));
    events.push(...advance(engine, 100));
    expect(engine.getSnapshot().opponent.state).toBe('hitstun');
    // 硬直期间 AI 即使给出出拳输入也无法行动
    const before = engine.getSnapshot().stats.punchesThrown;
    advanceOne(engine, EMPTY, punch('left'));
    expect(engine.getSnapshot().stats.punchesThrown).toBe(before);
    advance(engine, 260);
    expect(engine.getSnapshot().opponent.state).toBe('idle');
  });

  it('统计命中率与 KEYBOARD ASSIST / CAMERA 分榜标记', () => {
    const engine = newEngine();
    advanceOne(engine, punch('left'));
    advance(engine, 320);
    advanceOne(engine, punch('right'));
    advance(engine, 100);
    const snap = engine.getSnapshot();
    expect(snap.stats.punchesThrown).toBe(2);
    expect(snap.stats.punchesLanded).toBe(2);

    const finished = advance(engine, BOXING_RULES.roundDurationMs);
    expect(finished.some((e) => e.type === 'fightEnd')).toBe(true);
    const finalSnap = engine.getSnapshot();
    const keyboardRecord = buildFightRecord(finalSnap, 'keyboard', 1234);
    const cameraRecord = buildFightRecord(finalSnap, 'camera', 1234);
    expect(keyboardRecord?.assist).toBe(true);
    expect(keyboardRecord?.inputMode).toBe('keyboard');
    expect(cameraRecord?.assist).toBe(false);
    expect(cameraRecord?.inputMode).toBe('camera');
    expect(keyboardRecord?.stats.accuracy).toBe(100);
  });
});

/** 勾拳并在 320ms 内推进，返回事件 */
function throwHook(engine: FightEngine, hand: 'left' | 'right', opponent = EMPTY) {
  const events = advanceOne(engine, hook(hand), opponent);
  events.push(...advance(engine, 320, () => EMPTY, () => opponent));
  return events;
}

describe('FightEngine —— 左右勾拳', () => {
  it('左勾拳命中待机对手：伤害 13、基础命中得 10 分、耗 10 体力，前摇 100ms 总时长 340ms', () => {
    const engine = newEngine();
    const first = advanceOne(engine, hook('left'));
    const start = expectEvent(first, 'punchStart');
    expect(start.by).toBe('player');
    expect(start.hand).toBe('left');
    expect(start.kind).toBe('hook');
    expect(start.windupMs).toBe(BOXING_RULES.hook.playerWindupMs);
    expect(start.totalMs).toBe(BOXING_RULES.hook.playerWindupMs + BOXING_RULES.hook.recoveryMs);
    const during = engine.getSnapshot();
    expect(during.player.state).toBe('attack');
    expect(during.player.attack?.kind).toBe('hook');
    expect(during.player.attack?.hitAtMs).toBe(BOXING_RULES.hook.playerWindupMs);
    expect(during.player.attack?.totalMs).toBe(340);
    expect(during.player.stamina).toBe(BOXING_RULES.maxStamina - BOXING_RULES.hook.staminaCost);

    const events = advance(engine, 300);
    const hit = expectEvent(events, 'hit');
    expect(hit.by).toBe('player');
    expect(hit.hand).toBe('left');
    expect(hit.kind).toBe('hook');
    expect(hit.rawDamage).toBe(13);
    expect(hit.damage).toBe(13);
    expect(hit.counter).toBe(false);
    expect(hit.comboHits).toBe(1);
    expect(hit.scoreGain).toBe(10);
    expect(hit.hpAfter).toBe(87);

    const snap = engine.getSnapshot();
    expect(snap.opponent.hp).toBe(87);
    expect(snap.playerScore).toBe(10);
    expect(snap.stats.punchesThrown).toBe(1);
    expect(snap.stats.punchesLanded).toBe(1);
    expect(snap.stats.damageDealt).toBe(13);
    expect(snap.player.stamina).toBe(90);
  });

  it('右勾拳与左勾拳对称；勾拳比直拳伤害更高、耗体力更多', () => {
    const hookEngine = newEngine();
    const hookEvents = advanceOne(hookEngine, hook('right'));
    hookEvents.push(...advance(hookEngine, 380));
    const hookHit = expectEvent(hookEvents, 'hit');
    expect(hookHit.hand).toBe('right');
    expect(hookHit.kind).toBe('hook');
    expect(hookHit.damage).toBe(13);
    expect(hookEngine.getSnapshot().opponent.hp).toBe(87);
    expect(hookEngine.getSnapshot().player.score).toBe(10);

    const straightEngine = newEngine();
    const straightEvents = advanceOne(straightEngine, punch('right'));
    straightEvents.push(...advance(straightEngine, 300));
    const straightHit = expectEvent(straightEvents, 'hit');
    expect(straightHit.kind).toBe('straight');
    expect(straightHit.damage).toBe(10);

    expect(BOXING_RULES.hook.damage).toBeGreaterThan(BOXING_RULES.punch.damage);
    expect(BOXING_RULES.hook.staminaCost).toBeGreaterThan(BOXING_RULES.punch.staminaCost);
  });

  it('勾拳命中格挡按比例结算：完整格挡 15%（13→2.0），半格挡 50%（13→6.5）', () => {
    const full = newEngine();
    const fullEvents = throwHook(full, 'left', input({ guard: 'full' }));
    const fullBlock = expectEvent(fullEvents, 'block');
    expect(fullBlock.hand).toBe('left');
    expect(fullBlock.rawDamage).toBe(13);
    expect(fullBlock.damage).toBe(2);
    expect(full.getSnapshot().opponent.hp).toBe(98);
    expect(full.getSnapshot().opponent.stamina).toBe(88);
    expect(full.getSnapshot().opponentScore).toBe(3);

    const half = newEngine();
    const halfEvents = throwHook(half, 'right', input({ guard: 'half' }));
    const halfBlock = expectEvent(halfEvents, 'block');
    expect(halfBlock.rawDamage).toBe(13);
    expect(halfBlock.damage).toBe(6.5);
    expect(half.getSnapshot().opponent.hp).toBe(93.5);
    expect(half.getSnapshot().opponent.stamina).toBe(92);
  });

  it('左右勾拳交替形成连击：第二记享受 +5% 加成，体力按 10 点扣除', () => {
    const engine = newEngine();
    const events: ReturnType<typeof advanceOne> = [];
    let next = 0;
    let hitsSeen = 0;
    const hands: Array<'left' | 'right'> = ['left', 'right', 'left'];
    for (let i = 0; i < 160 && hitsSeen < 3; i += 1) {
      const snap = engine.getSnapshot();
      const hand = snap.player.state === 'idle' && next < hands.length ? hands[next] : undefined;
      if (hand) next += 1;
      const stepEvents = advanceOne(engine, hand ? hook(hand) : EMPTY);
      events.push(...stepEvents);
      hitsSeen += stepEvents.filter((e) => e.type === 'hit').length;
    }

    const hits = events.filter((e) => e.type === 'hit');
    expect(hits).toHaveLength(3);
    expect(hits.map((h) => h.kind)).toEqual(['hook', 'hook', 'hook']);
    expect(hits.map((h) => h.comboHits)).toEqual([1, 2, 3]);
    expect(hits.map((h) => h.damage)).toEqual([13, 13.7, 14.3]);
    expect(hits.map((h) => h.hand)).toEqual(['left', 'right', 'left']);
    expect(hits.map((h) => h.scoreGain)).toEqual([10, 11, 11]);
    const snap = engine.getSnapshot();
    expect(snap.stats.maxCombo).toBe(3);
    expect(snap.stats.punchesThrown).toBe(3);
    expect(snap.player.stamina).toBe(100 - 3 * BOXING_RULES.hook.staminaCost);
  });

  it('勾拳打断对手前摇触发反击：伤害 ×1.3（13→16.9）并额外 +5 分', () => {
    const engine = newEngine('rookie');
    advanceOne(engine, EMPTY, punch('right'));
    advance(engine, 240, () => EMPTY, () => EMPTY);
    const events = advanceOne(engine, hook('left'));
    events.push(...advance(engine, 400, () => EMPTY, () => EMPTY));

    const hit = expectEvent(events, 'hit');
    expect(hit.kind).toBe('hook');
    expect(hit.counter).toBe(true);
    expect(hit.damage).toBe(16.9);
    expect(hit.scoreGain).toBe(18);
    expect(engine.getSnapshot().opponent.hp).toBe(83.1);
    expect(engine.getSnapshot().player.hp).toBe(100);
    expect(events.some((e) => e.type === 'hit' && e.by === 'opponent')).toBe(false);
  });

  it('出拳动作中缓冲的勾拳会在直拳收招后生效；同帧 hooks 优先于 punches', () => {
    const engine = newEngine();
    const first = advanceOne(engine, punch('left'));
    expect(expectEvent(first, 'punchStart').kind).toBe('straight');
    advance(engine, 180);
    expect(engine.getSnapshot().player.state).toBe('attack');
    advanceOne(engine, hook('right'));
    const later = advance(engine, 200);
    const starts = later.filter((e) => e.type === 'punchStart');
    expect(starts).toHaveLength(1);
    expect(starts[0]?.kind).toBe('hook');
    expect(starts[0]?.hand).toBe('right');
    expect(engine.getSnapshot().stats.punchesThrown).toBe(2);

    const priority = newEngine();
    const events = advanceOne(priority, input({ punches: ['left'], hooks: ['right'] }));
    const start = expectEvent(events, 'punchStart');
    expect(start.kind).toBe('hook');
    expect(start.hand).toBe('right');
    expect(priority.getSnapshot().player.stamina).toBe(
      BOXING_RULES.maxStamina - BOXING_RULES.hook.staminaCost,
    );
  });
});

describe('FightEngine —— 完整格挡 / 半格挡 / 破防', () => {
  it('完整格挡：伤害降为 15%，消耗 12 体力，防守方 +3 分', () => {
    const engine = newEngine();
    const guardFull = input({ guard: 'full' });
    const events = throwPunch(engine, 'left', guardFull);
    const block = expectEvent(events, 'block');
    expect(block.guard).toBe('full');
    expect(block.damage).toBe(1.5);
    expect(block.staminaCost).toBe(12);
    expect(block.guardBroken).toBe(false);
    expect(block.scoreGain).toBe(3);

    const snap = engine.getSnapshot();
    expect(snap.opponent.hp).toBe(98.5);
    expect(snap.opponent.stamina).toBe(88);
    expect(snap.opponentScore).toBe(3);
    expect(snap.playerScore).toBe(0);
    expect(snap.stats.punchesLanded).toBe(0);
    expect(snap.stats.blocks).toBe(0);
  });

  it('半格挡：伤害降为 50%，消耗 8 体力', () => {
    const engine = newEngine();
    const events = throwPunch(engine, 'left', input({ guard: 'half' }));
    const block = expectEvent(events, 'block');
    expect(block.guard).toBe('half');
    expect(block.damage).toBe(5);
    expect(block.staminaCost).toBe(8);
    const snap = engine.getSnapshot();
    expect(snap.opponent.hp).toBe(95);
    expect(snap.opponent.stamina).toBe(92);
    expect(snap.opponentScore).toBe(3);
  });

  it('完整格挡优于半格挡（承受伤害更低）', () => {
    const full = newEngine();
    const half = newEngine();
    throwPunch(full, 'left', input({ guard: 'full' }));
    throwPunch(half, 'left', input({ guard: 'half' }));
    const fullSnap = full.getSnapshot();
    const halfSnap = half.getSnapshot();
    expect(100 - fullSnap.opponent.hp).toBeLessThan(100 - halfSnap.opponent.hp);
    expect(fullSnap.opponent.hp).toBeGreaterThan(halfSnap.opponent.hp);
  });

  it('防守方体力耗尽后破防：眩晕 900ms、承受 50% 伤害、体力归零', () => {
    const engine = newEngine();
    const guardFull = input({ guard: 'full' });
    let index = 0;
    const hands: Array<'left' | 'right'> = [];
    for (let i = 0; i < 12; i += 1) hands.push(i % 2 === 0 ? 'left' : 'right');
    const events: ReturnType<typeof advanceOne> = [];
    let broke = false;

    for (let i = 0; i < 1200 && !broke; i += 1) {
      const snap = engine.getSnapshot();
      let playerInput = EMPTY;
      if (snap.phase === 'fighting' && snap.player.state === 'idle' && index < hands.length) {
        const hand = hands[index];
        index += 1;
        if (hand) playerInput = punch(hand);
      }
      const stepEvents = advanceOne(engine, playerInput, guardFull);
      events.push(...stepEvents);
      if (stepEvents.some((e) => e.type === 'guardBreak')) {
        broke = true;
      }
    }

    expect(broke).toBe(true);
    const guardBreak = expectEvent(events, 'guardBreak');
    expect(guardBreak.target).toBe('opponent');
    const snap = engine.getSnapshot();
    expect(snap.opponent.state).toBe('guardBroken');
    expect(snap.opponent.stamina).toBe(0);
    // 前 8 次完整格挡共削血 8×1.5=12；第 9 次格挡时体力 100-8×12=4 < 12 触发破防，伤害 = 10×0.5 = 5，总计扣 17
    expect(snap.opponent.hp).toBe(83);
    expect(snap.opponent.stateElapsedMs).toBeLessThan(60);

    // 眩晕期间维持格挡输入也无法防御，且在 900ms 后恢复待机
    advance(engine, 600, () => EMPTY, () => guardFull);
    expect(engine.getSnapshot().opponent.state).toBe('guardBroken');
    advance(engine, 400, () => EMPTY, () => guardFull);
    expect(engine.getSnapshot().opponent.state).toBe('idle');
  });
});

describe('FightEngine —— 闪避', () => {
  it('在无敌窗口内闪避成功：不掉血、+8 分并计入统计', () => {
    const engine = newEngine('rookie'); // 对手前摇 620ms
    // t=0 对手出拳
    advanceOne(engine, EMPTY, punch('left'));
    // 等待到命中前约 180ms 再闪避（dodge 0.04–0.30s 为无敌）
    advance(engine, 620 - 180, () => EMPTY, () => EMPTY);
    advanceOne(engine, dodge('left'), EMPTY);
    const events = advance(engine, 300, () => EMPTY, () => EMPTY);

    const dodgeEvent = expectEvent(events, 'dodge');
    expect(dodgeEvent.by).toBe('player');
    expect(dodgeEvent.direction).toBe('left');
    expect(dodgeEvent.scoreGain).toBe(8);

    const snap = engine.getSnapshot();
    expect(snap.player.hp).toBe(100);
    expect(snap.playerScore).toBe(8);
    expect(snap.stats.dodges).toBe(1);
    expect(snap.stats.damageTaken).toBe(0);
  });

  it('过早闪避（攻击命中时无敌窗口已结束）仍会被击中', () => {
    const engine = newEngine('rookie');
    advanceOne(engine, EMPTY, punch('left'));
    advanceOne(engine, dodge('right'), EMPTY);
    const events = advance(engine, 900, () => EMPTY, () => EMPTY);
    expectEvent(events, 'hit');
    const snap = engine.getSnapshot();
    expect(snap.player.hp).toBe(90);
    expect(snap.stats.dodges).toBe(0);
    expect(snap.stats.damageTaken).toBe(10);
  });
});

describe('FightEngine —— 连击、反击与行动合法性', () => {
  it('左右交替命中形成连击，伤害与得分逐级提升并封顶 +15%', () => {
    const engine = newEngine();
    const events = advance(engine, 1700, autoPuncher(['left', 'right', 'left', 'right', 'right']));
    const hits = events.filter((e) => e.type === 'hit');
    expect(hits.map((h) => h.comboHits)).toEqual([1, 2, 3, 4, 1]);
    expect(hits.map((h) => h.damage)).toEqual([10, 10.5, 11, 11.5, 10]);
    expect(hits.map((h) => h.scoreGain)).toEqual([10, 11, 11, 12, 10]);

    const snap = engine.getSnapshot();
    expect(snap.stats.punchesThrown).toBe(5);
    expect(snap.stats.punchesLanded).toBe(5);
    expect(snap.stats.maxCombo).toBe(4);
    expect(snap.stats.damageDealt).toBe(53);
    expect(snap.playerScore).toBe(54);
  });

  it('在对手攻击前摇中命中触发反击：伤害 ×1.3 并额外 +5 分，同时打断对手出拳', () => {
    const engine = newEngine('rookie'); // 对手前摇 620ms
    advanceOne(engine, EMPTY, punch('right')); // t≈16.7ms 对手开始出拳
    advance(engine, 240, () => EMPTY, () => EMPTY);
    const events = advanceOne(engine, punch('left'), EMPTY);
    events.push(...advance(engine, 400, () => EMPTY, () => EMPTY));

    const hit = expectEvent(events, 'hit');
    expect(hit.counter).toBe(true);
    expect(hit.by).toBe('player');
    expect(hit.damage).toBe(13);
    expect(hit.scoreGain).toBe(18);
    expect(engine.getSnapshot().opponent.hp).toBe(87);
    expect(engine.getSnapshot().player.hp).toBe(100);
    // 对手被命中后攻击被打断，之后不会再有对手命中
    expect(events.some((e) => e.type === 'hit' && e.by === 'opponent')).toBe(false);
  });

  it('体力不足时无法出拳；停手 0.8s 后体力恢复并重新可出拳', () => {
    const engine = newEngine();
    const guardFull = input({ guard: 'full' });
    // 对手持续完整格挡，避免站桩被 KO 导致回合提前结束
    for (let i = 0; i < 1200; i += 1) {
      advanceOne(engine, punch(i % 2 === 0 ? 'left' : 'right'), guardFull);
      if (engine.getSnapshot().stats.punchesThrown >= 12 && engine.getSnapshot().player.stamina < BOXING_RULES.punch.staminaCost) {
        break;
      }
    }
    const drained = engine.getSnapshot();
    expect(drained.stats.punchesThrown).toBe(12);
    expect(drained.player.stamina).toBeLessThan(BOXING_RULES.punch.staminaCost);
    expect(drained.phase).toBe('fighting');
    expect(drained.opponent.hp).toBeGreaterThan(0);

    // 继续尝试出拳 100ms，不应再出拳
    const before = engine.getSnapshot().stats.punchesThrown;
    advance(engine, 100, () => punch('left'));
    expect(engine.getSnapshot().stats.punchesThrown).toBe(before);

    // 停手 0.8s + 足够恢复 8 点体力（0.5s）后应能再次出拳
    advance(engine, 800 + 600);
    expect(engine.getSnapshot().player.stamina).toBeGreaterThanOrEqual(BOXING_RULES.punch.staminaCost);
    advanceOne(engine, punch('left'));
    expect(engine.getSnapshot().stats.punchesThrown).toBe(before + 1);
  });

  it('出拳动作中按下的下一拳在 140ms 输入缓冲内仍会生效', () => {
    const engine = newEngine();
    advanceOne(engine, punch('left'));
    advance(engine, 180); // 左拳仍在收招（总 280ms）
    expect(engine.getSnapshot().player.state).toBe('attack');
    advanceOne(engine, punch('right')); // 缓冲
    advance(engine, 150);
    const snap = engine.getSnapshot();
    expect(snap.stats.punchesThrown).toBe(2);
  });
});

describe('FightEngine —— 回合结束', () => {
  it('60 秒倒计时结束：双方满血同分判平局', () => {
    const engine = newEngine();
    const events = advance(engine, BOXING_RULES.roundDurationMs + 100);
    expectEvent(events, 'timeUp');
    const end = expectEvent(events, 'fightEnd');
    expect(end.reason).toBe('timeUp');
    expect(end.outcome).toBe('draw');
    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('finished');
    expect(snap.timeLeftMs).toBe(0);
    expect(snap.outcome).toBe('draw');
    expect(snap.finishReason).toBe('timeUp');
    expect(snap.playerScore).toBe(0);
  });

  it('时间到按剩余 HP 判定胜负，胜者获得 +20 分', () => {
    const engine = newEngine('rookie');
    throwPunch(engine, 'left');
    advance(engine, BOXING_RULES.roundDurationMs);
    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('finished');
    expect(snap.outcome).toBe('win');
    expect(snap.winner).toBe('player');
    expect(snap.finishReason).toBe('timeUp');
    expect(snap.timeLeftMs).toBe(0);
    // 命中 +10，时间到获胜 +20
    expect(snap.playerScore).toBe(30);
  });

  it('HP 归零立即 KO，结束比赛并给胜者 +50 分', () => {
    const engine = newEngine('rookie');
    const events = advance(engine, 6000, autoPuncher(Array.from({ length: 14 }, (_, i) => (i % 2 === 0 ? 'left' : 'right'))));
    const ko = expectEvent(events, 'ko');
    expect(ko.winner).toBe('player');
    const end = expectEvent(events, 'fightEnd');
    expect(end.reason).toBe('ko');
    expect(end.outcome).toBe('win');

    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('finished');
    expect(snap.opponent.hp).toBe(0);
    expect(snap.opponent.state).toBe('ko');
    expect(snap.finishReason).toBe('ko');
    expect(snap.elapsedMs).toBeLessThan(BOXING_RULES.roundDurationMs);
    expect(snap.playerScore).toBeGreaterThanOrEqual(50);

    // 结束后再推进不再产生事件与变化
    const frozen = engine.getSnapshot();
    advance(engine, 500);
    expect(engine.getSnapshot().elapsedMs).toBe(frozen.elapsedMs);
  });

  it('引擎确定性：相同输入序列得到相同快照', () => {
    const a = newEngine('contender');
    const b = newEngine('contender');
    const script = [punch('left'), EMPTY, EMPTY, punch('right'), dodge('left'), EMPTY, input({ guard: 'full' }), EMPTY];
    for (let i = 0; i < 180; i += 1) {
      const frame = script[i % script.length] ?? EMPTY;
      advanceOne(a, frame, EMPTY);
      advanceOne(b, frame, EMPTY);
    }
    expect(a.getSnapshot()).toEqual(b.getSnapshot());
  });

  it('倒计时按固定步长精确减少，默认单步约 16.67ms', () => {
    const engine = newEngine();
    expect(SIM_STEP_MS).toBeCloseTo(16.667, 2);
    advanceOne(engine);
    expect(engine.getSnapshot().elapsedMs).toBeCloseTo(SIM_STEP_MS, 5);
    expect(engine.getSnapshot().timeLeftMs).toBeCloseTo(BOXING_RULES.roundDurationMs - SIM_STEP_MS, 5);
  });
});
