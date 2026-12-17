import { DIFFICULTY_PROFILES } from '../../game/core/rules';
import type {
  ComboModeData,
  DefenseModeData,
  DefenseResultKind,
  FightSnapshot,
  GuardLevel,
  InputMode,
  ModeSnapshotData,
  PunchKind,
  RhythmModeData,
  Side,
  SurvivalModeData,
  TrainingModeData,
} from '../../game/core/types';
import { RHYTHM_GOOD_MS } from '../../game/modes/constants';
import type { GameModeDefinition } from '../../game/modes/definitions';
import { cn } from '../../shared/cn';
import { formatCountdown, formatNumber } from '../../shared/format';
import { RECOGNITION_STATUS_SHORT, type RecognitionStatus } from '../../vision/types';
import { InputBadge } from '../InputBadge';
import { PauseIcon } from '../icons';
import hud from './FightHud.module.css';
import styles from './ModeHud.module.css';

export interface ModeHudProps {
  snapshot: FightSnapshot;
  definition: GameModeDefinition;
  inputMode: InputMode;
  /** CAMERA 模式下的实时识别状态；键盘模式不传 */
  visionStatus?: RecognitionStatus | null;
  /** 游戏渲染帧率（实时采样）；不传则不显示帧率监控 */
  fps?: number;
  /** CAMERA 模式下的姿态识别帧率 */
  visionFps?: number | null;
  showHints: boolean;
  withPip?: boolean;
  canPause: boolean;
  onPause: () => void;
}

const HAND_LABEL: Record<Side, string> = { left: '左手', right: '右手' };
const KIND_LABEL: Record<PunchKind, string> = { straight: '直拳', hook: '勾拳' };
const HAND_SHORT: Record<Side, string> = { left: '左', right: '右' };
const KIND_SHORT: Record<PunchKind, string> = { straight: '直', hook: '勾' };

const DEFENSE_RESULT_LABEL: Record<DefenseResultKind, string> = {
  full: '完整格挡',
  half: '半格挡',
  dodge: '闪避成功',
  hit: '被击中',
  guardBreak: '破防',
};

function visionChipTone(status: RecognitionStatus): 'live' | 'warn' | 'error' | 'neutral' {
  if (status === 'tracking') return 'live';
  if (status === 'error') return 'error';
  if (status === 'no-person' || status === 'low-confidence') return 'warn';
  return 'neutral';
}

