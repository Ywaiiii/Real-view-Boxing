import { cn } from '../../shared/cn';
import { ACTION_LABELS, type ActionEvent } from '../../vision/types';
import styles from './RecognitionToast.module.css';

export interface RecognitionToastProps {
  event: ActionEvent | null;
  testId?: string;
  className?: string;
}

/** 识别成功提示：展示最近一次真实识别到的动作、置信度与触发时间 */
export function RecognitionToast({
  event,
  testId = 'recognition-toast',
  className,
}: RecognitionToastProps) {
  if (!event) return null;
  const label = ACTION_LABELS[event.type];
  const confidence = Math.round(Math.max(0, Math.min(1, event.confidence)) * 100);
  return (
    <div
      key={`${event.type}-${event.timestamp}`}
      className={cn(styles.toast, className)}
      data-testid={testId}
      data-event={event.type}
      data-confidence={event.confidence.toFixed(3)}
      role="status"
      aria-live="polite"
    >
      <i className={styles.dot} aria-hidden="true" />
      <span className={styles.prefix}>识别成功</span>
      <strong className={styles.zh}>{label.zh}</strong>
      <span className={styles.en}>{label.en}</span>
      <span className={styles.conf}>置信度 {confidence}%</span>
    </div>
  );
}
