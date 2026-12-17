import type { FightSnapshot } from '../../game/core/types';
import { formatCountdown } from '../../shared/format';
import { Button } from '../Button';
import { ArrowLeftIcon, PlayIcon, RestartIcon } from '../icons';
import { Modal } from '../Modal';
import styles from './FightOverlays.module.css';

export interface PauseOverlayProps {
  snapshot: FightSnapshot;
  onResume: () => void;
  onRestart: () => void;
  onExit: () => void;
}

export function PauseOverlay({ snapshot, onResume, onRestart, onExit }: PauseOverlayProps) {
  return (
    <Modal
      size="md"
      eyebrow="PAUSED · 对局冻结"
      title="战斗暂停"
      onClose={onResume}
      closeOnEsc={false}
      dismissOnBackdrop={false}
      testId="pause-overlay"
      ariaLabel="战斗暂停"
      footer={
        <div className={styles.actions}>
          <Button variant="ghost" icon={<ArrowLeftIcon />} onClick={onExit} data-testid="pause-home-button">
            返回首页
          </Button>
          <Button
            variant="secondary"
            icon={<RestartIcon />}
            onClick={onRestart}
            data-testid="pause-restart-button"
          >
            重新开始
          </Button>
          <Button
            variant="primary"
            icon={<PlayIcon />}
            hotkey="Esc"
            onClick={onResume}
            data-testid="pause-resume-button"
          >
            继续战斗
          </Button>
        </div>
      }
    >
      <p className={styles.lead}>
        计时、AI 与判定均已冻结。按 <kbd>Esc</kbd> 或 <kbd>P</kbd> 也可以直接继续，重新开始会放弃当前这一局。
      </p>
      <div className={styles.scoreStrip}>
        <div className={styles.stripSide}>
          <span className={styles.stripLabel}>{snapshot.player.name}</span>
          <span className={styles.stripValue} data-testid="pause-player-score">
            {snapshot.player.score}
            <small> PTS</small>
          </span>
        </div>
        <div className={styles.stripMid}>
          <span className={styles.stripLabel}>剩余时间</span>
          <span className={styles.stripTimer} data-testid="pause-timer">
            {formatCountdown(snapshot.timeLeftMs)}
          </span>
        </div>
        <div className={`${styles.stripSide} ${styles.stripSideRight}`}>
          <span className={styles.stripLabel}>{snapshot.opponent.name}</span>
          <span className={styles.stripValue} data-testid="pause-opponent-score">
            {snapshot.opponent.score}
            <small> PTS</small>
          </span>
        </div>
      </div>
    </Modal>
  );
}
