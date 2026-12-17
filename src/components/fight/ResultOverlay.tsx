import { useEffect, useState } from 'react';
import type { FightRecord } from '../../game/core/stats';
import type { FightOutcome } from '../../game/core/types';
import { buildModeResultView } from '../../game/modes/results';
import { cn } from '../../shared/cn';
import { Button } from '../Button';
import { InputBadge } from '../InputBadge';
import { ArrowLeftIcon, RestartIcon } from '../icons';
import { Modal } from '../Modal';
import styles from './FightOverlays.module.css';

export interface ResultOverlayProps {
  record: FightRecord;
  opponentName?: string;
  onRestart: () => void;
  onExit: () => void;
}

/** 统一结果页只按胜负决定面板配色，文案与统计项全部来自模式结果视图 */
const OUTCOME_PANEL: Record<FightOutcome, string> = {
  win: styles.resultPanelWin ?? '',
  lose: styles.resultPanelLose ?? '',
  draw: styles.resultPanelDraw ?? '',
};

function prefersReducedMotion(): boolean {
  return (
    typeof document !== 'undefined' && document.documentElement.dataset.reduceMotion === 'true'
  );
}

/** 结算分数滚动：data-score 始终是最终值，仅展示文本做缓动计数 */
function useCountUp(target: number, durationMs = 900): number {
  const [value, setValue] = useState(() => (prefersReducedMotion() ? target : 0));

  useEffect(() => {
    if (prefersReducedMotion() || target <= 0) {
      setValue(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      setValue(Math.round(target * eased));
      if (p < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        setValue(target);
      }
    };
    setValue(0);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);

  return value;
}

export function ResultOverlay({ record, opponentName, onRestart, onExit }: ResultOverlayProps) {
  const view = buildModeResultView(record, opponentName);
  const panel = OUTCOME_PANEL[record.outcome];
  const shownScore = useCountUp(record.score);

  const inputNote = record.assist
    ? '成绩仅写入 KEYBOARD 分榜（assist = true），CAMERA 分榜保持独立，不会混合排名。'
    : '本局由摄像头动作识别完成，成绩写入 CAMERA 分榜，与键盘成绩分开排名。';

  return (
    <Modal
      size="lg"
      eyebrow={view.eyebrow}
      title={view.title}
      testId="result-overlay"
      ariaLabel="对战结算"
      className={cn(styles.resultPanel, panel)}
      footer={
        <div className={styles.actions}>
          <Button
            variant="secondary"
            icon={<ArrowLeftIcon />}
            onClick={onExit}
            data-testid="result-home-button"
          >
            返回首页
          </Button>
          <Button
            variant="primary"
            icon={<RestartIcon />}
            onClick={onRestart}
            data-testid="result-restart-button"
          >
            再来一局
          </Button>
        </div>
      }
    >
      <div className={styles.resultBanner} data-outcome={record.outcome} data-testid="result-banner">
        {record.outcome === 'win' ? <span className={styles.resultBurst} aria-hidden="true" /> : null}
        {record.outcome === 'lose' ? <span className={styles.resultScan} aria-hidden="true" /> : null}
        <span className={styles.resultWord}>{view.word}</span>
        <div className={styles.resultMeta}>
          <span className={styles.resultReason} data-testid="result-reason">
            {view.reason}
          </span>
          <span className={styles.resultSub}>{view.sub}</span>
        </div>
        <div className={styles.resultScore} data-testid="result-score" data-score={record.score}>
          <strong>{shownScore}</strong>
          <small>PTS</small>
        </div>
      </div>

      <div className={styles.statGrid} data-testid="result-stats">
        {view.statItems.map((item, index) => (
          <div
            key={item.label}
            className={styles.stat}
            style={{ animationDelay: `${150 + index * 55}ms` }}
          >
            <span className={styles.statLabel}>{item.label}</span>
            <strong className={styles.statValue}>{item.value}</strong>
          </div>
        ))}
      </div>

      <div className={styles.inputNote} data-testid="result-input-note">
        <InputBadge mode={record.inputMode} />
        <p>
          <strong>分榜记录</strong> · {inputNote}
        </p>
      </div>
    </Modal>
  );
}
