import { clamp, clamp01 } from '../filters';
import type { GloveHandReading, GloveSide } from './GloveTracker';

export interface GloveRuntimeConfig {
  /** 是否启用短时外推预测补偿 */
  predictionEnabled: boolean;
  /** 最多外推的时长（ms）：从视频帧到达浏览器起算（结果年龄 + 推理管线耗时），封顶于此 */
  maxPredictionMs: number;
  /** 拳套平面 x/y 单次外推的最大位移（归一化拳套平面单位） */
  maxPredictionDistance: number;
  /** 深度单次外推的最大变化（0..1 深度单位） */
  maxPredictionDepth: number;
  /** 旋转单次外推的最大变化（弧度） */
  maxPredictionRotation: number;
  /** x/y 速度低于该值（归一化单位/秒）时不做位置外推，避免静止抖动被放大 */
  predictionMinSpeed: number;
  /** 深度速度低于该值（深度单位/秒）时不做深度外推 */
  predictionMinDepthSpeed: number;
  /** 旋转速度低于该值（弧度/秒）时不做旋转外推 */
  predictionMinRotationSpeed: number;
  /** 超过该时长没有新姿态结果视为追踪丢失（ms） */
  staleAfterMs: number;
  /** 延迟样本环形缓冲容量 */
  latencyCapacity: number;
  /** 拳套基础缩放（深度 = 0 时） */
  baseScale: number;
  /** 深度每增加 1 带来的额外缩放 */
  depthScale: number;
  /** 双手格挡保持：双手同时高位格挡时拳套锁定到格挡姿态仅做轻微摆动，不再逐帧跟随摄像头手部 */
  guardHoldEnabled: boolean;
  /** 双手同时高位格挡需持续多久（ms）才锁定：抬手进入格挡的过程仍然跟手，稳住后才进入保持 */
  guardHoldDelayMs: number;
  /** 保持中手腕平面速度达到该值（归一化单位/秒）视为离开格挡（出拳/勾拳起手），立即恢复跟手 */
  guardLeaveSpeed: number;
  /** 保持中深度速度达到该值（深度单位/秒）视为向前出拳/收拳 */
  guardLeaveDepthSpeed: number;
  /** 保持中旋转速度达到该值（弧度/秒）视为横摆出拳 */
  guardLeaveRotationSpeed: number;
  /** 锁定后从起锁位姿收敛到格挡锚点的时间常数（ms） */
  guardSettleTauMs: number;
  /** 解除保持后从格挡姿态交还给跟手采样的混合时长（ms）：出拳瞬间不跳变，同时迅速回到跟手 */
  guardReleaseBlendMs: number;
}

export const GLOVE_RUNTIME_DEFAULTS: GloveRuntimeConfig = {
  predictionEnabled: true,
  // 30fps 摄像头 + Worker 推理的管线延迟通常在 40–110ms；窗口覆盖一整帧间隔与常见推理耗时
  maxPredictionMs: 140,
  // 上限同时是对“急停过冲”的约束：手已经停住但新帧还在管线里时，外推最多多走这么多
  maxPredictionDistance: 0.1,
  maxPredictionDepth: 0.26,
  maxPredictionRotation: 0.34,
  // 阈值高于静止时关键点抖动的速度（30fps 白噪声下约 x/y 0.35、深度 0.9–1.2、旋转 1.0–1.15），静止几乎不触发外推
  predictionMinSpeed: 0.3,
  predictionMinDepthSpeed: 1.1,
  predictionMinRotationSpeed: 1.3,
  staleAfterMs: 320,
  latencyCapacity: 240,
  baseScale: 0.9,
  depthScale: 0.7,
  guardHoldEnabled: true,
  // 30/60fps 下约 3–5 帧；抬手入格挡期间仍逐帧跟手
  guardHoldDelayMs: 140,
  // 静止噪声速度（30fps 白噪声下 xy ≤ 0.45、深度 ≤ 0.8、旋转 ≤ 1.1）远低于门限；
  // 出拳/勾拳起手第一帧即超线（直拳深度 > 3，勾拳横向 ≈ 1.0）
  guardLeaveSpeed: 0.85,
  guardLeaveDepthSpeed: 2.6,
  guardLeaveRotationSpeed: 3.0,
  guardSettleTauMs: 140,
  guardReleaseBlendMs: 70,
};

