import { useState } from 'react';
import type { FightRecord } from '../game/core/stats';
import { DIFFICULTY_PROFILES } from '../game/core/rules';
import type { FightOutcome, GameModeId, InputMode } from '../game/core/types';
import { GAME_MODE_ORDER, getModeDefinition, rhythmGrade } from '../game/modes';
import { formatCountdown, formatDateTime, formatNumber, formatScore } from '../shared/format';
import { cn } from '../shared/cn';
import { useAppStore } from '../store/appStore';
import { Modal } from './Modal';
import { Badge } from './Badge';
import { CameraIcon, KeyboardIcon, TrophyIcon } from './icons';
import styles from './RecordsModal.module.css';

const OUTCOME_LABEL: Record<FightOutcome, string> = {
  win: '胜利',
  lose: '落败',
  draw: '平局',
};

type ModeFilter = GameModeId | 'all';

function extra(record: FightRecord, key: string, fallback = 0): number {
  const value = record.stats.extras?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function reasonLabel(record: FightRecord): string {
  if (record.finishReason === 'ko') return 'KO 终结';
  if (record.finishReason === 'complete') return '完成挑战';
  if (record.mode === 'rhythm') return '时间到 · 节奏判定';
  if (record.mode === 'survival') return '时间到 · 生存结算';
  if (record.mode === 'training') return '训练时间到';
  return '点数判定';
}

/** 分模式统计摘要：经典对战沿用原有六项，其余模式展示各自的专属指标 */
function statItems(record: FightRecord): Array<{ label: string; value: string }> {
  const { stats } = record;
  switch (record.mode) {
    case 'training':
      return [
        { label: '命中率', value: `${stats.accuracy}%` },
        { label: '出拳/命中', value: `${stats.punchesThrown}/${stats.punchesLanded}` },
        { label: '最快拳速', value: formatNumber(extra(record, 'bestSpeed'), 2) },
        { label: '最高连击', value: String(stats.maxCombo) },
        { label: '累计伤害', value: formatNumber(stats.damageDealt) },
      ];
    case 'defense':
      return [
        {
          label: '防守成功',
          value: `${extra(record, 'defenseSuccess')}/${extra(record, 'defenseTotal')}`,
        },
        { label: '完整格挡', value: String(extra(record, 'fullBlocks')) },
        { label: '半格挡', value: String(extra(record, 'halfBlocks')) },
        { label: '闪避', value: String(stats.dodges) },
        { label: '最大连防', value: String(extra(record, 'maxStreak', stats.maxCombo)) },
      ];
    case 'survival':
      return [
        { label: '坚持时间', value: formatCountdown(extra(record, 'survivalMs', record.durationMs)) },
        { label: '到达波次', value: `第 ${extra(record, 'wave', 1)} 波` },
        {
          label: '防守成功',
          value: `${extra(record, 'defenseSuccess')}/${extra(record, 'defenseTotal')}`,
        },
        { label: '闪避', value: String(stats.dodges) },
        { label: '最大连防', value: String(extra(record, 'maxStreak', stats.maxCombo)) },
      ];
    case 'combo':
      return [
        {
          label: '完成组合',
          value: `${extra(record, 'sequencesDone')}/${extra(record, 'sequencesTotal')}`,
        },
        { label: '命中步数', value: String(stats.punchesLanded) },
        { label: '命中率', value: `${stats.accuracy}%` },
        { label: '最高连击', value: String(stats.maxCombo) },
        { label: '失误', value: String(extra(record, 'mistakes')) },
      ];
    case 'rhythm': {
      const accuracy = extra(record, 'rhythmAccuracy');
      return [
        { label: '准确度', value: `${formatNumber(accuracy, 1)}%` },
        { label: '评级', value: rhythmGrade(accuracy) },
        { label: 'PERFECT', value: String(extra(record, 'perfect')) },
        { label: 'GOOD', value: String(extra(record, 'good')) },
        { label: 'MISS', value: String(extra(record, 'miss')) },
        { label: '最高连击', value: String(stats.maxCombo) },
      ];
    }
    case 'classic':
    default:
      return [
        { label: '命中率', value: `${stats.accuracy}%` },
        { label: '出拳/命中', value: `${stats.punchesThrown}/${stats.punchesLanded}` },
        { label: '最大连击', value: String(stats.maxCombo) },
        { label: '格挡', value: String(stats.blocks) },
        { label: '闪避', value: String(stats.dodges) },
        { label: '造成伤害', value: formatNumber(stats.damageDealt) },
      ];
  }
}

function RecordRow({ rank, record }: { rank: number; record: FightRecord }) {
  const profile = DIFFICULTY_PROFILES[record.difficulty];
  const modeDef = getModeDefinition(record.mode);
  return (
    <li className={styles.row} data-testid="record-row" data-mode={record.mode}>
      <span className={styles.rank}>{rank.toString().padStart(2, '0')}</span>
      <div className={styles.outcome}>
        <span className={cn(styles.outcomeLabel, styles[record.outcome])}>
          {OUTCOME_LABEL[record.outcome]} · {record.outcome.toUpperCase()}
        </span>
        <span className={styles.outcomeReason}>{reasonLabel(record)}</span>
      </div>
      <div className={styles.scoreBlock}>
        <span className={styles.scoreValue}>{formatScore(record.score)}</span>
        <span className={styles.scoreLabel}>SCORE</span>
      </div>
      <div className={styles.details}>
        <div className={styles.diffLine}>
          <span className={styles.modeName}>{modeDef.name}</span>
          <span className={styles.diffEn}>{modeDef.englishName}</span>
          {modeDef.usesDifficulty ? (
            <span className={styles.diffText}>
              {profile.label}难度 · {profile.englishLabel}
            </span>
          ) : null}
          <Badge tone={record.assist ? 'red' : 'amber'} size="sm">
            {record.assist ? 'KEYBOARD ASSIST' : 'CAMERA'}
          </Badge>
        </div>
        <div className={styles.statLine}>
          {statItems(record).map((item) => (
            <span key={item.label}>
              {item.label} <b>{item.value}</b>
            </span>
          ))}
        </div>
      </div>
      <span className={styles.date}>{formatDateTime(record.createdAt)}</span>
    </li>
  );
}

export function RecordsModal({ onClose }: { onClose: () => void }) {
  const records = useAppStore((state) => state.records);
  const [tab, setTab] = useState<InputMode>('keyboard');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all');
  const list = records[tab];
  const filtered =
    modeFilter === 'all' ? list : list.filter((record) => record.mode === modeFilter);

  return (
    <Modal
      size="xl"
      eyebrow="RECORD BOOK"
      title="战绩记录"
      onClose={onClose}
      testId="records-modal"
      ariaLabel="战绩记录"
    >
      <div className={styles.tabs} role="tablist" aria-label="分榜切换">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'camera'}
          data-testid="records-tab-camera"
          className={cn(styles.tab, styles.tabCamera, tab === 'camera' && styles.tabActive)}
          onClick={() => setTab('camera')}
        >
          <CameraIcon />
          <span>CAMERA</span>
          <span className={styles.tabCount}>{records.camera.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'keyboard'}
          data-testid="records-tab-keyboard"
          className={cn(styles.tab, styles.tabKeyboard, tab === 'keyboard' && styles.tabActive)}
          onClick={() => setTab('keyboard')}
        >
          <KeyboardIcon />
          <span>KEYBOARD ASSIST</span>
          <span className={styles.tabCount}>{records.keyboard.length}</span>
        </button>
      </div>

      <p className={styles.notice}>
        两个分榜<strong>独立存储、独立排序，绝不混合</strong>。
        {tab === 'camera'
          ? ' CAMERA 只记录由真实视觉动作识别完成的对局。'
          : ' KEYBOARD ASSIST 记录使用键盘完成的对局，按分数从高到低排列。'}
      </p>

      <div className={styles.filters} role="group" aria-label="按模式筛选">
        <button
          type="button"
          className={cn(styles.filterChip, modeFilter === 'all' && styles.filterChipActive)}
          aria-pressed={modeFilter === 'all'}
          data-testid="records-mode-all"
          onClick={() => setModeFilter('all')}
        >
          全部模式
          <span>{list.length}</span>
        </button>
        {GAME_MODE_ORDER.map((id) => {
          const definition = getModeDefinition(id);
          const count = list.filter((record) => record.mode === id).length;
          return (
            <button
              key={id}
              type="button"
              className={cn(styles.filterChip, modeFilter === id && styles.filterChipActive)}
              aria-pressed={modeFilter === id}
              data-testid={`records-mode-${id}`}
              onClick={() => setModeFilter(id)}
            >
              {definition.name}
              <span>{count}</span>
            </button>
          );
        })}
      </div>

      {list.length === 0 ? (
        <div className={styles.empty} data-testid="records-empty" role="tabpanel">
          {tab === 'camera' ? (
            <>
              <CameraIcon />
              <h3>CAMERA 分榜暂无记录</h3>
              <p>
                真实动作识别（MediaPipe Pose 本地推理）已接入对战：在摄像头启动页开启摄像头并等动作模型就绪后，以 CAMERA 模式开战，成绩会单独记录并排名在这里，不会与键盘成绩混合。
              </p>
            </>
          ) : (
            <>
              <TrophyIcon />
              <h3>还没有 KEYBOARD ASSIST 记录</h3>
              <p>完成任意模式的一局游戏后，成绩会自动写入这个分榜。去拳台上打出你的第一场胜利吧。</p>
            </>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className={styles.filterEmpty} data-testid="records-filter-empty" role="tabpanel">
          当前分榜下还没有「{getModeDefinition(modeFilter as GameModeId).name}」的记录。
        </div>
      ) : (
        <ol className={styles.list} data-testid="records-list" role="tabpanel" aria-label={`${tab} 分榜`}>
          {filtered.map((record, index) => (
            <RecordRow key={record.id} rank={index + 1} record={record} />
          ))}
        </ol>
      )}
    </Modal>
  );
}
