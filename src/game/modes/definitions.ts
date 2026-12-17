import { BOXING_RULES } from '../core/rules';
import type { GameModeId } from '../core/types';
import {
  COMBO_CLEAN_BONUS,
  COMBO_DURATION_MS,
  COMBO_SHAKY_BONUS,
  COMBO_STEP_BASE_SCORE,
  COMBO_TOTAL_ROUNDS,
  DEFENSE_DURATION_MS,
  DEFENSE_SCORE,
  RHYTHM_BEAT_MS,
  RHYTHM_BPM,
  RHYTHM_DURATION_MS,
  RHYTHM_GOOD_MS,
  RHYTHM_GOOD_SCORE,
  RHYTHM_PERFECT_MS,
  RHYTHM_PERFECT_SCORE,
  RHYTHM_TOTAL_BEATS,
  SURVIVAL_MAX_MS,
  SURVIVAL_WAVE_MS,
  SURVIVAL_WAVE_SCORE_PER_SEC,
  TRAINING_BAG_REBOUND_MS,
  TRAINING_DURATION_MS,
} from './constants';

export type ModeIconKey = 'glove' | 'bag' | 'shield' | 'combo' | 'flame' | 'note';
export type ModeAccent = 'red' | 'amber' | 'cyan' | 'violet' | 'orange' | 'lime';

export interface ModeHint {
  keys?: string[];
  label: string;
}

export interface ModeRuleItem {
  label: string;
  value: string;
}

export interface GameModeDefinition {
  id: GameModeId;
  order: number;
  name: string;
  englishName: string;
  /** 卡片角标：优先完成的三种核心玩法 / 扩展玩法 */
  badge: 'CORE' | 'EXTENDED';
  icon: ModeIconKey;
  accent: ModeAccent;
  tagline: string;
  description: string;
  durationLabel: string;
  /** 卡片上的三个简短要点 */
  facts: string[];
  /** 详情页的规则/计分说明 */
  rules: ModeRuleItem[];
  cameraHints: ModeHint[];
  keyboardHints: ModeHint[];
  /** 是否受难度选择影响（AI 前摇、进攻节奏等） */
  usesDifficulty: boolean;
  resultEyebrow: string;
}

const CORE_BADGE = 'CORE' as const;
const EXTENDED_BADGE = 'EXTENDED' as const;

export const GAME_MODE_ORDER: readonly GameModeId[] = [
  'classic',
  'training',
  'defense',
  'combo',
  'survival',
  'rhythm',
];

