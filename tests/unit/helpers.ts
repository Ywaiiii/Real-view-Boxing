import { expect } from 'vitest';
import { FightEngine } from '../../src/game/core/FightEngine';
import { SIM_STEP_MS } from '../../src/game/core/rules';
import type {
  DodgeDirection,
  GameEvent,
  GuardLevel,
  InputFrame,
  Side,
} from '../../src/game/core/types';

export const EMPTY: InputFrame = { punches: [], hooks: [], dodge: null, guard: 'none' };

export function input(partial: Partial<InputFrame> = {}): InputFrame {
  return {
    punches: partial.punches ?? [],
    hooks: partial.hooks ?? [],
    dodge: partial.dodge ?? null,
    guard: partial.guard ?? 'none',
  };
}

export interface CollectedStep {
  events: GameEvent[];
  elapsedMs: number;
}

/** 推进若干毫秒，返回全部事件 */
export function advance(
  engine: FightEngine,
  ms: number,
  inputForPlayer: (engine: FightEngine, elapsedMs: number) => InputFrame = () => EMPTY,
  inputForOpponent: (engine: FightEngine, elapsedMs: number) => InputFrame = () => EMPTY,
): GameEvent[] {
  const all: GameEvent[] = [];
  const steps = Math.ceil(ms / SIM_STEP_MS - 1e-9);
  for (let i = 0; i < steps; i += 1) {
    const snap = engine.getSnapshot();
    const result = engine.step(
      {
        player: inputForPlayer(engine, snap.elapsedMs),
        opponent: inputForOpponent(engine, snap.elapsedMs),
      },
      SIM_STEP_MS,
    );
    all.push(...result.events);
  }
  return all;
}

export function advanceOne(
  engine: FightEngine,
  player: InputFrame = EMPTY,
  opponent: InputFrame = EMPTY,
): GameEvent[] {
  return engine.step({ player, opponent }, SIM_STEP_MS).events;
}

export function punch(hand: Side, guard: GuardLevel = 'none'): InputFrame {
  return { punches: [hand], hooks: [], dodge: null, guard };
}

export function hook(hand: Side, guard: GuardLevel = 'none'): InputFrame {
  return { punches: [], hooks: [hand], dodge: null, guard };
}

export function dodge(direction: DodgeDirection): InputFrame {
  return { punches: [], hooks: [], dodge: direction, guard: 'none' };
}

export function expectEvent<T extends GameEvent['type']>(
  events: GameEvent[],
  type: T,
): Extract<GameEvent, { type: T }> {
  const found = events.find((event): event is Extract<GameEvent, { type: T }> => event.type === type);
  expect(found, `expected event ${type} in ${events.map((e) => e.type).join(', ')}`).toBeTruthy();
  return found as Extract<GameEvent, { type: T }>;
}

/** 当玩家空闲时立刻出指定拳，用于构造连击 */
export function autoPuncher(
  hands: Side[],
): (engine: FightEngine, elapsedMs: number) => InputFrame {
  let index = 0;
  let lastElapsed = -1;
  return (engine, elapsedMs) => {
    if (index >= hands.length || elapsedMs === lastElapsed) return EMPTY;
    const snap = engine.getSnapshot().player;
    if (snap.state !== 'idle') return EMPTY;
    const hand = hands[index];
    index += 1;
    lastElapsed = elapsedMs;
    return hand ? punch(hand) : EMPTY;
  };
}
