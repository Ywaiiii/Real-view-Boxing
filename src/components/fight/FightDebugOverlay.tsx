import type { GloveHandDebug, GloveRuntimeDebug } from '../../vision/glove/GloveRuntime';
import { ACTION_LABELS } from '../../vision/types';
import type { VisionDebugSnapshot } from '../../vision/visionLoop';
import styles from './FightDebugOverlay.module.css';

export interface FightDebugOverlayProps {
  gameFps: number;
  visionDebug: VisionDebugSnapshot | null;
  gloveDebug: GloveRuntimeDebug | null;
}

function pos(x: number, y: number): string {
  return `(${x.toFixed(2)}, ${y.toFixed(2)})`;
}

function wristText(hand: VisionDebugSnapshot['left'] | null | undefined): string {
  if (!hand || !hand.valid) return '未检测';
  return pos(hand.wristX, hand.wristY);
}

function gloveText(hand: GloveHandDebug | null | undefined): { main: string; note: string } {
  if (!hand || !hand.valid) return { main: '未追踪', note: '' };
  return {
    main: `${pos(hand.actualX, hand.actualY)} · 深 ${hand.actualDepth.toFixed(2)}`,
    note: hand.guardHold
      ? '格挡保持'
      : hand.predicted
        ? `外推 +${Math.round(hand.predictionMs)}ms`
        : '',
  };
}

/**
 * CAMERA 模式实时调试面板（只读，不拦截操作）：
 * 摄像头识别帧率 / 游戏 FPS / 识别耗时 / 动作识别结果 / 左右手腕位置 / 左右拳套位置 / 端到端延迟。
 * 数据全部来自真实链路（PerfMonitor + ActionRecognizer 调试态 + GloveRuntime 快照），无任何模拟值。
 */
export function FightDebugOverlay({ gameFps, visionDebug, gloveDebug }: FightDebugOverlayProps) {
  const perf = visionDebug?.perf ?? null;
  const recognitionFps = perf ? Math.round(perf.detectionFps) : null;
  const cameraFps = perf ? Math.round(perf.cameraFps) : null;

  const action = visionDebug?.currentAction ?? null;
  let actionText = '无';
  if (action === 'GUARD') {
    actionText = ACTION_LABELS.GUARD.zh;
  } else if (action !== null && visionDebug) {
    actionText = `${ACTION_LABELS[action].zh} · 置信 ${Math.round(visionDebug.lastConfidence * 100)}%`;
  }

  const leftGlove = gloveText(gloveDebug?.left);
  const rightGlove = gloveText(gloveDebug?.right);
  const frameLat = gloveDebug?.latency.frame ?? null;
  const recognizeLat = gloveDebug?.latency.recognize ?? null;

  return (
    <section className={styles.panel} data-testid="fight-debug" aria-label="实时调试信息">
      <header className={styles.head}>
        <span className={styles.title}>实时调试</span>
        <span className={styles.tag}>仅 CAMERA</span>
      </header>

      <div className={styles.grid}>
        <span className={styles.label}>游戏 FPS</span>
        <span
          className={styles.value}
          data-testid="fight-debug-game-fps"
          data-fps={gameFps}
        >
          {gameFps}
        </span>

        <span className={styles.label}>识别帧率</span>
        <span
          className={styles.value}
          data-testid="fight-debug-recog-fps"
          data-fps={recognitionFps ?? 0}
          data-camera-fps={cameraFps ?? 0}
        >
          {recognitionFps !== null ? recognitionFps : '--'}
          <small className={styles.unit}> 次/秒</small>
        </span>

        <span className={styles.label}>识别耗时</span>
        <span
          className={styles.value}
          data-testid="fight-debug-cost"
          data-inference-ms={perf ? perf.inferenceMs.toFixed(1) : ''}
          data-process-ms={perf ? perf.processMs.toFixed(2) : ''}
        >
          {perf && perf.detectionFps > 0
            ? `推理 ${perf.inferenceMs.toFixed(1)}ms · 后处理 ${perf.processMs.toFixed(1)}ms`
            : '--'}
        </span>

        <span className={styles.label}>动作识别</span>
        <span
          className={`${styles.value} ${action !== null ? styles.hot : ''}`}
          data-testid="fight-debug-action"
          data-action={action ?? ''}
        >
          {actionText}
        </span>

        <span className={styles.label}>左手腕</span>
        <span className={styles.value} data-testid="fight-debug-wrist-left">
          {wristText(visionDebug?.left)}
        </span>

        <span className={styles.label}>右手腕</span>
        <span className={styles.value} data-testid="fight-debug-wrist-right">
          {wristText(visionDebug?.right)}
        </span>

        <span className={styles.label}>左拳套</span>
        <span
          className={`${styles.value} ${styles.wrap}`}
          data-testid="fight-debug-glove-left"
          data-predicted={gloveDebug?.left.valid && gloveDebug.left.predicted ? 'true' : 'false'}
          data-guard-hold={gloveDebug?.left.valid && gloveDebug.left.guardHold ? 'true' : 'false'}
        >
          {leftGlove.main}
          {leftGlove.note ? <em className={styles.predict}>{leftGlove.note}</em> : null}
        </span>

        <span className={styles.label}>右拳套</span>
        <span
          className={`${styles.value} ${styles.wrap}`}
          data-testid="fight-debug-glove-right"
          data-predicted={gloveDebug?.right.valid && gloveDebug.right.predicted ? 'true' : 'false'}
          data-guard-hold={gloveDebug?.right.valid && gloveDebug.right.guardHold ? 'true' : 'false'}
        >
          {rightGlove.main}
          {rightGlove.note ? <em className={styles.predict}>{rightGlove.note}</em> : null}
        </span>

        <span className={styles.label}>帧延迟</span>
        <span
          className={styles.value}
          data-testid="fight-debug-frame-latency"
          data-p95={frameLat && frameLat.count > 0 ? Math.round(frameLat.p95) : ''}
        >
          {frameLat && frameLat.count > 0
            ? `帧→渲染 P95 ${Math.round(frameLat.p95)}ms · n=${frameLat.count}`
            : '采样中'}
        </span>

        <span className={styles.label}>识别延迟</span>
        <span
          className={styles.value}
          data-testid="fight-debug-recognize-latency"
          data-p95={recognizeLat && recognizeLat.count > 0 ? Math.round(recognizeLat.p95) : ''}
        >
          {recognizeLat && recognizeLat.count > 0
            ? `P50 ${Math.round(recognizeLat.p50)}ms · P95 ${Math.round(recognizeLat.p95)}ms · n=${recognizeLat.count}`
            : '采样中'}
        </span>
      </div>
    </section>
  );
}
