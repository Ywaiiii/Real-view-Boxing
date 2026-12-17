import { AIBrain } from '../../ai/AIBrain';
import { FightEngine } from '../../core/FightEngine';
import type { FightSnapshot, GameEvent, InputFrame } from '../../core/types';
import type { ModeEngine, ModeEngineOptions, ModeStepResult } from '../types';

const CLASSIC_MODE_DATA = { kind: 'classic' } as const;

/**
 * 经典对战：直接复用既有的 FightEngine + AIBrain 战斗核心，
 * 仅在快照上补充 mode / modeData 元信息，保证行为与单模式阶段完全一致。
 */
export class ClassicEngine implements ModeEngine {
  readonly mode = 'classic' as const;

  private readonly fight: FightEngine;
  private readonly ai: AIBrain;
  private snapshot: FightSnapshot;

  constructor(options: ModeEngineOptions) {
    this.fight = new FightEngine({ difficulty: options.difficulty });
    this.ai = new AIBrain(options.difficulty, options.seed);
    this.snapshot = this.decorate(this.fight.getSnapshot());
  }

  step(playerInput: InputFrame, dtMs: number): ModeStepResult {
    const aiFrame = this.ai.think(this.snapshot, dtMs);
    const result = this.fight.step({ player: playerInput, opponent: aiFrame }, dtMs);
    this.snapshot = this.decorate(result.snapshot);
    const events: GameEvent[] = result.events;
    return { snapshot: this.snapshot, events };
  }

  getSnapshot(): FightSnapshot {
    return this.snapshot;
  }

  private decorate(snapshot: FightSnapshot): FightSnapshot {
    return { ...snapshot, mode: 'classic', modeData: CLASSIC_MODE_DATA };
  }
}
