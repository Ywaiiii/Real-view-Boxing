/** 各模式共享的玩法数值（引擎、HUD、结算与测试共同引用） */

export const TRAINING_DURATION_MS = 30_000;
/** 干净命中后沙袋回摆时间：回摆期间出拳只算擦碰（glance） */
export const TRAINING_BAG_REBOUND_MS = 330;
/** 拳速缺省值与归一化区间（躯干长度/秒） */
export const DEFAULT_PUNCH_SPEED = 1.6;
export const MIN_PUNCH_SPEED = 0.4;
export const MAX_PUNCH_SPEED = 4;

export const DEFENSE_DURATION_MS = 45_000;
export const SURVIVAL_MAX_MS = 300_000;
/** 生存挑战每 10 秒提升一波 */
export const SURVIVAL_WAVE_MS = 10_000;
export const SURVIVAL_WAVE_SCORE_PER_SEC = 3;

export const COMBO_DURATION_MS = 60_000;
export const COMBO_TOTAL_ROUNDS = 6;
export const COMBO_STEP_BASE_SCORE = 10;
export const COMBO_STREAK_STEP_BONUS = 2;
export const COMBO_STREAK_MAX_BONUS = 10;
export const COMBO_CLEAN_BONUS = 30;
export const COMBO_SHAKY_BONUS = 15;

export const RHYTHM_BPM = 100;
export const RHYTHM_BEAT_MS = (60_000 / RHYTHM_BPM) | 0;
export const RHYTHM_TOTAL_BEATS = 32;
export const RHYTHM_DURATION_MS = RHYTHM_TOTAL_BEATS * RHYTHM_BEAT_MS;
export const RHYTHM_FIRST_CUE_BEAT = 4;
export const RHYTHM_CUE_STRIDE = 2;
export const RHYTHM_PERFECT_MS = 100;
export const RHYTHM_GOOD_MS = 200;
export const RHYTHM_PERFECT_SCORE = 30;
export const RHYTHM_GOOD_SCORE = 15;
/** 节奏模式结算评级门槛（准确度百分比） */
export const RHYTHM_GRADE_THRESHOLDS: Array<{ grade: 'S' | 'A' | 'B' | 'C' | 'D'; min: number }> = [
  { grade: 'S', min: 90 },
  { grade: 'A', min: 80 },
  { grade: 'B', min: 65 },
  { grade: 'C', min: 50 },
  { grade: 'D', min: 0 },
];
export const RHYTHM_WIN_ACCURACY = 60;
export const RHYTHM_DRAW_ACCURACY = 35;

/** 防守类模式（DEFENSE / SURVIVAL）计分 */
export const DEFENSE_SCORE = {
  fullBlock: 10,
  halfBlock: 5,
  dodge: 15,
  streakStep: 2,
  streakMaxBonus: 10,
} as const;
