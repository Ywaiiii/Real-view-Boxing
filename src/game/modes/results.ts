import { DIFFICULTY_PROFILES } from '../core/rules';
import {
  accuracyPercent,
  baseStats,
  buildRecordBase,
  type FightRecord,
} from '../core/stats';
import type { Difficulty, FightOutcome, FightSnapshot, GameModeId, InputMode } from '../core/types';
import { formatCountdown, formatNumber } from '../../shared/format';
import { getModeDefinition } from './definitions';
import { BAG_NAME } from './engines/TrainingEngine';
import { COACH_NAME } from './engines/ComboEngine';
import { RHYTHM_COACH_NAME, rhythmGrade } from './engines/RhythmEngine';
import { RHYTHM_BPM, RHYTHM_TOTAL_BEATS } from './constants';

/** 由终局快照构建持久化记录（所有模式统一入口）；仅已结束的对局可生成记录 */
export function buildModeRecord(
  snapshot: FightSnapshot,
  inputMode: InputMode,
  now: number = Date.now(),
): FightRecord | null {
  const base = buildRecordBase(snapshot, inputMode, now);
  if (!base) return null;

  const mode: GameModeId = snapshot.mode ?? 'classic';
  const data = snapshot.modeData;

  if (mode !== 'classic' && data) {
    switch (data.kind) {
      case 'training': {
        const stats = baseStats(snapshot);
        return {
          ...base,
          mode: 'training',
          stats: {
            ...stats,
            blocks: 0,
            dodges: 0,
            damageTaken: 0,
            extras: {
              bestSpeed: data.bestSpeed,
              avgSpeed: data.avgSpeed,
            },
          },
        };
      }
      case 'defense': {
        const stats = baseStats(snapshot);
        return {
          ...base,
          mode: 'defense',
          stats: {
            ...stats,
            maxCombo: data.maxStreak,
            damageDealt: 0,
            extras: {
              defenseSuccess: data.successes,
              defenseTotal: data.totalAttacks,
              fullBlocks: data.blocksFull,
              halfBlocks: data.blocksHalf,
              maxStreak: data.maxStreak,
            },
          },
        };
      }
      case 'survival': {
        const stats = baseStats(snapshot);
        return {
          ...base,
          mode: 'survival',
          stats: {
            ...stats,
            maxCombo: data.maxStreak,
            damageDealt: 0,
            extras: {
              survivalMs: Math.round(snapshot.elapsedMs),
              wave: data.wave,
              defenseSuccess: data.successes,
              defenseTotal: data.totalAttacks,
              fullBlocks: data.blocksFull,
              halfBlocks: data.blocksHalf,
              maxStreak: data.maxStreak,
            },
          },
        };
      }
      case 'combo': {
        const stats = baseStats(snapshot);
        return {
          ...base,
          mode: 'combo',
          stats: {
            ...stats,
            blocks: 0,
            dodges: 0,
            damageDealt: 0,
            damageTaken: 0,
            extras: {
              sequencesDone: data.combosDone,
              sequencesTotal: data.totalRounds,
              mistakes: data.mistakes,
            },
          },
        };
      }
      case 'rhythm': {
        const stats = baseStats(snapshot);
        return {
          ...base,
          mode: 'rhythm',
          stats: {
            ...stats,
            blocks: 0,
            dodges: 0,
            maxCombo: data.maxStreak,
            damageDealt: 0,
            damageTaken: 0,
            extras: {
              rhythmAccuracy: data.accuracy,
              perfect: data.perfect,
              good: data.good,
              miss: data.miss,
              bpm: data.bpm,
            },
          },
        };
      }
      default:
        break;
    }
  }

  return { ...base, mode: 'classic', stats: baseStats(snapshot) };
}

/** 各模式结算页展示的对手 / 目标名称 */
export function modeOpponentName(mode: GameModeId, difficulty: Difficulty): string {
  switch (mode) {
    case 'training':
      return BAG_NAME;
    case 'combo':
      return COACH_NAME;
    case 'rhythm':
      return RHYTHM_COACH_NAME;
    default:
      return DIFFICULTY_PROFILES[difficulty].opponentName;
  }
}

export interface ModeResultStatItem {
  label: string;
  value: string;
}

