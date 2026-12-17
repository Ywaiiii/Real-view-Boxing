import { ACTION_LABELS, type ActionEvent, type ActionEventType } from '../../vision/types';
import { Button } from '../Button';
import { cn } from '../../shared/cn';
import styles from './VisionEventLog.module.css';

export interface EventLogEntry {
  id: number;
  event: ActionEvent;
  /** 触发时的本地时钟（Date.now） */
  wallTime: number;
}

export interface VisionEventLogProps {
  entries: EventLogEntry[];
  onClear: () => void;
}

function pad2(value: number): string {
  return value.toString().padStart(2, '0');
}

function formatClock(ms: number): string {
  const date = new Date(ms);
  const centis = Math.floor((date.getMilliseconds() % 1000) / 10);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}.${pad2(centis)}`;
}

function typeTone(type: ActionEventType): string {
  switch (type) {
    case 'PUNCH_LEFT':
    case 'HOOK_LEFT':
      return styles.toneAmber ?? '';
    case 'PUNCH_RIGHT':
    case 'HOOK_RIGHT':
      return styles.toneRed ?? '';
    case 'GUARD':
      return styles.toneGreen ?? '';
    default:
      return styles.toneCyan ?? '';
  }
}

export function VisionEventLog({ entries, onClear }: VisionEventLogProps) {
  return (
    <section className={styles.panel} aria-label="动作事件日志" data-testid="vision-event-log">
      <header className={styles.head}>
        <div>
          <span className="eyebrow">EVENT STREAM</span>
          <h2 className={styles.title}>动作事件日志</h2>
          <p className={styles.note}>
            统一输出：PUNCH_LEFT · PUNCH_RIGHT · HOOK_LEFT · HOOK_RIGHT · GUARD · DODGE_LEFT · DODGE_RIGHT（仅由真实识别触发）
          </p>
        </div>
        <div className={styles.headActions}>
          <span className={styles.countTag} data-testid="vision-event-count">
            {entries.length} 条
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={onClear}
            disabled={entries.length === 0}
            data-testid="vision-clear-events"
          >
            清空日志
          </Button>
        </div>
      </header>

      {entries.length === 0 ? (
        <div className={styles.empty} data-testid="vision-event-empty">
          <span className={styles.emptyMark} aria-hidden="true">
            NO EVENTS YET
          </span>
          <p>
            还没有动作事件。开启摄像头后站到镜头前：先屈肘把双拳护在胸前（再进一步双手抬高保持即触发
            GUARD），然后快速向前伸直左拳或右拳（直拳），或屈肘把拳头从身体一侧沿水平弧线摆过中线（勾拳），或让躯干快速向左
            / 向右横移再回中。
          </p>
        </div>
      ) : (
        <ol className={styles.list} aria-live="polite">
          {entries.map(({ id, event, wallTime }) => {
            const label = ACTION_LABELS[event.type];
            const confidence = Math.max(0, Math.min(1, event.confidence));
            return (
              <li
                key={id}
                className={styles.row}
                data-testid="vision-event-row"
                data-type={event.type}
                data-action-id={event.id ?? ''}
                data-side={event.side ?? 'none'}
                data-confidence={event.confidence.toFixed(3)}
                data-timestamp={event.timestamp.toFixed(1)}
              >
                <div className={styles.rowTop}>
                  <span className={styles.clock}>{formatClock(wallTime)}</span>
                  <span className={cn(styles.typeTag, typeTone(event.type))}>
                    {label.zh}
                    <b>{label.en}</b>
                  </span>
                  <span className={styles.conf}>
                    置信度
                    <b>{Math.round(confidence * 100)}%</b>
                    <i className={styles.confBar} aria-hidden="true">
                      <em style={{ width: `${confidence * 100}%` }} />
                    </i>
                  </span>
                </div>
                <div className={styles.metrics}>
                  <span>
                    速度 <b>{event.metrics.speed.toFixed(2)}</b>
                  </span>
                  <span>
                    伸展 <b>{event.metrics.extension.toFixed(2)}</b>
                  </span>
                  <span>
                    幅度 <b>{event.metrics.amplitude.toFixed(2)}</b>
                  </span>
                  <span>
                    位移 <b>{event.metrics.displacement.toFixed(2)}</b>
                  </span>
                  <span>
                    可见度 <b>{event.metrics.visibility.toFixed(2)}</b>
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
