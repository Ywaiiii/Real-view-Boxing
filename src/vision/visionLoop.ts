import type { ActionRecognizer } from './ActionRecognizer';
import { getDevPosePlayback } from './devPoseSource';
import type { GloveRuntime } from './glove/GloveRuntime';
import type { GloveTracker } from './glove/GloveTracker';
import { copyPerfSnapshot, PerfMonitor, type PerfSnapshot } from './perf';
import type { PoseEngine, PoseFrameResult } from './poseEngine';
import type { SkeletonOverlay } from './skeletonOverlay';
import {
  cloneVisionDebug,
  type ActionEvent,
  type PosePoint,
  type VisionDebugState,
} from './types';

export interface VisionDebugSnapshot extends VisionDebugState {
  perf: PerfSnapshot;
}

export interface VisionLoopCallbacks {
  onEvents: (events: ActionEvent[]) => void;
  /** 约 8Hz 节流回调；快照为新对象，可安全存入 React 状态 */
  onDebug: (snapshot: VisionDebugSnapshot) => void;
  onError: (error: Error) => void;
  /**
   * 可选的逐帧原始姿态回调（站姿校准等消费方使用）；未检测到人体时为 null。
   * 回调收到的是当帧结果，请勿在回调外长期持有引用。
   */
  onPose?: (
    landmarks: readonly PosePoint[] | null,
    worldLandmarks: readonly PosePoint[] | null,
    timestampMs: number,
  ) => void;
}

export interface VisionLoopOptions {
  video: HTMLVideoElement;
  /** 姿态推理引擎（Worker 优先，主线程回退）；与渲染循环完全解耦 */
  engine: PoseEngine;
  /** 动作识别器；仅做姿态预览 / 校准时可为 null */
  recognizer: ActionRecognizer | null;
  overlay: SkeletonOverlay;
  callbacks: VisionLoopCallbacks;
  debugIntervalMs?: number;
  /** A 系统：拳套实时跟手跟踪器。每帧姿态无论识别结果如何都会更新它 */
  gloveTracker?: GloveTracker | null;
  /** A 系统：拳套运行时桥（发布最新跟踪读数供渲染端按帧取样） */
  gloveRuntime?: GloveRuntime | null;
}

type VideoFrameCallback = (now: number, metadata: unknown) => void;
type RequestVfc = (callback: VideoFrameCallback) => number;
type CancelVfc = (handle: number) => void;

function isPromise<T>(value: T | Promise<T>): value is Promise<T> {
  return typeof (value as { then?: unknown } | null)?.then === 'function';
}

/**
 * 摄像头识别循环（与渲染解耦的采集-推理流水线）：
 * - 新视频帧优先通过 requestVideoFrameCallback 感知（无 RVFC 时回退到 rAF 轮询 currentTime），
 *   同一帧绝不重复推理；
 * - 最新帧优先：任意时刻最多一帧在推理中，推理期间到达的新帧只保留“最新一帧”的到达时间，
 *   推理完成后立即处理最新帧，旧帧被自然丢弃，不积压、不排队；
 * - 推理在 PoseEngine（优先 Web Worker）内执行，主线程只做轻量的后处理与发布，
 *   识别再忙也不会卡住 Phaser / React 的渲染循环；
 * - 每帧姿态同时喂给两个互不依赖的消费者：
 *   A. 拳套跟手（GloveTracker → GloveRuntime.publish，不等识别结果）；
 *   B. 动作识别（ActionRecognizer → 事件输出，驱动战斗判定）。
 */
export class VisionLoop {
  private readonly video: HTMLVideoElement;
  private readonly engine: PoseEngine;
  private readonly recognizer: ActionRecognizer | null;
  private readonly overlay: SkeletonOverlay;
  private readonly callbacks: VisionLoopCallbacks;
  private readonly debugIntervalMs: number;
  private readonly gloveTracker: GloveTracker | null;
  private readonly gloveRuntime: GloveRuntime | null;
  private readonly perf = new PerfMonitor();
  private readonly rvfcRequest: RequestVfc | null;
  private readonly rvfcCancel: CancelVfc | null;
  private readonly devPlayback: ReturnType<typeof getDevPosePlayback>;
  private rafId = 0;
  private running = false;
  private lastVideoTime = -1;
  private lastDebugAt = Number.NEGATIVE_INFINITY;
  private detections = 0;

  // 解耦流水线状态
  private generation = 0;
  private rvfcId = 0;
  private useRvfc = false;
  private inFlight = false;
  private hasNewFrame = false;
  private latestArrivalAt = 0;
  private publishedFrames = 0;