/** 双手格挡保持时的拳套锚点姿态（拳套平面归一化坐标，接近双手高位护在脸前的自然投影） */
export const GUARD_HOLD_POSE: Record<
  GloveSide,
  { x: number; y: number; depth: number; rotation: number }
> = {
  left: { x: 0.36, y: 0.4, depth: 0.22, rotation: 0.22 },
  right: { x: 0.64, y: 0.4, depth: 0.22, rotation: -0.22 },
};

/** 保持期间的自身轻摆（呼吸式微微起伏）：幅度远小于真实出拳位移，只是让格挡姿态不僵死 */
const GUARD_SWAY = {
  amplitudeX: 0.007,
  amplitudeY: 0.013,
  amplitudeDepth: 0.016,
  amplitudeRotation: 0.05,
  hzX: 0.31,
  hzY: 0.52,
  hzY2: 0.86,
  hzDepth: 0.45,
  hzDepth2: 0.74,
  hzRotation: 0.38,
} as const;

/** 归一化摆动：起锁时刻（t=0）严格为 0，且任意相位下幅度都在 ±1 内 */
function swayWave(tSec: number, hz: number, phase: number): number {
  const base = Math.sin(phase);
  return (Math.sin(2 * Math.PI * hz * tSec + phase) - base) / (1 + Math.abs(base));
}

/** 管线耗时（视频帧到达 → 结果可用）参与外推的封顶值（ms），防止异常长帧把外推放大 */
const MAX_PIPELINE_LATENCY_MS = 400;

/** 速度达到阈值的该倍数时预测增益升到 1；介于阈值与倍数之间线性过渡，避免噪声刚过线就被全额外推 */
const PREDICTION_FULL_GAIN_MULTIPLE = 2;

function predictionGain(speed: number, minSpeed: number): number {
  return clamp01((speed - minSpeed) / (minSpeed * (PREDICTION_FULL_GAIN_MULTIPLE - 1)));
}

export interface GloveSample {
  /** 追踪有效（本帧看到该手且结果未过期） */
  valid: boolean;
  x: number;
  y: number;
  depth: number;
  rotation: number;
  scale: number;
  /** 目标速度（归一化单位/秒） */
  vx: number;
  vy: number;
  /** 本次采样是否施加了外推预测 */
  predicted: boolean;
  /** 实际外推时长（ms） */
  predictionMs: number;
  /** 实际外推位移（归一化单位） */
  predictionDistance: number;
  /** 最新姿态结果的年龄（ms） */
  ageMs: number;
  /** 处于双手格挡保持：输出是格挡锚点姿态 + 自身轻摆，不跟随摄像头手部 */
  guardHold: boolean;
}

export interface LatencySummary {
  count: number;
  last: number;
  p50: number;
  p95: number;
  max: number;
}

export const EMPTY_LATENCY_SUMMARY: LatencySummary = {
  count: 0,
  last: 0,
  p50: 0,
  p95: 0,
  max: 0,
};

export interface GlovePublishMeta {
  /** 该视频帧到达浏览器主线程的墙钟时间（requestVideoFrameCallback 回调时刻，performance.now） */
  frameArrivedAt: number;
  /** 该帧推理 + 后处理完成的墙钟时间（performance.now） */
  resultAt: number;
  /** VisionLoop 递增帧序号 */
  frameSeq: number;
}

export interface GloveHandDebug {
  tracking: boolean;
  visible: boolean;
  confidence: number;
  /** 滤波后的拳套目标位置（尚未外推） */
  targetX: number;
  targetY: number;
  targetDepth: number;
  rotation: number;
  /** 采样后的实际拳套位置（含外推预测） */
  actualX: number;
  actualY: number;
  actualDepth: number;
  scale: number;
  rawX: number;
  rawY: number;
  rawDepth: number;
  wristX: number;
  wristY: number;
  speed: number;
  accel: number;
  direction: number;
  relX: number;
  relY: number;
  reach: number;
  elbowAngle: number;
  shoulderTwist: number;
  forward: number;
  predicted: boolean;
  predictionMs: number;
  predictionDistance: number;
  onsetAt: number | null;
  updatedAt: number;
  valid: boolean;
  guardHold: boolean;
}

