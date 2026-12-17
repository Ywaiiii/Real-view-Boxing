import { DIFFICULTY_PROFILES } from '../../game/core/rules';
import type { FightSnapshot, GuardLevel, InputMode } from '../../game/core/types';
import { cn } from '../../shared/cn';
import { formatCountdown } from '../../shared/format';
import { RECOGNITION_STATUS_SHORT, type RecognitionStatus } from '../../vision/types';
import { InputBadge } from '../InputBadge';
import { PauseIcon } from '../icons';
import styles from './FightHud.module.css';

export interface FightHudProps {
  snapshot: FightSnapshot;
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

interface Hint {
  keys?: string[];
  label: string;
}

const KEYBOARD_HINTS: Hint[] = [
  { keys: ['J'], label: '左直拳' },
  { keys: ['K'], label: '右直拳' },
  { keys: ['U'], label: '左勾拳' },
  { keys: ['I'], label: '右勾拳' },
  { keys: ['Space'], label: '完整格挡（按住）' },
  { keys: ['H'], label: '半格挡（按住）' },
  { keys: ['A', 'D'], label: '左闪 / 右闪' },
  { keys: ['S'], label: '下潜' },
  { keys: ['Esc'], label: '暂停' },
];

const CAMERA_HINTS: Hint[] = [
  { label: '左手出拳 · 左直拳' },
  { label: '右手出拳 · 右直拳' },
  { label: '左手横摆 · 左勾拳' },
  { label: '右手横摆 · 右勾拳' },
  { label: '双手举高 · 完整格挡' },
  { label: '单手举高 · 半格挡' },
  { label: '上身左右闪 · 闪避' },
  { keys: ['Esc'], label: '暂停' },
];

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

export function FightHud({
  snapshot,
  inputMode,
  visionStatus = null,
  fps,
  visionFps = null,
  showHints,
  withPip = false,
  canPause,
  onPause,
}: FightHudProps) {
  const profile = DIFFICULTY_PROFILES[snapshot.difficulty];
  const hints = inputMode === 'camera' ? CAMERA_HINTS : KEYBOARD_HINTS;
  const visionTone = visionStatus ? visionChipTone(visionStatus) : null;
  const player = snapshot.player;
  const opponent = snapshot.opponent;

  const playerHpPct = clampPct((player.hp / player.maxHp) * 100);
  const opponentHpPct = clampPct((opponent.hp / opponent.maxHp) * 100);
  const playerStaminaPct = clampPct((player.stamina / player.maxStamina) * 100);
  const opponentStaminaPct = clampPct((opponent.stamina / opponent.maxStamina) * 100);

  const timeLow = snapshot.timeLeftMs <= 10_000 && snapshot.phase === 'fighting';
  const playerComboActive =
    player.comboHits >= 2 && player.comboExpiresInMs > 0 && snapshot.phase === 'fighting';
  const opponentComboActive =
    opponent.comboHits >= 2 && opponent.comboExpiresInMs > 0 && snapshot.phase === 'fighting';
  const playerGuard = guardText(player.guardLevel);
  const opponentGuard = guardText(opponent.guardLevel);

  return (
    <div className={styles.hud} data-testid="fight-hud">
      <div className={styles.top}>
        <div className={cn(styles.fighter, styles.player)}>
          <div className={styles.nameRow}>
            <span className={styles.corner}>RED CORNER</span>
            <span className={styles.name}>{player.name}</span>
          </div>
          <div className={styles.hpRow}>
            <div
              className={cn(styles.hpTrack, playerHpPct <= 30 && styles.hpLow)}
              role="progressbar"
              aria-label="玩家生命值"
              aria-valuemin={0}
              aria-valuemax={player.maxHp}
              aria-valuenow={Math.ceil(player.hp)}
            >
              <div
                className={styles.hpGhost}
                style={{ width: `${playerHpPct}%` }}
                aria-hidden="true"
              />
              <div
                className={styles.hpFill}
                data-testid="fight-player-hp"
                data-hp={player.hp}
                style={{ width: `${playerHpPct}%` }}
              />
            </div>
            <span className={styles.hpNum}>
              <strong key={Math.ceil(player.hp)}>{Math.ceil(player.hp)}</strong>
              <small>HP</small>
            </span>
          </div>
          <div className={styles.subRow}>
            <div className={styles.staminaWrap}>
              <span className={styles.staminaLabel}>STA</span>
              <div className={styles.staminaTrack}>
                <div
                  className={styles.staminaFill}
                  data-testid="fight-player-stamina"
                  data-stamina={Math.round(player.stamina)}
                  style={{ width: `${playerStaminaPct}%` }}
                />
              </div>
            </div>
            <span className={styles.score} data-testid="fight-player-score" data-score={player.score}>
              <span key={player.score} className={styles.scoreNum}>
                {player.score}
              </span>
              <small>PTS</small>
            </span>
          </div>
          <div className={styles.statusRow}>
            {playerComboActive ? (
              <span
                key={`combo-${player.comboHits}`}
                className={cn(styles.combo, styles.comboRed)}
                data-testid="fight-player-combo"
                data-combo={player.comboHits}
              >
                COMBO ×{player.comboHits}
                <small>+{Math.round((player.comboMultiplier - 1) * 100)}%</small>
              </span>
            ) : null}
            {playerGuard ? (
              <span className={cn(styles.chip, styles.chipGuard)} data-testid="fight-player-guard">
                {playerGuard}
              </span>
            ) : null}
            {player.dodge?.invulnerable ? (
              <span className={cn(styles.chip, styles.chipDodge)} data-testid="fight-player-dodge">
                闪避无敌
              </span>
            ) : null}
            {player.state === 'guardBroken' ? (
              <span className={cn(styles.chip, styles.chipBreak)} data-testid="fight-player-break">
                破防眩晕
              </span>
            ) : null}
          </div>
        </div>

        <div className={styles.center}>
          <span className={styles.roundTag}>ROUND 01 · QUICK FIGHT</span>
          <div
            className={cn(styles.timer, timeLow && styles.timerLow)}
            data-testid="fight-timer"
            data-ms={Math.round(snapshot.timeLeftMs)}
          >
            {formatCountdown(snapshot.timeLeftMs)}
          </div>
          <div className={styles.centerMeta}>
            <span data-testid="fight-input-mode" data-mode={inputMode} className={styles.modeWrap}>
              <InputBadge mode={inputMode} compact />
            </span>
            {visionStatus ? (
              <span
                className={cn(
                  styles.visionChip,
                  visionTone === 'live' && styles.visionLive,
                  visionTone === 'warn' && styles.visionWarn,
                  visionTone === 'error' && styles.visionError,
                )}
                data-testid="fight-vision-status"
                data-status={visionStatus}
              >
                <i className={styles.visionDot} aria-hidden="true" />
                {RECOGNITION_STATUS_SHORT[visionStatus]}
              </span>
            ) : null}
            {fps !== undefined ? (
              <span
                className={cn(
                  styles.fpsChip,
                  fps > 0 && fps < 30 && styles.fpsBad,
                  fps > 0 && fps >= 30 && fps < 48 && styles.fpsWarn,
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
            <span className={styles.diffTag}>
              {profile.label} · {profile.englishLabel}
            </span>
            <button
              type="button"
              className={styles.pauseBtn}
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

        <div className={cn(styles.fighter, styles.opponent)}>
          <div className={styles.nameRow}>
            <span className={styles.corner}>AMBER CORNER</span>
            <span className={styles.name}>{opponent.name}</span>
          </div>
          <div className={styles.hpRow}>
            <div
              className={cn(styles.hpTrack, opponentHpPct <= 30 && styles.hpLow)}
              role="progressbar"
              aria-label="对手生命值"
              aria-valuemin={0}
              aria-valuemax={opponent.maxHp}
              aria-valuenow={Math.ceil(opponent.hp)}
            >
              <div
                className={cn(styles.hpGhost, styles.hpGhostRight)}
                style={{ width: `${opponentHpPct}%` }}
                aria-hidden="true"
              />
              <div
                className={cn(styles.hpFill, styles.hpFillOpponent)}
                data-testid="fight-opponent-hp"
                data-hp={opponent.hp}
                style={{ width: `${opponentHpPct}%` }}
              />
            </div>
            <span className={styles.hpNum}>
              <strong key={Math.ceil(opponent.hp)}>{Math.ceil(opponent.hp)}</strong>
              <small>HP</small>
            </span>
          </div>
          <div className={styles.subRow}>
            <div className={styles.staminaWrap}>
              <span className={styles.staminaLabel}>STA</span>
              <div className={styles.staminaTrack}>
                <div
                  className={styles.staminaFill}
                  data-testid="fight-opponent-stamina"
                  data-stamina={Math.round(opponent.stamina)}
                  style={{ width: `${opponentStaminaPct}%` }}
                />
              </div>
            </div>
            <span
              className={cn(styles.score, styles.scoreOpponent)}
              data-testid="fight-opponent-score"
              data-score={opponent.score}
            >
              <span key={opponent.score} className={styles.scoreNum}>
                {opponent.score}
              </span>
              <small>PTS</small>
            </span>
          </div>
          <div className={cn(styles.statusRow, styles.statusRowOpponent)}>
            {opponentComboActive ? (
              <span
                key={`combo-${opponent.comboHits}`}
                className={cn(styles.combo, styles.comboAmber)}
                data-testid="fight-opponent-combo"
                data-combo={opponent.comboHits}
              >
                COMBO ×{opponent.comboHits}
                <small>+{Math.round((opponent.comboMultiplier - 1) * 100)}%</small>
              </span>
            ) : null}
            {opponentGuard ? (
              <span className={cn(styles.chip, styles.chipGuard)} data-testid="fight-opponent-guard">
                {opponentGuard}
              </span>
            ) : null}
            {opponent.state === 'guardBroken' ? (
              <span className={cn(styles.chip, styles.chipBreak)}>破防眩晕</span>
            ) : null}
          </div>
        </div>
      </div>

      {showHints ? (
        <div
          className={cn(
            styles.hints,
            withPip && styles.hintsWithPip,
            withPip && inputMode === 'camera' && styles.hintsWithCameraPip,
          )}
          data-testid="fight-hints"
        >
          {hints.map((hint) => (
            <span key={hint.label} className={styles.hint}>
              {hint.keys ? (
                <span className={styles.hintKeys}>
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
