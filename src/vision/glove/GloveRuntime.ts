import { clamp01 } from '../filters';
import type { GloveHandReading, GloveSide } from './GloveTracker';

export interface GloveRuntimeConfig {
  /** 是否启用短时外推预测补偿 */
  predictionEnabled: boolean;
  /** 两次推理之间最多外推的时长（ms） */
  maxPredictionMs: number;
  /** 单次外推的最大位移（归一化拳套平面单位） */
  maxPredictionDistance: number;
  /** 速度低于该值（归一化单位/秒）时不做外推，避免静止抖动被放大 */
  predictionMinSpeed: number;
  /** 超过该时长没有新姿态结果视为追踪丢失（ms） */
  staleAfterMs: number;
  /** 延迟样本环形缓冲容量 */
  latencyCapacity: number;
  /** 拳套基础缩放（深度 = 0 时） */
  baseScale: number;
  /** 深度每增加 1 带来的额外缩放 */
  depthScale: number;
}

export const GLOVE_RUNTIME_DEFAULTS: GloveRuntimeConfig = {
  predictionEnabled: true,
  maxPredictionMs: 60,
  maxPredictionDistance: 0.05,
  predictionMinSpeed: 0.18,
  staleAfterMs: 320,
  latencyCapacity: 240,
  baseScale: 0.9,
  depthScale: 0.7,
};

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

  private published = false;
  private frameArrivedAt = 0;
  private resultAt = 0;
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
    }
    this.published = false;
    this.frameArrivedAt = 0;
    this.resultAt = 0;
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
   * 渲染循环每帧读取拳套位姿。返回内部复用对象，调用方应立即取值使用。
   * 当最新姿态结果在预测窗口内且手腕在运动时，沿速度方向做有上限的外推。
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

    if (out.valid && cfg.predictionEnabled && poseAge > 0) {
      const speed = Math.hypot(h.vx, h.vy);
      if (speed > cfg.predictionMinSpeed) {
        const ms = Math.min(poseAge, cfg.maxPredictionMs);
        let dx = (h.vx * ms) / 1000;
        let dy = (h.vy * ms) / 1000;
        const dist = Math.hypot(dx, dy);
        if (dist > cfg.maxPredictionDistance && dist > 1e-6) {
          const k = cfg.maxPredictionDistance / dist;
          dx *= k;
          dy *= k;
        }
        const px = clamp01(h.x + dx);
        const py = clamp01(h.y + dy);
        const moved = Math.hypot(px - h.x, py - h.y);
        if (moved > 1e-5) {
          out.x = px;
          out.y = py;
          out.predicted = true;
          out.predictionMs = ms;
          out.predictionDistance = moved;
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
  };
}