function clampPct(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function guardText(level: GuardLevel): string | null {
  if (level === 'full') return '完整格挡 FULL GUARD';
  if (level === 'half') return '半格挡 HALF GUARD';
  return null;
}

function Stat({
  label,
  value,
  testId,
  dataValue,
}: {
  label: string;
  value: string;
  testId?: string;
  dataValue?: string | number;
}) {
  return (
    <span className={styles.stat} data-testid={testId} data-value={dataValue}>
      <small>{label}</small>
      <strong key={value}>{value}</strong>
    </span>
  );
}

function TrainingStage({ data, snapshot }: { data: TrainingModeData; snapshot: FightSnapshot }) {
  const accuracy =
    data.punchesThrown > 0 ? Math.round((data.punchesLanded / data.punchesThrown) * 100) : 0;
  const lastText =
    data.lastQuality === 'clean'
      ? `CLEAN +${data.lastScoreGain}`
      : data.lastQuality === 'glance'
        ? 'GLANCE 擦碰'
        : '等待出拳';
  const verdictClass =
    data.lastQuality === 'clean'
      ? styles.verdictGood
      : data.lastQuality === 'glance'
        ? styles.verdictBad
        : styles.verdictIdle;

  return (
    <div className={cn(styles.stage, styles.toneAmber)} data-testid="training-panel">
      <div className={styles.stageHead}>
        <span className={styles.stageTitle}>
          沙袋训练 <em>{snapshot.opponent.name}</em>
        </span>
        <span
          key={data.lastEventSerial}
          className={cn(styles.verdict, verdictClass)}
          data-testid="training-last-quality"
          data-quality={data.lastQuality ?? 'none'}
        >
          {lastText}
        </span>
      </div>
      <div className={styles.statRow}>
        <Stat label="出拳" value={String(data.punchesThrown)} testId="training-thrown" />
        <Stat label="命中" value={String(data.punchesLanded)} testId="training-landed" />
        <Stat label="命中率" value={`${accuracy}%`} testId="training-accuracy" dataValue={accuracy} />
        <Stat
          label="最快拳速"
          value={formatNumber(data.bestSpeed, 2)}
          testId="training-best-speed"
          dataValue={data.bestSpeed}
        />
        <Stat
          label="最高连击"
          value={String(snapshot.stats.maxCombo)}
          testId="training-max-combo"
          dataValue={snapshot.stats.maxCombo}
        />
      </div>
    </div>
  );
}

function DefenseStage({
  data,
  mode,
}: {
  data: DefenseModeData | SurvivalModeData;
  mode: 'defense' | 'survival';
}) {
  const incoming = data.incoming;
  const progressPct = incoming ? Math.round(clampPct(incoming.progress * 100)) : 0;
  const lastClass =
    data.lastResult === 'hit' || data.lastResult === 'guardBreak'
      ? styles.verdictBad
      : data.lastResult === null
        ? styles.verdictIdle
        : styles.verdictGood;
  const lastText = data.lastResult
    ? `${DEFENSE_RESULT_LABEL[data.lastResult]}${data.lastScoreGain > 0 ? ` +${data.lastScoreGain}` : ''}`
    : '准备防守';

  return (
    <div
      className={cn(styles.stage, mode === 'survival' ? styles.toneOrange : styles.toneCyan)}
      data-testid="defense-panel"
    >
      <div className={styles.stageHead}>
        <span className={styles.stageTitle}>
          {mode === 'survival' ? `生存挑战 · 第 ${(data as SurvivalModeData).wave} 波` : '防守训练 · 接住每一拳'}
          <em>
            连防 ×{data.streak} · 成功 {data.successes} · 失误 {data.fails}
          </em>
        </span>
        <span
          key={data.lastResultSerial}
          className={cn(styles.verdict, lastClass)}
          data-testid="defense-last-result"
          data-result={data.lastResult ?? 'none'}
        >
          {lastText}
        </span>
      </div>

      <div
        className={cn(styles.incoming, incoming && styles.incomingActive)}
        data-testid="mode-incoming"
        data-hand={incoming?.hand ?? 'none'}
        data-kind={incoming?.kind ?? 'none'}
        data-progress={progressPct}
        data-active={incoming ? 'true' : 'false'}
      >
        {incoming ? (
          <>
            <span
              className={cn(
                styles.incomingHand,
                incoming.hand === 'left' ? styles.handLeft : styles.handRight,
              )}
              key={`${incoming.hand}-${incoming.kind}-${incoming.windupMs}`}
            >
              {HAND_LABEL[incoming.hand]} · {KIND_LABEL[incoming.kind]}
            </span>
            <div className={styles.incomingTrack} aria-hidden="true">
              <div className={styles.incomingFill} style={{ width: `${progressPct}%` }} />
            </div>
            <span className={styles.incomingTip}>举拳格挡 / 上身闪避</span>
          </>
        ) : (
          <span className={styles.incomingIdle}>观察对手前摇 · 准备防守</span>
        )}
      </div>

      <div className={styles.statRow}>
        <span
          className={styles.stat}
          data-testid="defense-streak"
          data-streak={data.streak}
        >
          <small>连防</small>
          <strong key={data.streak}>×{data.streak}</strong>
        </span>
        <span
          className={styles.stat}
          data-testid="defense-success"
          data-success={data.successes}
          data-fails={data.fails}
        >
          <small>防守成功</small>
          <strong key={data.successes}>{data.successes}</strong>
        </span>
        <Stat label="完整格挡" value={String(data.blocksFull)} testId="defense-full-blocks" />
        <Stat label="半格挡" value={String(data.blocksHalf)} testId="defense-half-blocks" />
        <Stat label="闪避" value={String(data.dodges)} testId="defense-dodges" />
        <Stat label="最大连防" value={String(data.maxStreak)} testId="defense-max-streak" />
      </div>
    </div>
  );
}

function ComboStage({ data }: { data: ComboModeData }) {
  const cleared = data.combosDone;
  const lastClass =
    data.lastOutcome === 'wrong'
      ? styles.verdictBad
      : data.lastOutcome === null
        ? styles.verdictIdle
        : styles.verdictGood;
  const lastText =
    data.lastOutcome === 'clear'
      ? '整组完成！'
      : data.lastOutcome === 'correct'
        ? '正确 · 继续下一拳'
        : data.lastOutcome === 'wrong'
          ? '打错了 · 本组重置'
          : '按提示顺序出拳';

  return (
    <div className={cn(styles.stage, styles.toneViolet)} data-testid="combo-panel">
      <div className={styles.stageHead}>
        <span className={styles.stageTitle}>
          第 {data.round + 1} / {data.totalRounds} 组
          <em
            data-testid="combo-progress"
            data-round={data.round}
            data-step={data.step}
            data-combos={cleared}
          >
            进度 {data.step}/{data.sequence.length} · 已完成 {cleared}/{data.totalRounds} 组
          </em>
        </span>
        <span
          key={data.lastOutcomeSerial}
          className={cn(styles.verdict, lastClass)}
          data-testid="combo-last-outcome"
          data-outcome={data.lastOutcome ?? 'none'}
        >
          {lastText}
        </span>
      </div>

      <div className={styles.cueStrip} data-testid="combo-sequence">
        {data.sequence.map((move, index) => {
          const state = index < data.step ? 'done' : index === data.step ? 'current' : 'pending';
          return (
            <span
              key={`${data.combosDone}-${index}-${move.hand}-${move.kind}`}
              className={cn(
                styles.moveChip,
                state === 'done' && styles.moveDone,
                state === 'current' && styles.moveCurrent,
              )}
              data-testid={`combo-move-${index}`}
              data-hand={move.hand}
              data-kind={move.kind}
              data-state={state}
            >
              <b>
                {HAND_SHORT[move.hand]}
                {KIND_SHORT[move.kind]}
              </b>
              <small>{move.kind === 'hook' ? '勾拳' : '直拳'}</small>
            </span>
          );
        })}
      </div>
    </div>
  );
}

function RhythmStage({ data, snapshot }: { data: RhythmModeData; snapshot: FightSnapshot }) {
  const firstPending = data.cues.findIndex((cue) => cue.state === 'pending');
  const focusStart = firstPending === -1 ? Math.max(0, data.cues.length - 6) : Math.max(0, firstPending - 1);
  const windowCues = data.cues.slice(focusStart, focusStart + 6);
  const last = data.lastResult;
  const lastText =
    last === null
      ? '跟上节拍出拳'
      : last.rating === 'perfect'
        ? 'PERFECT'
        : last.rating === 'good'
          ? 'GOOD'
          : 'MISS';
  const deltaText = last ? `${last.deltaMs > 0 ? '+' : ''}${last.deltaMs}ms` : '';
  const lastClass =
    last === null
      ? styles.verdictIdle
      : last.rating === 'perfect'
        ? styles.verdictGold
        : last.rating === 'good'
          ? styles.verdictGood
          : styles.verdictBad;
  const scale = 0.72 + data.beatPhase * 0.5;
  const opacity = 1 - data.beatPhase * 0.75;

  return (
    <div className={cn(styles.stage, styles.toneLime)} data-testid="rhythm-panel">
      <div className={styles.stageHead}>
        <span className={styles.stageTitle}>
          <span
            className={styles.beatDot}
            style={{ transform: `scale(${scale})`, opacity }}
            aria-hidden="true"
            data-testid="rhythm-beat"
            data-beat={data.beatIndex}
            data-phase={data.beatPhase.toFixed(3)}
          />
          {data.bpm} BPM · BEAT {data.beatIndex + 1}
          <em>
            准确度 {formatNumber(data.accuracy, 1)}% · 评级 {data.grade}
          </em>
        </span>
        <span
          key={last?.serial ?? 0}
          className={cn(styles.verdict, lastClass)}
          data-testid="rhythm-last-result"
          data-rating={last?.rating ?? 'none'}
        >
          {lastText}
          {deltaText ? <small>{deltaText}</small> : null}
        </span>
      </div>

      <div className={styles.cueStrip} data-testid="rhythm-cues">
        {windowCues.map((cue) => {
          const active =
            cue.state === 'pending' && Math.abs(snapshot.elapsedMs - cue.timeMs) <= RHYTHM_GOOD_MS;
          return (
            <span
              key={cue.id}
              className={cn(
                styles.moveChip,
                cue.state === 'hit' && styles.cueHit,
                cue.state === 'miss' && styles.cueMiss,
                active && styles.moveCurrent,
                cue.rating === 'perfect' && styles.cuePerfect,
              )}
              data-testid={`rhythm-cue-${cue.id}`}
              data-hand={cue.hand}
              data-kind={cue.kind}
              data-state={cue.state}
              data-rating={cue.rating ?? 'none'}
            >
              <b>
                {HAND_SHORT[cue.hand]}
                {KIND_SHORT[cue.kind]}
              </b>
              <small>
                {cue.state === 'hit'
                  ? cue.rating === 'perfect'
                    ? 'PERFECT'
                    : 'GOOD'
                  : cue.state === 'miss'
                    ? 'MISS'
                    : `第 ${cue.beat + 1} 拍`}
              </small>
            </span>
          );
        })}
      </div>
    </div>
  );
}

function Stage({ snapshot }: { snapshot: FightSnapshot }) {
  const data: ModeSnapshotData | undefined = snapshot.modeData;
  if (!data || data.kind === 'classic') return null;
  switch (data.kind) {
    case 'training':
      return <TrainingStage data={data} snapshot={snapshot} />;
    case 'defense':
      return <DefenseStage data={data} mode="defense" />;
    case 'survival':
      return <DefenseStage data={data} mode="survival" />;
    case 'combo':
      return <ComboStage data={data} />;
    case 'rhythm':
      return <RhythmStage data={data} snapshot={snapshot} />;
    default:
      return null;
  }
}

function Objective({ snapshot }: { snapshot: FightSnapshot }) {
  const data: ModeSnapshotData | undefined = snapshot.modeData;
  if (!data || data.kind === 'classic') return null;

  switch (data.kind) {
    case 'training': {
      const swinging = data.bagSwingLeftMs > 0;
      const leftPct = swinging
        ? clampPct((data.bagSwingLeftMs / Math.max(1, data.bagReboundMs)) * 100)
        : 0;
      return (
        <div
          className={cn(styles.objective, styles.toneAmber)}
          data-testid="training-bag"
          data-swinging={swinging ? 'true' : 'false'}
          data-swing-left={data.bagSwingLeftMs}
          data-state={swinging ? 'swinging' : 'ready'}
        >
          <span className={styles.objTag}>HEAVY BAG</span>
          <strong className={cn(styles.objValue, swinging ? styles.objWarn : styles.objReady)}>
            {swinging ? `回摆中 ${(data.bagSwingLeftMs / 1000).toFixed(2)}s` : '已回正 · 可出拳'}
          </strong>
          <div className={styles.objTrack} aria-hidden="true">
            <div className={styles.objFillAmber} style={{ width: `${leftPct}%` }} />
          </div>
          <small className={styles.objNote}>回摆时出拳只算擦碰并断连击</small>
        </div>
      );
    }
    case 'defense':
      return (
        <div className={cn(styles.objective, styles.toneCyan)} data-testid="defense-objective">
          <span className={styles.objTag}>OPPONENT</span>
          <strong className={styles.objValue}>{snapshot.opponent.name}</strong>
          <small className={styles.objNote}>
            AI 已出拳 {data.totalAttacks} 次 · 连防 {data.streak} / 最高 {data.maxStreak}
          </small>
          <small className={styles.objNote}>格挡 +10 / 半挡 +5 / 闪避 +15 · 连防递增</small>
        </div>
      );
    case 'survival': {
      const d = data as SurvivalModeData;
      return (
        <div
          className={cn(styles.objective, styles.toneOrange)}
          data-testid="survival-objective"
          data-wave={d.wave}
        >
          <span className={styles.objTag}>WAVE</span>
          <strong className={styles.objValue} data-testid="survival-wave" data-wave={d.wave}>
            第 {d.wave} 波
          </strong>
          <small className={styles.objNote}>
            已存活 {formatCountdown(d.survivedMs)} · 每 10 秒提速一波
          </small>
          <small className={styles.objNote}>存活每秒 +3 分 · 连防 {d.streak} / 最高 {d.maxStreak}</small>
        </div>
      );
    }
    case 'combo':
      return (
        <div className={cn(styles.objective, styles.toneViolet)} data-testid="combo-objective">
          <span className={styles.objTag}>SEQUENCE</span>
          <strong className={styles.objValue} data-testid="combo-streak" data-streak={data.streak}>
            连击 ×{data.streak}
          </strong>
          <small className={styles.objNote}>
            最高连击 {data.maxStreak} · 失误 {data.mistakes} 次
          </small>
          <small className={styles.objNote}>整组无失误 +30 · 有失误 +15</small>
        </div>
      );
    case 'rhythm': {
      const d = data as RhythmModeData;
      return (
        <div className={cn(styles.objective, styles.toneLime)} data-testid="rhythm-objective">
          <span className={styles.objTag}>ACCURACY</span>
          <strong
            className={styles.objValue}
            data-testid="rhythm-accuracy"
            data-accuracy={d.accuracy}
          >
            {formatNumber(d.accuracy, 1)}%
          </strong>
          <small className={styles.objNote}>
            <span data-testid="rhythm-grade" data-grade={d.grade}>
              评级 {d.grade}
            </span>
            {' · '}PERFECT {d.perfect} · GOOD {d.good} · MISS {d.miss}
          </small>
          <small className={styles.objNote}>最高连击 {d.maxStreak} · 准确度 ≥60% 过关</small>
        </div>
      );
    }
    default:
      return null;
  }
}

export function ModeHud({
  snapshot,
  definition,
  inputMode,
  visionStatus = null,
  fps,
  visionFps = null,
  showHints,
  withPip = false,
  canPause,
  onPause,
}: ModeHudProps) {
  const modeId = snapshot.mode ?? definition.id;
  const profile = DIFFICULTY_PROFILES[snapshot.difficulty];
  const hints = inputMode === 'camera' ? definition.cameraHints : definition.keyboardHints;
  const visionTone = visionStatus ? visionChipTone(visionStatus) : null;
  const player = snapshot.player;

  const playerHpPct = clampPct((player.hp / player.maxHp) * 100);
  const playerStaminaPct = clampPct((player.stamina / player.maxStamina) * 100);
  const isSurvival = modeId === 'survival';
  const timeLow = !isSurvival && snapshot.timeLeftMs <= 10_000 && snapshot.phase === 'fighting';
  const playerComboActive =
    player.comboHits >= 2 && player.comboExpiresInMs > 0 && snapshot.phase === 'fighting';
  const playerGuard = guardText(player.guardLevel);
  const timerText = isSurvival
    ? formatCountdown(snapshot.elapsedMs)
    : formatCountdown(snapshot.timeLeftMs);

  return (
    <div
      className={cn(hud.hud, styles.root)}
      data-testid="mode-hud"
      data-mode={modeId}
      data-accent={definition.accent}
    >
      <div className={hud.top}>
        <div className={cn(hud.fighter, hud.player)}>
          <div className={hud.nameRow}>
            <span className={hud.corner}>RED CORNER</span>
            <span className={hud.name}>{player.name}</span>
          </div>
          <div className={hud.hpRow}>
            <div
              className={cn(hud.hpTrack, playerHpPct <= 30 && hud.hpLow)}
              role="progressbar"
              aria-label="玩家生命值"
              aria-valuemin={0}
              aria-valuemax={player.maxHp}
              aria-valuenow={Math.ceil(player.hp)}
            >
              <div
                className={hud.hpGhost}
                style={{ width: `${playerHpPct}%` }}
                aria-hidden="true"
              />
              <div
                className={hud.hpFill}
                data-testid="fight-player-hp"
                data-hp={player.hp}
                style={{ width: `${playerHpPct}%` }}
              />
            </div>
            <span className={hud.hpNum}>
              <strong key={Math.ceil(player.hp)}>{Math.ceil(player.hp)}</strong>
              <small>HP</small>
            </span>
          </div>
          <div className={hud.subRow}>
            <div className={hud.staminaWrap}>
              <span className={hud.staminaLabel}>STA</span>
              <div className={hud.staminaTrack}>
                <div
                  className={hud.staminaFill}
                  data-testid="fight-player-stamina"
                  data-stamina={Math.round(player.stamina)}
                  style={{ width: `${playerStaminaPct}%` }}
                />
              </div>
            </div>
            <span className={hud.score} data-testid="fight-player-score" data-score={player.score}>
              <span key={player.score} className={hud.scoreNum}>
                {player.score}
              </span>
              <small>PTS</small>
            </span>
          </div>
          <div className={hud.statusRow}>
            {playerComboActive ? (
              <span
                key={`combo-${player.comboHits}`}
                className={cn(hud.combo, hud.comboRed)}
                data-testid="fight-player-combo"
                data-combo={player.comboHits}
              >
                COMBO ×{player.comboHits}
                <small>+{Math.round((player.comboMultiplier - 1) * 100)}%</small>
              </span>
            ) : null}
            {playerGuard ? (
              <span className={cn(hud.chip, hud.chipGuard)} data-testid="fight-player-guard">
                {playerGuard}
              </span>
            ) : null}
            {player.dodge?.invulnerable ? (
              <span className={cn(hud.chip, hud.chipDodge)} data-testid="fight-player-dodge">
                闪避无敌
              </span>
            ) : null}
            {player.state === 'guardBroken' ? (
              <span className={cn(hud.chip, hud.chipBreak)} data-testid="fight-player-break">
                破防眩晕
              </span>
            ) : null}
          </div>
        </div>

        <div className={hud.center}>
          <span className={hud.roundTag}>
            {definition.englishName} · {definition.name}
          </span>
          <div
            className={cn(hud.timer, timeLow && hud.timerLow)}
            data-testid="fight-timer"
            data-ms={Math.round(snapshot.timeLeftMs)}
            data-elapsed={Math.round(snapshot.elapsedMs)}
          >
            {timerText}
          </div>
          <div className={hud.centerMeta}>
            <span data-testid="fight-input-mode" data-mode={inputMode} className={hud.modeWrap}>
              <InputBadge mode={inputMode} compact />
            </span>
            {visionStatus ? (
              <span
                className={cn(
                  hud.visionChip,
                  visionTone === 'live' && hud.visionLive,
                  visionTone === 'warn' && hud.visionWarn,
                  visionTone === 'error' && hud.visionError,
                )}
                data-testid="fight-vision-status"
                data-status={visionStatus}
              >
                <i className={hud.visionDot} aria-hidden="true" />
                {RECOGNITION_STATUS_SHORT[visionStatus]}
              </span>
            ) : null}
            {fps !== undefined ? (
              <span
                className={cn(
                  hud.fpsChip,
                  fps > 0 && fps < 30 && hud.fpsBad,
                  fps > 0 && fps >= 30 && fps < 48 && hud.fpsWarn,
                )}
                data-testid="fight-fps"
                data-fps={fps}
                title={
                  visionFps !== null && visionFps !== undefined
                    ? `游戏帧率 ${fps} FPS · 姿态识别 ${visionFps} FPS`
                    : `游戏帧率 ${fps} FPS`
                }
              >
                <strong>{fps > 0 ? fps : '--'}</strong>
                <small>FPS</small>
                {visionFps !== null && visionFps !== undefined ? (
                  <em>识别 {visionFps > 0 ? visionFps : '--'}</em>
                ) : null}
              </span>
            ) : null}
            {definition.usesDifficulty ? (
              <span className={hud.diffTag}>
                {profile.label} · {profile.englishLabel}
              </span>
            ) : null}
            <button
              type="button"
              className={hud.pauseBtn}
              onClick={onPause}
              disabled={!canPause}
              aria-label="暂停战斗"
              data-testid="fight-pause-button"
            >
              <PauseIcon style={{ width: 12, height: 12 }} />
              <span>暂停</span>
              <kbd>Esc</kbd>
            </button>
          </div>
        </div>

        <div className={styles.cellRight}>
          <Objective snapshot={snapshot} />
        </div>
      </div>

      <div className={styles.stageWrap} data-testid="mode-stage">
        <Stage snapshot={snapshot} />
      </div>

      {showHints ? (
        <div
          className={cn(
            hud.hints,
            withPip && hud.hintsWithPip,
            withPip && inputMode === 'camera' && hud.hintsWithCameraPip,
          )}
          data-testid="fight-hints"
        >
          {hints.map((hint) => (
            <span key={hint.label} className={hud.hint}>
              {hint.keys ? (
                <span className={hud.hintKeys}>
                  {hint.keys.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </span>
              ) : null}
              <span>{hint.label}</span>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
