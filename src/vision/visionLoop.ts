import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import type { ActionRecognizer } from './ActionRecognizer';
import { copyPerfSnapshot, PerfMonitor, type PerfSnapshot } from './perf';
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
   * 回调收到的是 MediaPipe 当帧结果，请勿在回调外长期持有引用。
   */
  onPose?: (
    landmarks: readonly PosePoint[] | null,
    worldLandmarks: readonly PosePoint[] | null,
    timestampMs: number,
  ) => void;
}

export interface VisionLoopOptions {
  video: HTMLVideoElement;
  landmarker: PoseLandmarker;
  /** 动作识别器；仅做姿态预览 / 校准时可为 null */
  recognizer: ActionRecognizer | null;
  overlay: SkeletonOverlay;
  callbacks: VisionLoopCallbacks;
  debugIntervalMs?: number;
}

/**
 * 基于 requestAnimationFrame 的摄像头识别循环：
 * - 仅在 <video> 出现新帧（currentTime 变化）时调用 detectForVideo，不重复推理同一帧；
 * - 识别结果交给独立的 ActionRecognizer，不触碰任何 Phaser / React 渲染逻辑；
 * - 叠加层与性能统计在同一循环内完成，调试快照按节流频率推送。
 */
export class VisionLoop {
  private readonly video: HTMLVideoElement;
  private readonly landmarker: PoseLandmarker;
  private readonly recognizer: ActionRecognizer | null;
  private readonly overlay: SkeletonOverlay;
  private readonly callbacks: VisionLoopCallbacks;
  private readonly debugIntervalMs: number;
  private readonly perf = new PerfMonitor();
  private rafId = 0;
  private running = false;
  private lastVideoTime = -1;
  private lastDebugAt = Number.NEGATIVE_INFINITY;
  private detections = 0;

  constructor(options: VisionLoopOptions) {
    this.video = options.video;
    this.landmarker = options.landmarker;
    this.recognizer = options.recognizer;
    this.overlay = options.overlay;
    this.callbacks = options.callbacks;
    this.debugIntervalMs = options.debugIntervalMs ?? 125;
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
    this.lastVideoTime = -1;
    this.lastDebugAt = Number.NEGATIVE_INFINITY;
    this.perf.reset();
    this.rafId = requestAnimationFrame(this.tick);
    this.emitDebug(performance.now());
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.overlay.clear();
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.tick);
    this.perf.recordLoop(now);

    const video = this.video;
    const frameReady =
      video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
    if (frameReady && video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = video.currentTime;
      this.runDetection(now);
    }

    if (now - this.lastDebugAt >= this.debugIntervalMs) {
      this.emitDebug(now);
    }
  };

  private runDetection(now: number): void {
    const video = this.video;
    const t0 = performance.now();
    // rAF 回调时间戳在后台 / 无头环境可能滞后于真实时钟；识别与事件统一使用 performance.now()
    const ts = t0;
    let landmarks;
    let worldLandmarks;
    try {
      const result = this.landmarker.detectForVideo(video, ts);
      landmarks = result.landmarks.length > 0 ? result.landmarks[0] : null;
      worldLandmarks = result.worldLandmarks.length > 0 ? result.worldLandmarks[0] : null;
    } catch (error) {
      this.fail(error);
      return;
    }
    const inferenceMs = performance.now() - t0;

    const hasPose = Boolean(
      landmarks &&
        landmarks.length >= 33 &&
        worldLandmarks &&
        worldLandmarks.length >= 33,
    );
    const recognizer = this.recognizer;
    if (recognizer) {
      recognizer.setAspect(video.videoWidth / video.videoHeight);
    }

    const t1 = performance.now();
    let events: ActionEvent[] | null = null;
    if (hasPose) {
      if (recognizer) {
        events = recognizer.process(landmarks!, worldLandmarks!, ts);
      }
    } else if (recognizer) {
      // 没有检测到人体就明确标记，绝不生成任何模拟/随机动作
      recognizer.markNoPose(ts);
    }
    const processMs = performance.now() - t1;

    if (this.callbacks.onPose) {
      this.callbacks.onPose(
        hasPose ? landmarks! : null,
        hasPose ? worldLandmarks! : null,
        ts,
      );
    }

    this.overlay.draw(landmarks ?? null, video.videoWidth, video.videoHeight);
    this.perf.recordDetection(now, inferenceMs, processMs);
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