export interface GloveRuntimeDebug {
  published: boolean;
  frameSeq: number;
  resultAgeMs: number;
  predictionEnabled: boolean;
  renderFps: number;
  lastTracking: boolean;
  left: GloveHandDebug;
  right: GloveHandDebug;
  latency: {
    frame: LatencySummary;
    strike: LatencySummary;
    recognize: LatencySummary;
    attack: LatencySummary;
  };
}

class LatencyRing {
  private readonly buf: Float64Array;
  private head = 0;
  private count = 0;

  constructor(capacity: number) {
    this.buf = new Float64Array(Math.max(4, capacity));
  }

  reset(): void {
    this.head = 0;
    this.count = 0;
  }

  push(value: number): void {
    if (!Number.isFinite(value) || value < 0 || value > 5000) return;
    this.buf[this.head] = value;
    this.head = (this.head + 1) % this.buf.length;
    if (this.count < this.buf.length) this.count += 1;
  }

  summary(): LatencySummary {
    const n = this.count;
    if (n === 0) return { ...EMPTY_LATENCY_SUMMARY };
    const arr = Array.from(this.buf.subarray(0, n)).sort((a, b) => a - b);
    const last = this.buf[(this.head - 1 + this.buf.length) % this.buf.length] ?? 0;
    return {
      count: n,
      last,
      p50: percentileSorted(arr, 0.5),
      p95: percentileSorted(arr, 0.95),
      max: arr[n - 1] ?? 0,
    };
  }
}

/** 最近秩百分位（样本有序） */
export function percentileSorted(sorted: readonly number[], p: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const rank = Math.min(n, Math.max(1, Math.ceil(p * n)));
  return sorted[rank - 1] ?? 0;
}

interface RuntimeHand {
  tracking: boolean;
  visible: boolean;
  confidence: number;
  x: number;
  y: number;
  depth: number;
  rotation: number;
  vx: number;
  vy: number;
  vDepth: number;
  vRot: number;
  rawX: number;
  rawY: number;
  rawDepth: number;
  wristX: number;
  wristY: number;
  speed: number;
  accel: number;
  direction: number;
  relX: number;
  relY: number;
  reach: number;
  elbowAngle: number;
  shoulderTwist: number;
  forward: number;
  onsetAt: number | null;
  updatedAt: number;
}

function createRuntimeHand(): RuntimeHand {
  return {
    tracking: false,
    visible: false,
    confidence: 0,
    x: 0.5,
    y: 0.5,
    depth: 0,
    rotation: 0,
    vx: 0,
    vy: 0,
    vDepth: 0,
    vRot: 0,
    rawX: 0.5,
    rawY: 0.5,
    rawDepth: 0,
    wristX: 0.5,
    wristY: 0.5,
    speed: 0,
    accel: 0,
    direction: 0,
    relX: 0,
    relY: 0,
    reach: 0,
    elbowAngle: 0,
    shoulderTwist: 0,
    forward: 0,
    onsetAt: null,
    updatedAt: 0,
  };
}

const RENDER_STAMP_CAPACITY = 240;
const RENDER_WINDOW_MS = 1000;

interface GuardHoldState {
  /** 是否处于双手格挡保持（输出锁定在格挡姿态 + 轻摆） */
  active: boolean;
  /** 起锁时刻（performance.now 同钟） */
  lockAt: number;
  /** 起锁时的跟手位姿：保持输出从它平滑收敛到格挡锚点，锁定瞬间不跳变 */
  startX: number;
  startY: number;
  startDepth: number;
  startRotation: number;
  /** 解除保持后的短时混合：从解除瞬间的保持姿态过渡回跟手采样 */
  releaseMix: boolean;
  releaseAt: number;
  releaseFromX: number;
  releaseFromY: number;
  releaseFromDepth: number;
  releaseFromRotation: number;
}

function createGuardHold(): GuardHoldState {
  return {
    active: false,
    lockAt: 0,
    startX: 0.5,
    startY: 0.5,
    startDepth: 0,
    startRotation: 0,
    releaseMix: false,
    releaseAt: 0,
    releaseFromX: 0.5,
    releaseFromY: 0.5,
    releaseFromDepth: 0,
    releaseFromRotation: 0,
  };
}