  constructor(options: VisionLoopOptions) {
    this.video = options.video;
    this.engine = options.engine;
    this.recognizer = options.recognizer;
    this.overlay = options.overlay;
    this.callbacks = options.callbacks;
    this.debugIntervalMs = options.debugIntervalMs ?? 125;
    this.gloveTracker = options.gloveTracker ?? null;
    this.gloveRuntime = options.gloveRuntime ?? null;
    this.devPlayback = getDevPosePlayback();
    const raw = options.video as unknown as {
      requestVideoFrameCallback?: RequestVfc;
      cancelVideoFrameCallback?: CancelVfc;
    };
    const video = options.video;
    this.rvfcRequest =
      typeof raw.requestVideoFrameCallback === 'function'
        ? (callback) => raw.requestVideoFrameCallback!.call(video, callback)
        : null;
    this.rvfcCancel =
      typeof raw.cancelVideoFrameCallback === 'function'
        ? (handle) => raw.cancelVideoFrameCallback!.call(video, handle)
        : null;
  }

  get isRunning(): boolean {
    return this.running;
  }

  get detectionCount(): number {
    return this.detections;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.generation += 1;
    this.lastVideoTime = -1;
    this.lastDebugAt = Number.NEGATIVE_INFINITY;
    this.inFlight = false;
    this.hasNewFrame = false;
    this.perf.reset();
    this.useRvfc = this.rvfcRequest !== null;
    this.rafId = requestAnimationFrame(this.tick);
    if (this.useRvfc) this.scheduleRvfc();
    this.emitDebug(performance.now());
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.generation += 1;
    cancelAnimationFrame(this.rafId);
    if (this.rvfcId !== 0 && this.rvfcCancel) {
      try {
        this.rvfcCancel(this.rvfcId);
      } catch {
        // 已取消则忽略
      }
    }
    this.rvfcId = 0;
    this.inFlight = false;
    this.hasNewFrame = false;
    this.overlay.clear();
  }

  private scheduleRvfc(): void {
    if (!this.running || !this.rvfcRequest) return;
    const gen = this.generation;
    this.rvfcId = this.rvfcRequest(() => {
      if (!this.running || gen !== this.generation) return;
      this.onVideoFrame();
      this.scheduleRvfc();
    });
  }

  /** requestVideoFrameCallback：每来一个新视频帧登记到达时刻并尝试推理（不重复处理同一帧） */
  private onVideoFrame(): void {
    if (this.devPlayback && this.devPlayback.isActive()) return;
    const arrival = performance.now();
    this.perf.recordPresented(arrival);
    this.latestArrivalAt = arrival;
    this.hasNewFrame = true;
    this.pumpDetection();
  }

  /**
   * 尝试对“最新视频帧”发起推理。任意时刻最多一帧在推理中；
   * 推理期间到达的新帧只更新 hasNewFrame / latestArrivalAt，完成后立即处理最新帧。
   */
  private pumpDetection(): void {
    if (!this.running || this.inFlight || !this.hasNewFrame) return;
    if (this.devPlayback && this.devPlayback.isActive()) return;
    const video = this.video;
    if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return;
    this.hasNewFrame = false;
    const arrivalAt = this.latestArrivalAt;
    // 识别时间戳统一用 performance.now()，保证 VIDEO 模式时间戳单调递增
    const ts = performance.now();
    const gen = this.generation;
    let outcome: PoseFrameResult | Promise<PoseFrameResult>;
    try {
      outcome = this.engine.detect(video, ts);
    } catch (error) {
      this.fail(error);
      return;
    }
    if (isPromise(outcome)) {
      this.inFlight = true;
      outcome.then(
        (result) => {
          if (!this.running || gen !== this.generation) return;
          this.inFlight = false;
          if (this.devPlayback && this.devPlayback.isActive()) return;
          this.handleFrame(result, arrivalAt);
          if (this.hasNewFrame) this.pumpDetection();
        },
        (error: unknown) => {
          if (!this.running || gen !== this.generation) return;
          this.inFlight = false;
          this.fail(error);
        },
      );
    } else {
      this.handleFrame(outcome, arrivalAt);
    }
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.tick);
    this.perf.recordLoop(now);