export interface ModeResultView {
  eyebrow: string;
  word: string;
  title: string;
  outcome: FightOutcome;
  reason: string;
  sub: string;
  statItems: ModeResultStatItem[];
}

function extra(record: FightRecord, key: string, fallback = 0): number {
  const value = record.stats.extras?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function profileLine(record: FightRecord, opponentName: string): string {
  const profile = DIFFICULTY_PROFILES[record.difficulty];
  return `${profile.label} · ${profile.englishLabel} · 对手 ${opponentName} · 用时 ${formatCountdown(record.durationMs)} · 剩余 ${formatCountdown(record.timerLeftMs)}`;
}

function defenseRatio(record: FightRecord): string {
  const total = extra(record, 'defenseTotal');
  const success = extra(record, 'defenseSuccess');
  if (total <= 0) return '0%';
  return `${accuracyPercent(success, total)}%`;
}

function formatSurvivalMs(ms: number): string {
  return `${formatNumber(Math.round(ms / 100) / 10, 1)} 秒`;
}

/** 统一结果页文案：按记录所属模式输出标题、判定原因与统计项 */
export function buildModeResultView(record: FightRecord, opponentName?: string): ModeResultView {
  const definition = getModeDefinition(record.mode);
  const opponent = opponentName ?? modeOpponentName(record.mode, record.difficulty);
  const { stats, outcome } = record;
  const eyebrow = definition.resultEyebrow;

  switch (record.mode) {
    case 'training': {
      return {
        eyebrow,
        word: 'TRAINED',
        title: '训练完成 · COMPLETE',
        outcome,
        reason: '训练时间到',
        sub: `沙袋训练 · 重型沙袋 ${opponent} · 用时 ${formatCountdown(record.durationMs)} · 出拳 ${stats.punchesThrown} 次`,
        statItems: [
          { label: '出拳次数', value: String(stats.punchesThrown) },
          { label: '命中沙袋', value: String(stats.punchesLanded) },
          { label: '命中率', value: `${stats.accuracy}%` },
          { label: '最快拳速', value: `${formatNumber(extra(record, 'bestSpeed'), 2)} 身位/秒` },
          { label: '平均拳速', value: `${formatNumber(extra(record, 'avgSpeed'), 2)} 身位/秒` },
          { label: '最高连击', value: String(stats.maxCombo) },
          { label: '累计伤害', value: String(Math.round(stats.damageDealt)) },
        ],
      };
    }
    case 'defense': {
      const win = outcome === 'win';
      return {
        eyebrow,
        word: win ? 'DEFENDED' : 'BREACHED',
        title: win ? '防守成功 · CLEAR' : '防线失守 · FAILED',
        outcome,
        reason: win ? '撑满时长 · 防守成功' : 'HP 归零 · 防守失败',
        sub: profileLine(record, opponent),
        statItems: [
          { label: '防守成功', value: String(extra(record, 'defenseSuccess')) },
          { label: '完整格挡', value: String(extra(record, 'fullBlocks')) },
          { label: '半格挡', value: String(extra(record, 'halfBlocks')) },
          { label: '闪避成功', value: String(stats.dodges) },
          { label: '失误次数', value: String(Math.max(0, extra(record, 'defenseTotal') - extra(record, 'defenseSuccess'))) },
          { label: '最大连防', value: String(extra(record, 'maxStreak', stats.maxCombo)) },
          { label: '防守成功率', value: defenseRatio(record) },
          { label: '承受伤害', value: String(Math.round(stats.damageTaken)) },
        ],
      };
    }
    case 'survival': {
      const survived = outcome === 'win';
      const wave = extra(record, 'wave', 1);
      const survivedMs = extra(record, 'survivalMs', record.durationMs);
      return {
        eyebrow,
        word: survived ? 'SURVIVED' : 'RUN OVER',
        title: survived ? '生存完成 · SURVIVED' : '挑战结束 · RUN OVER',
        outcome,
        reason: survived ? '撑满 5 分钟 · 极限生存' : `止步第 ${wave} 波 · HP 归零`,
        sub: `${profileLine(record, opponent)} · 到达第 ${wave} 波`,
        statItems: [
          { label: '坚持时间', value: formatSurvivalMs(survivedMs) },
          { label: '到达波次', value: `第 ${wave} 波` },
          { label: '防守成功', value: String(extra(record, 'defenseSuccess')) },
          { label: '失误次数', value: String(Math.max(0, extra(record, 'defenseTotal') - extra(record, 'defenseSuccess'))) },
          { label: '完整格挡', value: String(extra(record, 'fullBlocks')) },
          { label: '半格挡', value: String(extra(record, 'halfBlocks')) },
          { label: '闪避成功', value: String(stats.dodges) },
          { label: '最大连防', value: String(extra(record, 'maxStreak', stats.maxCombo)) },
        ],
      };
    }
    case 'combo': {
      const clear = outcome === 'win';
      const done = extra(record, 'sequencesDone');
      const total = extra(record, 'sequencesTotal');
      const mistakes = extra(record, 'mistakes');
      return {
        eyebrow,
        word: clear ? 'COMBO CLEAR' : 'TIME UP',
        title: clear ? '全部完成 · CLEAR' : '时间到 · FAILED',
        outcome,
        reason: clear ? `完成全部 ${total} 组组合` : `完成 ${done}/${total} 组 · 时间到`,
        sub: `连击挑战 · 用时 ${formatCountdown(record.durationMs)} · 完成 ${done}/${total} 组 · 失误 ${mistakes} 次`,
        statItems: [
          { label: '完成组合', value: `${done} / ${total}` },
          { label: '命中步数', value: String(stats.punchesLanded) },
          { label: '出拳次数', value: String(stats.punchesThrown) },
          { label: '命中率', value: `${stats.accuracy}%` },
          { label: '最高连击', value: String(stats.maxCombo) },
          { label: '失误次数', value: String(mistakes) },
        ],
      };
    }
    case 'rhythm': {
      const accuracy = extra(record, 'rhythmAccuracy');
      const grade = rhythmGrade(accuracy);
      const word =
        outcome === 'win' ? 'RHYTHM STAR' : outcome === 'draw' ? 'STEADY BEAT' : 'OFF BEAT';
      const title =
        outcome === 'win'
          ? '节奏大师 · WIN'
          : outcome === 'draw'
            ? '节拍稳住 · DRAW'
            : '节奏迷失 · LOSE';
      return {
        eyebrow,
        word,
        title,
        outcome,
        reason: `准确度 ${formatNumber(accuracy, 1)}% · 评级 ${grade}`,
        sub: `${RHYTHM_BPM} BPM · ${RHYTHM_TOTAL_BEATS} 拍 · 用时 ${formatCountdown(record.durationMs)} · 最高连击 ${stats.maxCombo}`,
        statItems: [
          { label: '准确度', value: `${formatNumber(accuracy, 1)}%` },
          { label: '评级', value: grade },
          { label: 'PERFECT', value: String(extra(record, 'perfect')) },
          { label: 'GOOD', value: String(extra(record, 'good')) },
          { label: 'MISS', value: String(extra(record, 'miss')) },
          { label: '最高连击', value: String(stats.maxCombo) },
          { label: '出拳次数', value: String(stats.punchesThrown) },
        ],
      };
    }
    case 'classic':
    default: {
      const reason = record.finishReason === 'ko' ? 'KO 终结' : '时间到 · 点数判定';
      const win = outcome === 'win';
      const lose = outcome === 'lose';
      return {
        eyebrow,
        word: win ? 'VICTORY' : lose ? 'DEFEAT' : 'DRAW',
        title: win ? '胜利！WIN' : lose ? '落败 · LOSE' : '平局 · DRAW',
        outcome,
        reason,
        sub: profileLine(record, opponent),
        statItems: [
          { label: '出拳次数', value: String(stats.punchesThrown) },
          { label: '命中次数', value: String(stats.punchesLanded) },
          { label: '命中率', value: `${stats.accuracy}%` },
          { label: '格挡成功', value: String(stats.blocks) },
          { label: '闪避成功', value: String(stats.dodges) },
          { label: '最大连击', value: String(stats.maxCombo) },
          { label: '造成伤害', value: String(Math.round(stats.damageDealt)) },
          { label: '承受伤害', value: String(Math.round(stats.damageTaken)) },
        ],
      };
    }
  }
}