/**
 * 拳套运行时桥（A 系统写入端 ↔ 渲染读取端）。
 * - VisionLoop 每完成一帧姿态处理调用 publish()：拷贝跟踪器的滤波目标、时间戳与帧序号；
 * - 渲染循环（Phaser FirstPersonGloves / 同步实验室画布）每帧调用 sample() 读取最新拳套位姿：
 *   不等待下一次推理，按最新姿态结果年龄做有上限的短时外推，推理间隔内依然 60fps 连续运动；
 * - noteRendered() 记录“视频帧到达浏览器 → 该帧姿态驱动拳套完成渲染”的真实延迟样本（P50/P95），
 *   只统计真实测量值，绝不补零或伪造；
 * - 另外维护：动作起始帧的渲染延迟、识别确认延迟（起始帧 → ActionRecognizer 事件）、
 *   攻击启动延迟（起始帧 → 战斗引擎 punchStart）、渲染帧率。
 */
export class GloveRuntime {
  private readonly cfg: GloveRuntimeConfig;
  private readonly hands: Record<GloveSide, RuntimeHand>;
  private readonly samples: Record<GloveSide, GloveSample>;
  private readonly holds: Record<GloveSide, GuardHoldState>;
  /** 双手同时处于高位格挡的起始帧时间；任一手离开即清空 */
  private guardFullSince: number | null = null;
  /** holdPoseAt 的复用输出，避免每帧分配 */
  private readonly holdPoseScratch: Record<
    GloveSide,
    { x: number; y: number; depth: number; rotation: number }
  > = {
    left: { x: 0, y: 0, depth: 0, rotation: 0 },
    right: { x: 0, y: 0, depth: 0, rotation: 0 },
  };

  private published = false;
  private frameArrivedAt = 0;
  private resultAt = 0;
  /** 最新一帧从视频帧到达到结果可用的管线耗时（ms） */
  private pipelineLatencyMs = 0;
  private frameSeq = 0;
  private lastTracking = false;
  private renderedSeq = -1;

  private pendingStrikeSeq = -1;
  private readonly prevOnsetAt: Record<GloveSide, number | null> = { left: null, right: null };
  private readonly lastOnsetAt: Record<GloveSide, number | null> = { left: null, right: null };

  private readonly frameLatency: LatencyRing;
  private readonly strikeLatency: LatencyRing;
  private readonly recognizeLatency: LatencyRing;
  private readonly attackLatency: LatencyRing;

  private readonly renderStamps = new Float64Array(RENDER_STAMP_CAPACITY);
  private renderHead = 0;
  private renderCount = 0;

  constructor(config: Partial<GloveRuntimeConfig> = {}) {
    this.cfg = { ...GLOVE_RUNTIME_DEFAULTS, ...config };
    this.hands = { left: createRuntimeHand(), right: createRuntimeHand() };
    this.samples = {
      left: createIdleSample(),
      right: createIdleSample(),
    };
    this.holds = { left: createGuardHold(), right: createGuardHold() };
    const cap = Math.max(8, Math.floor(this.cfg.latencyCapacity));
    this.frameLatency = new LatencyRing(cap);
    this.strikeLatency = new LatencyRing(cap);
    this.recognizeLatency = new LatencyRing(cap);
    this.attackLatency = new LatencyRing(cap);
  }

  get predictionEnabled(): boolean {
    return this.cfg.predictionEnabled;
  }

  setPredictionEnabled(enabled: boolean): void {
    this.cfg.predictionEnabled = enabled;
  }

  reset(): void {
    for (const side of ['left', 'right'] as const) {
      this.hands[side] = createRuntimeHand();
      this.samples[side] = createIdleSample();
      this.prevOnsetAt[side] = null;
      this.lastOnsetAt[side] = null;
      this.holds[side] = createGuardHold();
    }
    this.guardFullSince = null;
    this.published = false;
    this.frameArrivedAt = 0;
    this.resultAt = 0;
    this.pipelineLatencyMs = 0;
    this.frameSeq = 0;
    this.lastTracking = false;
    this.renderedSeq = -1;
    this.pendingStrikeSeq = -1;
    this.frameLatency.reset();
    this.strikeLatency.reset();
    this.recognizeLatency.reset();
    this.attackLatency.reset();
    this.renderHead = 0;
    this.renderCount = 0;
  }

  /** 清空延迟统计（保留预测开关与最新姿态） */
  resetLatency(): void {
    this.frameLatency.reset();
    this.strikeLatency.reset();
    this.recognizeLatency.reset();
    this.attackLatency.reset();
  }

