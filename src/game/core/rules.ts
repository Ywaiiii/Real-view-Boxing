import type { Difficulty, GuardLevel } from './types';

export const SIM_STEP_MS = 1000 / 60;

export const BOXING_RULES = {
  roundDurationMs: 60_000,
  maxHp: 100,
  maxStamina: 100,
  staminaRegenDelayMs: 800,
  staminaRegenPerSec: 16,
  punch: {
    damage: 10,
    staminaCost: 8,
    playerWindupMs: 80,
    recoveryMs: 200,
    /** 输入缓冲：出拳动作未结束时按下的拳在此时长内仍然生效 */
    bufferMs: 140,
    comboWindowMs: 900,
    comboStepBonus: 0.05,
    comboMaxBonus: 0.15,
    counterMultiplier: 1.3,
    counterBonusScore: 5,
  },
  hook: {
    damage: 13,
    staminaCost: 10,
    playerWindupMs: 100,
    recoveryMs: 240,
  },
  guard: {
    full: { damageMultiplier: 0.15, staminaCost: 12 },
    half: { damageMultiplier: 0.5, staminaCost: 8 },
    blockScore: 3,
    guardBreakStunMs: 900,
    guardBreakDamageMultiplier: 0.5,
  },
  dodge: {
    totalMs: 360,
    invulnStartMs: 40,
    invulnEndMs: 300,
    staminaCost: 10,
    score: 8,
  },
  hitstunMs: 220,
  score: {
    hitBase: 10,
    koBonus: 50,
    timeWinBonus: 20,
  },
} as const;

export type GuardRule = (typeof BOXING_RULES.guard)[Exclude<GuardLevel, 'none'>];

export interface DifficultyProfile {
  id: Difficulty;
  label: string;
  englishLabel: string;
  description: string;
  opponentName: string;
  opponentShort: string;
  opponentTagline: string;
  windupMs: number;
  attackIntervalMs: [number, number];
  guardHoldMs: [number, number];
  /** 受击硬直/破防恢复后的起身防守时长：防止被快拳无限连压 */
  wakeGuardMs: [number, number];
  maxCombo: number;
  neutralGuardChance: number;
  guardToAttackChance: number;
  predictiveGuardBonus: number;
  initialAttackDelayMs: number;
  neutralMinMs: number;
  neutralMaxMs: number;
  recoverMs: number;
}

export const DIFFICULTY_PROFILES: Record<Difficulty, DifficultyProfile> = {
  rookie: {
    id: 'rookie',
    label: '新手',
    englishLabel: 'ROOKIE',
    description: '慢节奏、单拳进攻，适合熟悉出拳与防守节奏。',
    opponentName: 'ROOKIE REY',
    opponentShort: 'REY',
    opponentTagline: '新手拳手 · 慢热直拳',
    windupMs: 620,
    attackIntervalMs: [1600, 2400],
    guardHoldMs: [500, 900],
    wakeGuardMs: [320, 480],
    maxCombo: 1,
    neutralGuardChance: 0.3,
    guardToAttackChance: 0.75,
    predictiveGuardBonus: 0.05,
    initialAttackDelayMs: 1100,
    neutralMinMs: 220,
    neutralMaxMs: 420,
    recoverMs: 320,
  },
  contender: {
    id: 'contender',
    label: '标准',
    englishLabel: 'CONTENDER',
    description: '会组合出拳并主动防守，需要观察前摇、抓住空档。',
    opponentName: 'CONTENDER COLE',
    opponentShort: 'COLE',
    opponentTagline: '标准拳手 · 组合压制',
    windupMs: 480,
    attackIntervalMs: [1100, 1700],
    guardHoldMs: [700, 1200],
    wakeGuardMs: [420, 620],
    maxCombo: 2,
    neutralGuardChance: 0.5,
    guardToAttackChance: 0.78,
    predictiveGuardBonus: 0.15,
    initialAttackDelayMs: 800,
    neutralMinMs: 160,
    neutralMaxMs: 320,
    recoverMs: 360,
  },
  champion: {
    id: 'champion',
    label: '硬核',
    englishLabel: 'CHAMPION',
    description: '高频连击与严密防守，前摇更短，适合追求挑战的玩家。',
    opponentName: 'CHAMPION VEGA',
    opponentShort: 'VEGA',
    opponentTagline: '硬核拳手 · 高压连击',
    windupMs: 340,
    attackIntervalMs: [700, 1200],
    guardHoldMs: [900, 1600],
    wakeGuardMs: [520, 760],
    maxCombo: 3,
    neutralGuardChance: 0.65,
    guardToAttackChance: 0.82,
    predictiveGuardBonus: 0.3,
    initialAttackDelayMs: 600,
    neutralMinMs: 120,
    neutralMaxMs: 260,
    recoverMs: 400,
  },
};

export const DIFFICULTY_ORDER: Difficulty[] = ['rookie', 'contender', 'champion'];

export const PLAYER_NAME = 'YOU';
