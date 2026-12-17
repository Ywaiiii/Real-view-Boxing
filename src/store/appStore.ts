import { create } from 'zustand';
import type { Difficulty, GameModeId, InputMode } from '../game/core/types';
import type { FightRecord } from '../game/core/stats';
import type { Screen } from '../app/screens';
import {
  MAX_RECORDS_PER_BUCKET,
  loadPersistedState,
  savePersistedState,
  sortRecords,
  type RecordBuckets,
  type Settings,
  type StorageLike,
} from './persistence';

/** 对战渲染视角：fp3d = Three.js 第一人称 3D（镜头模式默认），side2d = Phaser 2D 侧视 */
export type FightView = 'fp3d' | 'side2d';

export interface AppState {
  screen: Screen;
  difficulty: Difficulty;
  settings: Settings;
  records: RecordBuckets;
  lastResult: FightRecord | null;
  /** 当前选中的游戏模式（仅内存态，不持久化） */
  gameMode: GameModeId;
  /** 下一次进入对战时选择的输入方式（仅内存态，不持久化）；对局中仍可按键盘随时降级 */
  fightInputMode: InputMode;
  /** 镜头模式对战的渲染视角（仅内存态，不持久化）；键盘模式始终使用 2D 侧视 */
  fightView: FightView;
  navigate: (screen: Screen) => void;
  setDifficulty: (difficulty: Difficulty) => void;
  setGameMode: (mode: GameModeId) => void;
  setFightInputMode: (mode: InputMode) => void;
  setFightView: (view: FightView) => void;
  updateSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  addRecord: (record: FightRecord) => void;
  clearRecords: () => void;
  setLastResult: (record: FightRecord | null) => void;
}

export interface AppStoreDeps {
  /** 不传则使用 localStorage；传 null 表示不持久化（测试用） */
  storage?: StorageLike | null;
}

export function createAppStore(deps: AppStoreDeps = {}) {
  const initial = loadPersistedState(deps.storage);

  return create<AppState>()((set, get) => ({
    screen: 'home',
    difficulty: initial.settings.defaultDifficulty,
    settings: initial.settings,
    records: initial.records,
    lastResult: null,
    gameMode: 'classic',
    fightInputMode: 'keyboard',
    fightView: 'fp3d',

    navigate: (screen) => set({ screen }),

    setDifficulty: (difficulty) => set({ difficulty }),

    setGameMode: (gameMode) => set({ gameMode }),

    setFightInputMode: (fightInputMode) => set({ fightInputMode }),

    setFightView: (fightView) => set({ fightView }),

    updateSetting: (key, value) => {
      const current = get();
      const settings: Settings = { ...current.settings, [key]: value };
      if (key === 'defaultDifficulty' && typeof value === 'string') {
        set({ settings, difficulty: value as Difficulty });
      } else {
        set({ settings });
      }
      savePersistedState({ settings, records: current.records }, deps.storage);
    },

    addRecord: (record) => {
      const current = get();
      const bucket = record.inputMode === 'camera' ? 'camera' : 'keyboard';
      const normalized: FightRecord = { ...record, assist: bucket === 'keyboard' };
      const merged = sortRecords([...current.records[bucket], normalized]).slice(
        0,
        MAX_RECORDS_PER_BUCKET,
      );
      const records: RecordBuckets = {
        camera: bucket === 'camera' ? merged : current.records.camera,
        keyboard: bucket === 'keyboard' ? merged : current.records.keyboard,
      };
      set({ records });
      savePersistedState({ settings: current.settings, records }, deps.storage);
    },

    clearRecords: () => {
      const current = get();
      const records: RecordBuckets = { camera: [], keyboard: [] };
      set({ records });
      savePersistedState({ settings: current.settings, records }, deps.storage);
    },

    setLastResult: (lastResult) => set({ lastResult }),
  }));
}

export const useAppStore = createAppStore();