  /** 发布一帧跟踪结果（由 VisionLoop 在每帧姿态处理后调用） */
  publish(
    left: GloveHandReading,
    right: GloveHandReading,
    meta: GlovePublishMeta,
  ): void {
    this.copyHand(this.hands.left, left);
    this.copyHand(this.hands.right, right);
    this.published = true;
    this.frameArrivedAt = meta.frameArrivedAt;
    this.resultAt = meta.resultAt;
    // 姿态描述的是视频帧到达时的位置：到结果可用为止手又动了这么久，这段时间必须计入外推
    this.pipelineLatencyMs = clamp(meta.resultAt - meta.frameArrivedAt, 0, MAX_PIPELINE_LATENCY_MS);
    this.frameSeq = meta.frameSeq;
    this.lastTracking = left.tracking || right.tracking;

    let onsetChanged = false;
    for (const side of ['left', 'right'] as const) {
      const reading = side === 'left' ? left : right;
      if (reading.onsetAt !== null && reading.onsetAt !== this.prevOnsetAt[side]) {
        this.lastOnsetAt[side] = reading.onsetAt;
        onsetChanged = true;
      }
      this.prevOnsetAt[side] = reading.onsetAt;
    }
    if (onsetChanged && this.lastTracking) {
      this.pendingStrikeSeq = meta.frameSeq;
    }
  }

  /** 最近一次动作起始时间（任意帧，不随动作结束清除；reset 时清空） */
  getLastOnsetAt(side: GloveSide): number | null {
    return this.lastOnsetAt[side];
  }

  /**
   * 双手格挡保持（由 VisionLoop 在每帧识别后调用，传入 ActionRecognizer 本帧的单手高位判定）：
   * - 双手同时处于高位格挡并持续 guardHoldDelayMs 后，两侧拳套锁定到格挡姿态，只保留自身轻微摆动，
   *   不再逐帧跟随摄像头里的手部位置（抬手进入格挡的过程仍然跟手，稳住后才进入保持）；
   * - 任一侧离开高位格挡、追踪丢失，或该侧手腕速度超过离开门限（出拳 / 勾拳起手），
   *   该侧立即解除保持并恢复跟手；另一侧只要仍在高位格挡就继续保持；
   * - 解除后短时混合回跟手采样，避免锁定姿态与真实手位之间跳变。
   */
  noteGuard(leftHigh: boolean, rightHigh: boolean, timestampMs: number): void {
    const cfg = this.cfg;
    if (!cfg.guardHoldEnabled) return;
    const ts = timestampMs;
    const both = leftHigh && rightHigh;
    if (both) {
      if (this.guardFullSince === null) this.guardFullSince = ts;
    } else {
      this.guardFullSince = null;
    }
    const ready =
      both && this.guardFullSince !== null && ts - this.guardFullSince >= cfg.guardHoldDelayMs;
    for (const side of ['left', 'right'] as const) {
      const high = side === 'left' ? leftHigh : rightHigh;
      const h = this.hands[side];
      const hold = this.holds[side];
      const moving =
        Math.hypot(h.vx, h.vy) >= cfg.guardLeaveSpeed ||
        Math.abs(h.vDepth) >= cfg.guardLeaveDepthSpeed ||
        Math.abs(h.vRot) >= cfg.guardLeaveRotationSpeed;
      if (hold.active) {
        if (!high || !h.tracking || moving) this.releaseGuardHold(side, ts);
      } else if (ready && high && h.tracking && !moving) {
        hold.active = true;
        hold.lockAt = ts;
        hold.startX = h.x;
        hold.startY = h.y;
        hold.startDepth = h.depth;
        hold.startRotation = h.rotation;
        hold.releaseMix = false;
      }
    }
  }

  private releaseGuardHold(side: GloveSide, ts: number): void {
    const hold = this.holds[side];
    if (!hold.active) return;
    const pose = this.holdPoseAt(side, ts);
    hold.releaseFromX = pose.x;
    hold.releaseFromY = pose.y;
    hold.releaseFromDepth = pose.depth;
    hold.releaseFromRotation = pose.rotation;
    hold.releaseAt = ts;
    hold.releaseMix = true;
    hold.active = false;
  }

