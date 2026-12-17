import type { Difficulty, FightSnapshot, GameEvent, GameModeId, InputFrame } from '../core/types';

export interface ModeEngineOptions {
  difficulty: Difficulty;
  /** 可复现的随机种子（重开时会换新种子） */
  seed: number;
}

export interface ModeStepResult {
  snapshot: FightSnapshot;
  events: GameEvent[];
}

/** 所有游戏模式共用的确定性引擎接口：输入统一为 InputFrame，输出统一为 FightSnapshot + GameEvent */
export interface ModeEngine {
  readonly mode: GameModeId;
  step(playerInput: InputFrame, dtMs: number): ModeStepResult;
  getSnapshot(): FightSnapshot;
}
