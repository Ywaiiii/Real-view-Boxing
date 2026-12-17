import type { Difficulty, GameModeId } from '../core/types';
import type { ModeEngine } from './types';
import { ClassicEngine } from './engines/ClassicEngine';
import { TrainingEngine } from './engines/TrainingEngine';
import { DefenseEngine } from './engines/DefenseEngine';
import { ComboEngine } from './engines/ComboEngine';
import { RhythmEngine } from './engines/RhythmEngine';

export interface CreateModeEngineOptions {
  mode: GameModeId;
  difficulty: Difficulty;
  seed: number;
}

/** 模式工厂：按模式 id 装配对应的独立引擎（每个引擎自行管理开始/结束、计时与计分） */
export function createModeEngine(options: CreateModeEngineOptions): ModeEngine {
  switch (options.mode) {
    case 'training':
      return new TrainingEngine(options);
    case 'defense':
      return new DefenseEngine({ ...options, mode: 'defense' });
    case 'survival':
      return new DefenseEngine({ ...options, mode: 'survival' });
    case 'combo':
      return new ComboEngine(options);
    case 'rhythm':
      return new RhythmEngine(options);
    case 'classic':
    default:
      return new ClassicEngine(options);
  }
}