  /** 格挡保持在 t 时刻的输出位姿：起锁位姿按 guardSettleTauMs 收敛到锚点 + 自身轻摆（写入复用对象） */
  private holdPoseAt(
    side: GloveSide,
    t: number,
  ): { x: number; y: number; depth: number; rotation: number } {
    const hold = this.holds[side];
    const anchor = GUARD_HOLD_POSE[side];
    const out = this.holdPoseScratch[side];
    const elapsed = Math.max(0, t - hold.lockAt);
    const settle = Math.exp(-elapsed / Math.max(1, this.cfg.guardSettleTauMs));
    const tSec = elapsed / 1000;
    const phase = side === 'left' ? 0 : 1.1;
    out.x =
      anchor.x +
      (hold.startX - anchor.x) * settle +
      GUARD_SWAY.amplitudeX * swayWave(tSec, GUARD_SWAY.hzX, phase);
    out.y =
      anchor.y +
      (hold.startY - anchor.y) * settle +
      GUARD_SWAY.amplitudeY *
        (0.68 * swayWave(tSec, GUARD_SWAY.hzY, phase) +
          0.32 * swayWave(tSec, GUARD_SWAY.hzY2, phase + 0.9));
    out.depth = clamp01(
      anchor.depth +
        (hold.startDepth - anchor.depth) * settle +
        GUARD_SWAY.amplitudeDepth *
          (0.6 * swayWave(tSec, GUARD_SWAY.hzDepth, phase + 0.4) +
            0.4 * swayWave(tSec, GUARD_SWAY.hzDepth2, phase + 1.6)),
    );
    out.rotation =
      anchor.rotation +
      (hold.startRotation - anchor.rotation) * settle +
      GUARD_SWAY.amplitudeRotation * swayWave(tSec, GUARD_SWAY.hzRotation, phase + 0.7);
    return out;
  }

  /**
   * 渲染循环每帧读取拳套位姿。返回内部复用对象，调用方应立即取值使用。
   * 当最新姿态结果在预测窗口内且手腕在运动时，沿速度方向做有上限的外推：
   * - 位置 (x, y)、深度 depth、旋转 rotation 三个通道分别按各自速度外推，并各有上限；
   * - 外推时长 = 结果到达后的时间 + 该帧的推理管线耗时（视频帧到达 → 结果可用），
   *   姿态是视频帧到达时的位置，管线耗时里真实手腕已经继续移动，必须一起补偿才不会慢半拍；
   * - 静止/低速通道不外推，避免把关键点抖动放大。
   */
  sample(side: GloveSide, nowMs: number): GloveSample {
    const h = this.hands[side];
    const out = this.samples[side];
    const cfg = this.cfg;
    const poseAge = nowMs - h.updatedAt;
    const resultAge = this.published ? nowMs - this.resultAt : Number.POSITIVE_INFINITY;

    out.ageMs = Number.isFinite(resultAge) ? Math.max(0, resultAge) : -1;
    out.valid = h.tracking && poseAge >= -50 && poseAge <= cfg.staleAfterMs;
    out.x = h.x;
    out.y = h.y;
    out.depth = h.depth;
    out.rotation = h.rotation;
    out.vx = h.vx;
    out.vy = h.vy;
    out.predicted = false;
    out.predictionMs = 0;
    out.predictionDistance = 0;
    out.guardHold = false;

    const horizon = poseAge > 0 ? poseAge + this.pipelineLatencyMs : 0;
    if (out.valid && cfg.predictionEnabled && horizon > 0) {
      const ms = Math.min(horizon, cfg.maxPredictionMs);
      let predicted = false;
      let movedXY = 0;

      // 位置通道：x / y
      const xyGain = predictionGain(Math.hypot(h.vx, h.vy), cfg.predictionMinSpeed);
      if (xyGain > 0) {
        let dx = (h.vx * xyGain * ms) / 1000;
        let dy = (h.vy * xyGain * ms) / 1000;
        const dist = Math.hypot(dx, dy);
        if (dist > cfg.maxPredictionDistance && dist > 1e-6) {
          const k = cfg.maxPredictionDistance / dist;
          dx *= k;
          dy *= k;
        }
        const px = clamp01(h.x + dx);
        const py = clamp01(h.y + dy);
        movedXY = Math.hypot(px - h.x, py - h.y);
        if (movedXY > 1e-5) {
          out.x = px;
          out.y = py;
          predicted = true;
        }
      }

      // 深度通道：直拳向镜头前伸 / 收拳带回的主要表现
      const depthGain = predictionGain(Math.abs(h.vDepth), cfg.predictionMinDepthSpeed);
      if (depthGain > 0) {
        const dd = clamp((h.vDepth * depthGain * ms) / 1000, -cfg.maxPredictionDepth, cfg.maxPredictionDepth);
        const pd = clamp01(h.depth + dd);
        if (Math.abs(pd - h.depth) > 1e-5) {
          out.depth = pd;
          predicted = true;
        }
      }

      // 旋转通道：勾拳横摆时前臂方向的变化
      const rotGain = predictionGain(Math.abs(h.vRot), cfg.predictionMinRotationSpeed);
      if (rotGain > 0) {
        const dr = clamp((h.vRot * rotGain * ms) / 1000, -cfg.maxPredictionRotation, cfg.maxPredictionRotation);
        if (Math.abs(dr) > 1e-4) {
          out.rotation = h.rotation + dr;
          predicted = true;
        }
      }

      if (predicted) {
        out.predicted = true;
        out.predictionMs = ms;
        out.predictionDistance = movedXY;
      }
    }

    if (cfg.guardHoldEnabled) {
      const hold = this.holds[side];
      if (hold.active) {
        // 双手格挡保持：忽略摄像头手位，锁定格挡姿态 + 自身轻摆
        const pose = this.holdPoseAt(side, nowMs);
        out.x = pose.x;
        out.y = pose.y;
        out.depth = pose.depth;
        out.rotation = pose.rotation;
        out.predicted = false;
        out.predictionMs = 0;
        out.predictionDistance = 0;
        out.vx = 0;
        out.vy = 0;
        out.guardHold = true;
      } else if (hold.releaseMix) {
        // 解除保持后的短暂交还：从解除瞬间的格挡姿态平滑过渡到跟手采样（含外推）
        if (!out.valid) {
          hold.releaseMix = false;
        } else {
          const k = clamp01(1 - (nowMs - hold.releaseAt) / Math.max(1, cfg.guardReleaseBlendMs));
          if (k <= 0) {
            hold.releaseMix = false;
          } else {
            out.x += (hold.releaseFromX - out.x) * k;
            out.y += (hold.releaseFromY - out.y) * k;
            out.depth += (hold.releaseFromDepth - out.depth) * k;
            out.rotation += (hold.releaseFromRotation - out.rotation) * k;
          }
        }
      }
    }
    out.scale = cfg.baseScale + clamp01(out.depth) * cfg.depthScale;
    return out;
  }