export const GAME_MODES: readonly GameModeDefinition[] = [
  {
    id: 'classic',
    order: 1,
    name: '经典对战',
    englishName: 'CLASSIC',
    badge: CORE_BADGE,
    icon: 'glove',
    accent: 'red',
    tagline: '60 秒拳台对决，与 AI 拳手正面硬碰硬',
    description:
      '标准拳击规则：一回合 60 秒，用左右直拳与勾拳削减对手 HP，配合完整格挡、半格挡与上身闪避化解进攻。KO 或时间到按点数判定胜负，三档 AI 对手决定压迫强度。',
    durationLabel: '60 秒',
    facts: ['60 秒一回合', '3 档 AI 对手', 'KO / 点数判定'],
    rules: [
      { label: '回合计时', value: `${Math.round(BOXING_RULES.roundDurationMs / 1000)} 秒` },
      { label: '生命 / 体力', value: `${BOXING_RULES.maxHp} / ${BOXING_RULES.maxStamina}` },
      { label: '直拳 / 勾拳伤害', value: `${BOXING_RULES.punch.damage} / ${BOXING_RULES.hook.damage}` },
      { label: 'KO 奖励', value: `+${BOXING_RULES.score.koBonus} 分` },
      { label: '时间到获胜', value: `+${BOXING_RULES.score.timeWinBonus} 分` },
      { label: '交替连击', value: `最高 +${Math.round(BOXING_RULES.punch.comboMaxBonus * 100)}%` },
    ],
    cameraHints: [
      { label: '左手出拳 · 左直拳' },
      { label: '右手出拳 · 右直拳' },
      { label: '左手横摆 · 左勾拳' },
      { label: '右手横摆 · 右勾拳' },
      { label: '双手举高 · 完整格挡' },
      { label: '单手举高 · 半格挡' },
      { label: '上身左右闪 · 闪避' },
      { keys: ['Esc'], label: '暂停' },
    ],
    keyboardHints: [
      { keys: ['J'], label: '左直拳' },
      { keys: ['K'], label: '右直拳' },
      { keys: ['U'], label: '左勾拳' },
      { keys: ['I'], label: '右勾拳' },
      { keys: ['Space'], label: '完整格挡（按住）' },
      { keys: ['H'], label: '半格挡（按住）' },
      { keys: ['A', 'D'], label: '左闪 / 右闪' },
      { keys: ['S'], label: '下潜' },
      { keys: ['Esc'], label: '暂停' },
    ],
    usesDifficulty: true,
    resultEyebrow: 'FIGHT RESULT · 对战结算',
  },
  {
    id: 'training',
    order: 2,
    name: '沙袋训练',
    englishName: 'TRAINING',
    badge: CORE_BADGE,
    icon: 'bag',
    accent: 'amber',
    tagline: '猛攻重型沙袋，打磨拳速、命中率与连击',
    description:
      '限时 30 秒的沙袋训练。每次干净命中都会让沙袋回摆，回摆未结束时继续出拳只算擦碰——不计命中还会打断连击。左右手交替、节奏稳定地打满每一拳，系统会记录出拳次数、拳速、命中率与最高连击。',
    durationLabel: '30 秒',
    facts: ['30 秒限时', '重型沙袋', '拳速 / 命中率 / 最高连击'],
    rules: [
      { label: '训练时长', value: `${Math.round(TRAINING_DURATION_MS / 1000)} 秒` },
      { label: '直拳 / 勾拳基础分', value: `${BOXING_RULES.punch.damage} / ${BOXING_RULES.hook.damage} 分` },
      { label: '沙袋回摆', value: `${TRAINING_BAG_REBOUND_MS}ms` },
      { label: '擦碰', value: '不计命中 · 断连击' },
      { label: '速度加成', value: '按拳速追加得分' },
      { label: '连击加成', value: '交替命中最高 +15%' },
    ],
    cameraHints: [
      { label: '左手出拳 · 左直拳 / 左勾拳' },
      { label: '右手出拳 · 右直拳 / 右勾拳' },
      { label: '沙袋回摆时稍等再出拳' },
      { keys: ['Esc'], label: '暂停' },
    ],
    keyboardHints: [
      { keys: ['J', 'K'], label: '左 / 右直拳' },
      { keys: ['U', 'I'], label: '左 / 右勾拳' },
      { label: '沙袋回摆时稍等再出拳' },
      { keys: ['Esc'], label: '暂停' },
    ],
    usesDifficulty: false,
    resultEyebrow: 'TRAINING RESULT · 训练结算',
  },
  {
    id: 'defense',
    order: 3,
    name: '防守训练',
    englishName: 'DEFENSE',
    badge: CORE_BADGE,
    icon: 'shield',
    accent: 'cyan',
    tagline: 'AI 连续进攻，用格挡与闪避撑过整轮挑战',
    description:
      '限时 45 秒的防守专项。AI 拳手会连续出拳，观察前摇后举起双手完成完整格挡、单手半格挡，或上身闪避让来拳落空。连续防住会累积连防奖励，被击中或破防则连防清零；HP 归零即挑战失败，撑满 45 秒即防守成功。',
    durationLabel: '45 秒',
    facts: ['45 秒防守', '格挡 + 闪避', '连续防守奖励'],
    rules: [
      { label: '挑战时长', value: `${Math.round(DEFENSE_DURATION_MS / 1000)} 秒` },
      { label: '完整格挡', value: `+${DEFENSE_SCORE.fullBlock} 分 · 伤害 15%` },
      { label: '半格挡', value: `+${DEFENSE_SCORE.halfBlock} 分 · 伤害 50%` },
      { label: '闪避成功', value: `+${DEFENSE_SCORE.dodge} 分 · 无敌` },
      { label: '连防奖励', value: `每次 +${DEFENSE_SCORE.streakStep} · 上限 +${DEFENSE_SCORE.streakMaxBonus}` },
      { label: '失败条件', value: 'HP 归零' },
    ],
    cameraHints: [
      { label: '双手举高 · 完整格挡' },
      { label: '单手举高 · 半格挡' },
      { label: '上身左右闪 · 闪避' },
      { label: '看对手前摇再反应' },
      { keys: ['Esc'], label: '暂停' },
    ],
    keyboardHints: [
      { keys: ['Space'], label: '完整格挡（按住）' },
      { keys: ['H'], label: '半格挡（按住）' },
      { keys: ['A', 'D'], label: '左闪 / 右闪（按住防守更稳）' },
      { keys: ['Esc'], label: '暂停' },
    ],
    usesDifficulty: true,
    resultEyebrow: 'DEFENSE RESULT · 防守结算',
  },
  {
    id: 'combo',
    order: 4,
    name: '连击挑战',
    englishName: 'COMBO',
    badge: EXTENDED_BADGE,
    icon: 'combo',
    accent: 'violet',
    tagline: '按系统随机生成的组合顺序出拳，60 秒打完六组',
    description:
      '系统随机生成 3–5 拳的拳击组合，玩家需要严格按照提示顺序出拳（左右手 + 直拳/勾拳）。打对一步得一分并累积连击，打错会重置当前组合进度并记一次失误；整组无失误完成额外加分。60 秒内打完全部 6 组即挑战成功。',
    durationLabel: '60 秒 · 6 组',
    facts: ['60 秒限时', '6 组随机组合', '顺序判定'],
    rules: [
      { label: '限时 / 组合数', value: `${Math.round(COMBO_DURATION_MS / 1000)} 秒 · ${COMBO_TOTAL_ROUNDS} 组` },
      { label: '每组步数', value: '3–5 拳逐步递增' },
      { label: '正确一步', value: `+${COMBO_STEP_BASE_SCORE} 分，连击每步再 +2（上限 +10）` },
      { label: '整组完成', value: `+${COMBO_SHAKY_BONUS} 分 · 零失误 +${COMBO_CLEAN_BONUS} 分` },
      { label: '出拳错误', value: '当前组合进度重置 · 连击清零' },
      { label: '挑战成功', value: '限时内完成全部组合' },
    ],
    cameraHints: [
      { label: '按屏幕提示顺序出拳' },
      { label: '直拳：朝镜头出拳 · 勾拳：屈肘横摆' },
      { label: '打错会重置当前组合' },
      { keys: ['Esc'], label: '暂停' },
    ],
    keyboardHints: [
      { keys: ['J'], label: '左直拳' },
      { keys: ['K'], label: '右直拳' },
      { keys: ['U'], label: '左勾拳' },
      { keys: ['I'], label: '右勾拳' },
      { keys: ['Esc'], label: '暂停' },
    ],
    usesDifficulty: false,
    resultEyebrow: 'COMBO RESULT · 连击结算',
  },
  {
    id: 'survival',
    order: 5,
    name: '生存挑战',
    englishName: 'SURVIVAL',
    badge: EXTENDED_BADGE,
    icon: 'flame',
    accent: 'orange',
    tagline: 'AI 越来越快，坚持越久分数越高',
    description:
      '无尽的防守生存战。AI 拳手每 10 秒进入下一波：出拳间隔更短、前摇更快，压迫持续升级。格挡、闪避与连续防守照常得分，存活时间还会持续加分；HP 归零时挑战结束，看看你能撑到第几波。',
    durationLabel: `无尽 · 最长 ${Math.round(SURVIVAL_MAX_MS / 60_000)} 分钟`,
    facts: ['无尽波次', '每 10 秒升级', '存活时间计分'],
    rules: [
      { label: '结束条件', value: 'HP 归零（最长 5 分钟）' },
      { label: '波次升级', value: `每 ${SURVIVAL_WAVE_MS / 1000} 秒一波，出拳更快更密` },
      { label: '生存得分', value: `每秒 +${SURVIVAL_WAVE_SCORE_PER_SEC} 分` },
      { label: '完整格挡 / 半格挡', value: `+${DEFENSE_SCORE.fullBlock} / +${DEFENSE_SCORE.halfBlock} 分` },
      { label: '闪避成功', value: `+${DEFENSE_SCORE.dodge} 分` },
      { label: '连防奖励', value: `每次 +${DEFENSE_SCORE.streakStep} · 上限 +${DEFENSE_SCORE.streakMaxBonus}` },
    ],
    cameraHints: [
      { label: '双手举高 · 完整格挡' },
      { label: '单手举高 · 半格挡' },
      { label: '上身左右闪 · 闪避' },
      { label: '波次越高出拳越快' },
      { keys: ['Esc'], label: '暂停' },
    ],
    keyboardHints: [
      { keys: ['Space'], label: '完整格挡（按住）' },
      { keys: ['H'], label: '半格挡（按住）' },
      { keys: ['A', 'D'], label: '左闪 / 右闪' },
      { keys: ['Esc'], label: '暂停' },
    ],
    usesDifficulty: true,
    resultEyebrow: 'SURVIVAL RESULT · 生存结算',
  },
  {
    id: 'rhythm',
    order: 6,
    name: '节奏拳击',
    englishName: 'RHYTHM',
    badge: EXTENDED_BADGE,
    icon: 'note',
    accent: 'lime',
    tagline: '踩着音乐节拍出拳，按节奏准确度评分',
    description:
      '100 BPM 的程序化节拍循环中，节拍点会提示出拳动作与左右手。在拍点前后 0.1 秒内完成对应出拳判定 PERFECT，0.2 秒内判定 GOOD，错过或出错记为 MISS。按准确度评级结算，节奏感越好分数越高。',
    durationLabel: `${Math.round(RHYTHM_DURATION_MS / 1000)} 秒 · ${RHYTHM_BPM} BPM`,
    facts: [`${RHYTHM_BPM} BPM 节拍`, `${RHYTHM_TOTAL_BEATS} 拍`, 'PERFECT / GOOD / MISS 评分'],
    rules: [
      { label: '速度 / 拍数', value: `${RHYTHM_BPM} BPM · ${RHYTHM_TOTAL_BEATS} 拍（每拍 ${RHYTHM_BEAT_MS}ms）` },
      { label: 'PERFECT', value: `±${RHYTHM_PERFECT_MS}ms · +${RHYTHM_PERFECT_SCORE} 分` },
      { label: 'GOOD', value: `±${RHYTHM_GOOD_MS}ms · +${RHYTHM_GOOD_SCORE} 分` },
      { label: 'MISS', value: '未出拳 / 出错拳 / 错过拍点' },
      { label: '评级', value: 'S ≥90% · A ≥80% · B ≥65% · C ≥50% · D' },
      { label: '过关线', value: '准确度 ≥60% 通过 · ≥35% 平局' },
    ],
    cameraHints: [
      { label: '拍点提示左/右手与直拳/勾拳' },
      { label: '在拍点线到达时完成出拳' },
      { label: '出拳太快或太慢都会损失准确度' },
      { keys: ['Esc'], label: '暂停' },
    ],
    keyboardHints: [
      { keys: ['J', 'K'], label: '左 / 右直拳' },
      { keys: ['U', 'I'], label: '左 / 右勾拳' },
      { label: '在节拍线到达时按键' },
      { keys: ['Esc'], label: '暂停' },
    ],
    usesDifficulty: false,
    resultEyebrow: 'RHYTHM RESULT · 节奏结算',
  },
];

const MODE_MAP: Record<GameModeId, GameModeDefinition> = GAME_MODES.reduce(
  (acc, definition) => {
    acc[definition.id] = definition;
    return acc;
  },
  {} as Record<GameModeId, GameModeDefinition>,
);

export function isGameModeId(value: unknown): value is GameModeId {
  return typeof value === 'string' && (GAME_MODE_ORDER as readonly string[]).includes(value);
}

export function getModeDefinition(id: GameModeId): GameModeDefinition {
  return MODE_MAP[id] ?? MODE_MAP.classic;
}

/** 旧版本（单模式）记录里的 mode 字段值，读取时迁移为 classic */
export const LEGACY_RECORD_MODE = 'quickFight';