    const dev = this.devPlayback;
    if (dev && dev.isActive()) {
      // DEV 确定性回放（测试专用）：按真实时间推进录制帧，走与真实推理完全相同的后处理链路
      const sample = dev.nextFrame(now);
      if (sample) {
        const arrival = performance.now();
        this.perf.recordPresented(arrival);
        this.handleFrame(
          { landmarks: sample.landmarks, worldLandmarks: sample.worldLandmarks, inferenceMs: 0 },
          arrival,
        );
      }
    } else if (!this.useRvfc) {
      // 无 requestVideoFrameCallback 的环境：rAF 轮询 video.currentTime，仅在新帧时推理
      const video = this.video;
      const frameReady =
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0 &&
        !this.inFlight;
      if (frameReady && video.currentTime !== this.lastVideoTime) {
        this.lastVideoTime = video.currentTime;
        const arrival = performance.now();
        this.perf.recordPresented(arrival);
        this.latestArrivalAt = arrival;
        this.hasNewFrame = true;
        this.pumpDetection();
      }
    }

    if (now - this.lastDebugAt >= this.debugIntervalMs) {
      this.emitDebug(now);
    }
  };

  private handleFrame(result: PoseFrameResult, arrivalAt: number): void {
    const video = this.video;
    const ts = performance.now();
    const landmarks: readonly PosePoint[] | null =
      result.landmarks && result.landmarks.length >= 33 ? result.landmarks : null;
    const worldLandmarks: readonly PosePoint[] | null =
      result.worldLandmarks && result.worldLandmarks.length >= 33 ? result.worldLandmarks : null;
    const hasPose = Boolean(landmarks && worldLandmarks);
    const aspect =
      video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 4 / 3;

    const recognizer = this.recognizer;
    if (recognizer) recognizer.setAspect(aspect);

    // A 系统：拳套实时跟手——只要本帧有姿态就直接更新并发布，不等任何识别结论
    const tracker = this.gloveTracker;
    const runtime = this.gloveRuntime;
    if (tracker) {
      tracker.update(hasPose ? landmarks : null, hasPose ? worldLandmarks : null, ts, aspect);
    }
    if (tracker && runtime) {
      this.publishedFrames += 1;
      runtime.publish(tracker.left, tracker.right, {
        frameArrivedAt: arrivalAt,
        resultAt: ts,
        frameSeq: this.publishedFrames,
      });
    }

    const t1 = performance.now();
    let events: ActionEvent[] | null = null;
    if (hasPose) {
      if (recognizer) events = recognizer.process(landmarks!, worldLandmarks!, ts);
    } else if (recognizer) {
      // 没有检测到人体就明确标记，绝不生成任何模拟/随机动作
      recognizer.markNoPose(ts);
    }
    const processMs = performance.now() - t1;

    // 双手格挡保持：把本帧识别器的单手高位判定交给拳套运行时——双手高位稳住后拳套锁定仅做轻微摆动，
    // 出拳 / 离位的第一帧立即恢复跟手（无姿态时 markNoPose 已把两手 guardHigh 置为 false）
    if (recognizer && runtime) {
      const guard = recognizer.getDebugState();
      runtime.noteGuard(guard.left.guardHigh, guard.right.guardHigh, ts);
    }

    // 识别确认延迟（真实测量）：动作起始帧 → 本帧产出出拳/勾拳识别事件
    if (events && events.length > 0 && tracker && runtime) {
      for (const ev of events) {
        if (
          ev.type === 'PUNCH_LEFT' ||
          ev.type === 'HOOK_LEFT' ||
          ev.type === 'PUNCH_RIGHT' ||
          ev.type === 'HOOK_RIGHT'
        ) {
          const side =
            ev.side ?? (ev.type === 'PUNCH_LEFT' || ev.type === 'HOOK_LEFT' ? 'left' : 'right');
          const onsetAt = tracker.getReading(side).onsetAt ?? runtime.getLastOnsetAt(side);
          if (onsetAt !== null) runtime.recordRecognizeLatency(ts - onsetAt);
        }
      }
    }

    if (this.callbacks.onPose) {
      this.callbacks.onPose(hasPose ? landmarks : null, hasPose ? worldLandmarks : null, ts);
    }

    this.overlay.draw(landmarks, video.videoWidth, video.videoHeight);
    this.perf.recordDetection(ts, result.inferenceMs, processMs);
    this.detections += 1;

    if (events && events.length > 0) {
      this.callbacks.onEvents(events);
    }
  }

  private fail(error: unknown): void {
    const err = error instanceof Error ? error : new Error(String(error));
    this.stop();
    this.emitDebug(performance.now());
    this.callbacks.onError(err);
  }

  private emitDebug(now: number): void {
    if (!this.recognizer) return;
    this.lastDebugAt = now;
    const base = cloneVisionDebug(this.recognizer.getDebugState());
    const snapshot: VisionDebugSnapshot = {
      ...base,
      perf: copyPerfSnapshot(this.perf.snapshot(now)),
    };
    this.callbacks.onDebug(snapshot);
  }
}