  /**
   * 渲染循环每帧调用：登记渲染时刻；若该帧消费了尚未渲染过的最新姿态结果，
   * 记录真实延迟（nowMs - 帧到达时间）。动作起始帧的延迟单独记入 strike 通道。
   */
  noteRendered(nowMs: number): void {
    if (!Number.isFinite(nowMs)) return;
    this.renderStamps[this.renderHead] = nowMs;
    this.renderHead = (this.renderHead + 1) % RENDER_STAMP_CAPACITY;
    if (this.renderCount < RENDER_STAMP_CAPACITY) this.renderCount += 1;

    if (!this.published || this.renderedSeq === this.frameSeq) return;
    this.renderedSeq = this.frameSeq;
    if (!this.lastTracking) {
      if (this.pendingStrikeSeq === this.frameSeq) this.pendingStrikeSeq = -1;
      return;
    }
    const latency = nowMs - this.frameArrivedAt;
    if (latency < 0 || latency > 2000) return;
    this.frameLatency.push(latency);
    if (this.pendingStrikeSeq === this.frameSeq) {
      this.pendingStrikeSeq = -1;
      this.strikeLatency.push(latency);
    }
  }

  /** 识别确认延迟：动作起始帧 → ActionRecognizer 输出事件 */
  recordRecognizeLatency(ms: number): void {
    this.recognizeLatency.push(ms);
  }

  /** 攻击启动延迟：动作起始帧 → 战斗引擎发出玩家 punchStart 的墙钟时刻 */
  recordAttackLatency(ms: number): void {
    if (ms < 0 || ms > 2000) return;
    this.attackLatency.push(ms);
  }

  /** 最新姿态结果年龄（ms）；从未发布过返回 -1 */
  resultAgeMs(nowMs: number): number {
    if (!this.published) return -1;
    return Math.max(0, nowMs - this.resultAt);
  }

