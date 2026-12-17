import {
  ACTION_EVENT_TYPES,
  ACTION_LABELS,
  RECOGNITION_STATUS_LABELS,
  type ActionEventType,
  type HandDebugState,
  type HandPhase,
  type ModelStatus,
  type PoseDelegate,
  type RecognitionStatus,
} from '../../vision/types';
import type { VisionDebugSnapshot } from '../../vision/visionLoop';
import { Button } from '../Button';
import { cn } from '../../shared/cn';
import styles from './VisionDebugPanel.module.css';

type CameraStatusAttr = 'idle' | 'starting' | 'ready' | 'error';

export interface VisionDebugPanelProps {
  debug: VisionDebugSnapshot;
  recognitionStatus: RecognitionStatus;
  cameraStatus: CameraStatusAttr;
  cameraStatusText: string;
  cameraDetail: string | null;
  modelStatus: ModelStatus;
  delegate: PoseDelegate | null;
  loadMs: number;
  loopRunning: boolean;
  onResetCounts: () => void;
}

const GUARD_LABELS: Record<'none' | 'half' | 'full', string> = {
  none: '无格挡',
  half: '半格挡 · 单手高位',
  full: '完整格挡 · 双手高位',
};

const PHASE_LABELS: Record<HandPhase, string> = {
  inactive: '未追踪',
  ready: '收拳就绪',
  extended: '前伸 / 未收拳',
  cooldown: '冷却中',
};

const HOOK_PHASE_LABELS: Record<HandPhase, string> = {
  inactive: '未追踪',
  ready: '本侧就绪',
  extended: '挥出 / 未收回',
  cooldown: '冷却中',
};

function pct(value: number): string {
  const clamped = value < 0 ? 0 : value > 1 ? 1 : value;
  return `${Math.round(clamped * 100)}%`;
}

function signed(value: number, digits = 2): string {
  const text = value.toFixed(digits);
  return value > 0 ? `+${text}` : text;
}

function statusTone(status: RecognitionStatus): string {
  switch (status) {
    case 'tracking':
      return styles.toneGreen ?? '';
    case 'ready':
      return styles.toneCyan ?? '';
    case 'model-loading':
    case 'low-confidence':
    case 'no-person':
      return styles.toneAmber ?? '';
    case 'error':
      return styles.toneRed ?? '';
    default:
      return '';
  }
}

function cameraTone(status: CameraStatusAttr): string {
  if (status === 'ready') return styles.toneGreen ?? '';
  if (status === 'starting') return styles.toneAmber ?? '';
  if (status === 'error') return styles.toneRed ?? '';
  return '';
}

function modelStatusText(status: ModelStatus, delegate: PoseDelegate | null, loadMs: number): string {
  if (status === 'ready') {
    const delegateText = delegate === 'GPU' ? 'GPU 加速' : delegate === 'CPU' ? 'CPU 回退' : '—';
    return `已就绪 · ${delegateText} · ${Math.round(loadMs)}ms`;
  }
  if (status === 'loading') return '加载本地 WASM 与模型…';
  if (status === 'error') return '加载失败';
  return '尚未加载';
}