  /** 渲染循环帧率（按最近 1s 的 noteRendered 时刻统计） */
  renderFps(nowMs: number): number {
    let inWindow = 0;
    let newest = 0;
    let oldest = 0;
    for (let i = 0; i < this.renderCount; i += 1) {
      const stamp =
        this.renderStamps[(this.renderHead - 1 - i + RENDER_STAMP_CAPACITY) % RENDER_STAMP_CAPACITY] ?? 0;
      if (nowMs - stamp > RENDER_WINDOW_MS) break;
      if (inWindow === 0) newest = stamp;
      oldest = stamp;
      inWindow += 1;
    }
    if (inWindow < 2) return 0;
    const span = newest - oldest;
    if (span <= 0) return 0;
    return ((inWindow - 1) * 1000) / span;
  }

  getLatency(): GloveRuntimeDebug['latency'] {
    return {
      frame: this.frameLatency.summary(),
      strike: this.strikeLatency.summary(),
      recognize: this.recognizeLatency.summary(),
      attack: this.attackLatency.summary(),
    };
  }

  /** 面板 / 自动化测试用完整调试快照（新对象，可安全存 React 状态） */
  getDebugSnapshot(nowMs: number): GloveRuntimeDebug {
    const leftSample = this.sample('left', nowMs);
    const leftSnap = { ...leftSample };
    const leftDebug = this.handDebug('left', leftSnap);
    const rightSample = this.sample('right', nowMs);
    const rightSnap = { ...rightSample };
    const rightDebug = this.handDebug('right', rightSnap);
    return {
      published: this.published,
      frameSeq: this.frameSeq,
      resultAgeMs: this.resultAgeMs(nowMs),
      predictionEnabled: this.cfg.predictionEnabled,
      renderFps: this.renderFps(nowMs),
      lastTracking: this.lastTracking,
      left: leftDebug,
      right: rightDebug,
      latency: this.getLatency(),
    };
  }

  private handDebug(side: GloveSide, sample: GloveSample): GloveHandDebug {
    const h = this.hands[side];
    return {
      tracking: h.tracking,
      visible: h.visible,
      confidence: h.confidence,
      targetX: h.x,
      targetY: h.y,
      targetDepth: h.depth,
      rotation: sample.rotation,
      actualX: sample.x,
      actualY: sample.y,
      actualDepth: sample.depth,
      scale: sample.scale,
      rawX: h.rawX,
      rawY: h.rawY,
      rawDepth: h.rawDepth,
      wristX: h.wristX,
      wristY: h.wristY,
      speed: h.speed,
      accel: h.accel,
      direction: h.direction,
      relX: h.relX,
      relY: h.relY,
      reach: h.reach,
      elbowAngle: h.elbowAngle,
      shoulderTwist: h.shoulderTwist,
      forward: h.forward,
      predicted: sample.predicted,
      predictionMs: sample.predictionMs,
      predictionDistance: sample.predictionDistance,
      onsetAt: h.onsetAt,
      updatedAt: h.updatedAt,
      valid: sample.valid,
      guardHold: sample.guardHold,
    };
  }

  private copyHand(target: RuntimeHand, src: GloveHandReading): void {
    target.tracking = src.tracking;
    target.visible = src.visible;
    target.confidence = src.confidence;
    target.x = src.x;
    target.y = src.y;
    target.depth = src.depth;
    target.rotation = src.rotation;
    target.vx = src.vx;
    target.vy = src.vy;
    target.vDepth = src.vDepth;
    target.vRot = src.vRot;
    target.rawX = src.rawX;
    target.rawY = src.rawY;
    target.rawDepth = src.rawDepth;
    target.wristX = src.wristX;
    target.wristY = src.wristY;
    target.speed = src.speed;
    target.accel = src.accel;
    target.direction = src.direction;
    target.relX = src.relX;
    target.relY = src.relY;
    target.reach = src.reach;
    target.elbowAngle = src.elbowAngle;
    target.shoulderTwist = src.shoulderTwist;
    target.forward = src.forward;
    target.onsetAt = src.onsetAt;
    target.updatedAt = src.updatedAt;
  }
}

function createIdleSample(): GloveSample {
  return {
    valid: false,
    x: 0.5,
    y: 0.5,
    depth: 0,
    rotation: 0,
    scale: GLOVE_RUNTIME_DEFAULTS.baseScale,
    vx: 0,
    vy: 0,
    predicted: false,
    predictionMs: 0,
    predictionDistance: 0,
    ageMs: -1,
    guardHold: false,
  };
}