function HandCard({
  side,
  title,
  hand,
}: {
  side: 'left' | 'right';
  title: string;
  hand: HandDebugState;
}) {
  return (
    <div
      className={cn(styles.handCard, side === 'left' ? styles.handLeft : styles.handRight)}
      data-testid={`vision-${side}-hand`}
      data-valid={hand.valid}
    >
      <div className={styles.handHead}>
        <span className={styles.handTitle}>
          <i aria-hidden="true" />
          {title}
        </span>
        <span className={cn(styles.validTag, hand.valid ? styles.validOk : styles.validBad)}>
          {hand.valid ? '追踪中' : '无效 / 低可见度'}
        </span>
      </div>

      <div
        className={styles.wristRow}
        data-testid={`vision-${side}-wrist`}
        data-valid={hand.valid}
        data-x={hand.wristX.toFixed(3)}
        data-y={hand.wristY.toFixed(3)}
      >
        <span className={styles.wristLabel}>手腕坐标（镜像归一化）</span>
        <span className={styles.wristCoord}>
          X <b>{hand.wristX.toFixed(3)}</b> · Y <b>{hand.wristY.toFixed(3)}</b> · Z{' '}
          <b>{hand.wristZ.toFixed(2)}</b>
        </span>
      </div>

      <dl className={styles.handGrid}>
        <div>
          <dt>可见度</dt>
          <dd>{pct(hand.visibility)}</dd>
        </div>
        <div>
          <dt>肘伸展比</dt>
          <dd>
            {pct(hand.extension)} <small>{Math.round(hand.elbowAngle)}°</small>
          </dd>
        </div>
        <div>
          <dt>手腕速度</dt>
          <dd>
            {hand.speed.toFixed(2)} <small>T/s</small>
          </dd>
        </div>
        <div>
          <dt>前向速度</dt>
          <dd>
            {hand.forwardSpeed.toFixed(2)} <small>T/s</small>
          </dd>
        </div>
        <div>
          <dt>前伸距离</dt>
          <dd>{hand.forward.toFixed(2)}</dd>
        </div>
        <div>
          <dt>抬升高度</dt>
          <dd>{signed(hand.rise)}</dd>
        </div>
        <div>
          <dt>格挡高位</dt>
          <dd className={hand.guardHigh ? styles.yesText : styles.noText}>
            {hand.guardHigh ? '是' : '否'}
          </dd>
        </div>
        <div>
          <dt>出拳状态</dt>
          <dd>
            {PHASE_LABELS[hand.punchPhase]}
            {hand.cooldownLeftMs > 0 ? (
              <small> {Math.ceil(hand.cooldownLeftMs)}ms</small>
            ) : null}
          </dd>
        </div>
        <div>
          <dt>向内坐标</dt>
          <dd>
            {signed(hand.inward)} <small>S</small>
          </dd>
        </div>
        <div>
          <dt>横摆速度</dt>
          <dd>
            {signed(hand.lateralSpeed)} <small>S/s</small>
          </dd>
        </div>
        <div>
          <dt>横移幅度</dt>
          <dd>
            {hand.inwardAmp.toFixed(2)} <small>S</small>
          </dd>
        </div>
        <div>
          <dt>肘部前摆</dt>
          <dd>{hand.elbowDrive.toFixed(2)}</dd>
        </div>
        <div>
          <dt>肩部转动</dt>
          <dd>{signed(hand.shoulderTwist)}</dd>
        </div>
        <div>
          <dt>勾拳状态</dt>
          <dd>
            {HOOK_PHASE_LABELS[hand.hookPhase]}
            {hand.hookCooldownLeftMs > 0 ? (
              <small> {Math.ceil(hand.hookCooldownLeftMs)}ms</small>
            ) : null}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function VisionDebugPanel({
  debug,
  recognitionStatus,
  cameraStatus,
  cameraStatusText,
  cameraDetail,
  modelStatus,
  delegate,
  loadMs,
  loopRunning,
  onResetCounts,
}: VisionDebugPanelProps) {
  const current: ActionEventType | null = debug.currentAction;
  const confidence = Math.max(0, Math.min(1, debug.lastConfidence));
  const handValid = debug.left.valid || debug.right.valid;

  return (
    <section
      className={styles.panel}
      aria-label="动作识别调试面板"
      data-testid="vision-debug-panel"
    >
      <header className={styles.head}>
        <div>
          <span className="eyebrow">LIVE DEBUG</span>
          <h2 className={styles.title}>识别调试面板</h2>
        </div>
        <span
          className={cn(styles.statusChip, statusTone(recognitionStatus))}
          data-testid="vision-recognition-status"
          data-status={recognitionStatus}
        >
          <i aria-hidden="true" />
          {RECOGNITION_STATUS_LABELS[recognitionStatus]}
        </span>
      </header>

      <div className={styles.metaRow}>
        <div className={styles.metaCell}>
          <span className={styles.metaLabel}>摄像头运行状态</span>
          <span
            className={cn(styles.metaValue, cameraTone(cameraStatus))}
            data-testid="vision-camera-status"
            data-status={cameraStatus}
          >
            <i aria-hidden="true" />
            {cameraStatusText}
          </span>
          {cameraDetail ? <span className={styles.metaSub}>{cameraDetail}</span> : null}
        </div>
        <div className={styles.metaCell}>
          <span className={styles.metaLabel}>姿态模型 · MediaPipe Pose</span>
          <span
            className={styles.metaValue}
            data-testid="vision-model-info"
            data-status={modelStatus}
            data-delegate={delegate ?? 'none'}
          >
            {modelStatusText(modelStatus, delegate, loadMs)}
          </span>
          <span className={styles.metaSub}>
            {loopRunning ? '识别循环运行中（requestAnimationFrame）' : '识别循环未运行'}
          </span>
        </div>
      </div>

      <div className={styles.coreGrid}>
        <div className={styles.coreCell}>
          <span className={styles.metaLabel}>当前动作</span>
          <span
            className={cn(styles.actionValue, current ? styles.actionActive : '')}
            data-testid="vision-current-action"
            data-action={current ?? 'none'}
          >
            {current ? `${ACTION_LABELS[current].zh} · ${ACTION_LABELS[current].en}` : '无'}
          </span>
          <span className={styles.metaSub}>
            {current === 'GUARD'
              ? '双手高位保持中'
              : current
                ? `${Math.round(debug.currentActionAgeMs)}ms 前触发`
                : handValid
                  ? '等待动作'
                  : '等待人体进入画面'}
          </span>
        </div>
        <div className={styles.coreCell}>
          <span className={styles.metaLabel}>识别置信度（最近触发）</span>
          <span
            className={styles.confValue}
            data-testid="vision-confidence"
            data-value={confidence.toFixed(3)}
          >
            {Math.round(confidence * 100)}
            <small>%</small>
          </span>
          <span className={styles.meter} aria-hidden="true">
            <i style={{ width: `${confidence * 100}%` }} />
          </span>
        </div>
      </div>

      <div className={styles.guardBlock} data-testid="vision-guard-level" data-level={debug.guardLevel}>
        <div className={styles.guardTop}>
          <span className={styles.metaLabel}>格挡状态</span>
          <span className={cn(styles.guardValue, debug.guardLevel === 'full' && styles.guardFull)}>
            {GUARD_LABELS[debug.guardLevel]}
          </span>
        </div>
        <div className={styles.guardMeta}>
          <span>
            单手高位：左 <b>{debug.left.guardHigh ? '是' : '否'}</b> · 右{' '}
            <b>{debug.right.guardHigh ? '是' : '否'}</b>
          </span>
          <span>
            原始判定 {GUARD_LABELS[debug.guardRawLevel]} · 格挡置信度{' '}
            {pct(debug.guardConfidence)}
          </span>
        </div>
        <span className={styles.holdBar} aria-hidden="true">
          <i style={{ width: `${Math.round(debug.guardHoldProgress * 100)}%` }} />
        </span>
        <span className={styles.metaSub}>
          保持进度 {pct(debug.guardHoldProgress)}（需稳定保持后才会触发 GUARD）
        </span>
      </div>

      <div className={styles.torsoRow}>
        <div>
          <span className={styles.metaLabel}>躯干偏移（肩宽倍数）</span>
          <span className={styles.monoValue} data-testid="vision-torso-offset" data-value={debug.torsoOffset.toFixed(3)}>
            {signed(debug.torsoOffset)} <small>S</small>
          </span>
        </div>
        <div>
          <span className={styles.metaLabel}>横移速度</span>
          <span className={styles.monoValue}>{signed(debug.torsoSpeed)} <small>S/s</small></span>
        </div>
        <div>
          <span className={styles.metaLabel}>闪避武装 / 冷却</span>
          <span className={styles.monoValue}>
            {debug.dodgeArmed ? '已武装' : '待回中'}
            <small> {debug.dodgeCooldownLeftMs > 0 ? `${Math.ceil(debug.dodgeCooldownLeftMs)}ms` : ''}</small>
          </span>
        </div>
        <div>
          <span className={styles.metaLabel}>躯干可见度</span>
          <span className={styles.monoValue}>{pct(debug.bodyConfidence)}</span>
        </div>
      </div>

      <div className={styles.sectionHead}>
        <div>
          <span className="eyebrow">COUNTERS</span>
          <h3 className={styles.sectionTitle}>动作触发次数</h3>
        </div>
        <Button variant="ghost" size="sm" onClick={onResetCounts} data-testid="vision-reset-counts">
          清零计数
        </Button>
      </div>
      <div className={styles.countGrid}>
        {ACTION_EVENT_TYPES.map((type) => (
          <div key={type} className={styles.countTile} data-event={type}>
            <span className={styles.countZh}>{ACTION_LABELS[type].zh}</span>
            <span className={styles.countEn}>{type}</span>
            <span className={styles.countNum} data-testid={`vision-count-${type}`}>
              {debug.counts[type]}
            </span>
          </div>
        ))}
      </div>

      <div className={styles.sectionHead}>
        <div>
          <span className="eyebrow">HANDS</span>
          <h3 className={styles.sectionTitle}>左右手腕特征</h3>
        </div>
        <span className={styles.sectionNote}>坐标：镜像画面，左上角原点 0..1</span>
      </div>
      <div className={styles.handsGrid}>
        <HandCard side="left" title="左手 · LEFT" hand={debug.left} />
        <HandCard side="right" title="右手 · RIGHT" hand={debug.right} />
      </div>

      <div className={styles.sectionHead}>
        <div>
          <span className="eyebrow">PERFORMANCE</span>
          <h3 className={styles.sectionTitle}>帧率与性能监控</h3>
        </div>
        <span className={styles.sectionNote}>识别独立于游戏渲染</span>
      </div>
      <div className={styles.perfGrid}>
        <div className={styles.perfTile}>
          <span className={styles.metaLabel}>循环帧率 rAF</span>
          <span
            className={styles.perfNum}
            data-testid="vision-perf-loop-fps"
            data-value={debug.perf.loopFps.toFixed(1)}
          >
            {debug.perf.loopFps.toFixed(1)} <small>FPS</small>
          </span>
        </div>
        <div className={styles.perfTile}>
          <span className={styles.metaLabel}>姿态识别帧率</span>
          <span
            className={styles.perfNum}
            data-testid="vision-perf-detection-fps"
            data-value={debug.perf.detectionFps.toFixed(1)}
          >
            {debug.perf.detectionFps.toFixed(1)} <small>FPS</small>
          </span>
        </div>
        <div className={styles.perfTile}>
          <span className={styles.metaLabel}>模型推理耗时</span>
          <span
            className={styles.perfNum}
            data-testid="vision-perf-inference"
            data-value={debug.perf.inferenceMs.toFixed(2)}
          >
            {debug.perf.inferenceMs.toFixed(1)} <small>ms · 峰 {debug.perf.inferenceMaxMs.toFixed(1)}</small>
          </span>
        </div>
        <div className={styles.perfTile}>
          <span className={styles.metaLabel}>动作判定耗时</span>
          <span
            className={styles.perfNum}
            data-testid="vision-perf-process"
            data-value={debug.perf.processMs.toFixed(2)}
          >
            {debug.perf.processMs.toFixed(2)} <small>ms</small>
          </span>
        </div>
      </div>
    </section>
  );
}
