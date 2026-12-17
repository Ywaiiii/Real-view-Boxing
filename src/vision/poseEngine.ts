import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import { disposePoseLandmarker, getPoseAssetUrls, loadPoseLandmarker } from './poseLandmarker';
import type { PoseWorkerRequest, PoseWorkerResponse } from './poseWorkerProtocol';
import type { PoseDelegate, PosePoint } from './types';

export interface PoseFrameResult {
  landmarks: readonly PosePoint[] | null;
  worldLandmarks: readonly PosePoint[] | null;
  /** 单次 detectForVideo 真实耗时（ms，在推理发生的线程内测量） */
  inferenceMs: number;
}

/**
 * 姿态推理引擎抽象：VisionLoop 只依赖这一接口。
 * - worker：推理在 Web Worker 内执行，主线程不被推理阻塞（detect 返回 Promise）；
 * - main：在浏览器不支持 Worker 推理或 Worker 初始化失败时回退到主线程（detect 同步返回）。
 */
export interface PoseEngine {
  readonly kind: 'worker' | 'main';
  readonly delegate: PoseDelegate | null;
  readonly loadMs: number;
  detect(video: HTMLVideoElement, timestampMs: number): PoseFrameResult | Promise<PoseFrameResult>;
  close(): void;
}

export interface LoadedPoseEngine {
  engine: PoseEngine;
  kind: 'worker' | 'main';
  delegate: PoseDelegate;
  loadMs: number;
}

interface PendingDetect {
  resolve: (result: PoseFrameResult) => void;
  reject: (error: Error) => void;
}

class PoseWorkerClient {
  private readonly worker: Worker;
  private nextId = 1;
  private readonly pending = new Map<number, PendingDetect>();
  private readyResolve!: (info: { delegate: PoseDelegate; loadMs: number }) => void;
  private readyReject!: (error: Error) => void;
  private readySettled = false;
  private closed = false;
  readonly ready: Promise<{ delegate: PoseDelegate; loadMs: number }>;

  constructor(urls: { wasmPath: string; modelPath: string }, preferGpu: boolean) {
    this.ready = new Promise((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });
    this.worker = new Worker(new URL('./poseWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<PoseWorkerResponse>) => {
      this.handleMessage(event.data);
    };
    this.worker.onerror = (event: ErrorEvent) => {
      const error = new Error(event.message || '姿态推理 Worker 出错');
      this.settleReadyError(error);
      this.rejectAll(error);
    };
    this.worker.onmessageerror = () => {
      this.rejectAll(new Error('Worker 消息反序列化失败'));
    };
    const init: PoseWorkerRequest = {
      type: 'init',
      wasmPath: urls.wasmPath,
      modelPath: urls.modelPath,
      preferGpu,
    };
    this.worker.postMessage(init);
  }

  detect(bitmap: ImageBitmap, timestampMs: number): Promise<PoseFrameResult> {
    if (this.closed) {
      try {
        bitmap.close();
      } catch {
        // 已关闭则忽略
      }
      return Promise.reject(new Error('姿态推理 Worker 已关闭'));
    }
    const id = this.nextId;
    this.nextId += 1;
    return new Promise<PoseFrameResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const msg: PoseWorkerRequest = { type: 'detect', id, timestampMs, bitmap };
      try {
        this.worker.postMessage(msg, [bitmap]);
      } catch (error) {
        this.pending.delete(id);
        try {
          bitmap.close();
        } catch {
          // 已转移则忽略
        }
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.settleReadyError(new Error('姿态推理 Worker 已关闭'));
    this.rejectAll(new Error('姿态推理 Worker 已关闭'));
    try {
      const msg: PoseWorkerRequest = { type: 'close' };
      this.worker.postMessage(msg);
    } catch {
      // 已终止则忽略
    }
    this.worker.terminate();
  }

  private settleReadyError(error: Error): void {
    if (this.readySettled) return;
    this.readySettled = true;
    this.readyReject(error);
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  private handleMessage(msg: PoseWorkerResponse): void {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'ready':
        if (!this.readySettled) {
          this.readySettled = true;
          this.readyResolve({ delegate: msg.delegate, loadMs: msg.loadMs });
        }
        break;
      case 'init-error':
        this.settleReadyError(new Error(msg.message));
        break;
      case 'result': {
        const pending = this.pending.get(msg.id);
        if (!pending) return;
        this.pending.delete(msg.id);
        pending.resolve({
          landmarks: msg.landmarks,
          worldLandmarks: msg.worldLandmarks,
          inferenceMs: msg.inferenceMs,
        });
        break;
      }
      case 'detect-error': {
        const pending = this.pending.get(msg.id);
        if (!pending) return;
        this.pending.delete(msg.id);
        pending.reject(new Error(msg.message));
        break;
      }
    }
  }
}

function canUseWorker(): boolean {
  return (
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function' &&
    typeof XMLHttpRequest !== 'undefined'
  );
}

function absoluteUrl(path: string): string {
  try {
    return new URL(path, window.location.href).href;
  } catch {
    return path;
  }
}

function mainThreadWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

function toPoints(
  list: ReadonlyArray<{ x: number; y: number; z: number; visibility?: number }>,
): PosePoint[] {
  const out: PosePoint[] = [];
  for (const p of list) {
    out.push({ x: p.x, y: p.y, z: p.z, visibility: p.visibility });
  }
  return out;
}

async function createWorkerEngine(): Promise<LoadedPoseEngine> {
  const urls = getPoseAssetUrls();
  const client = new PoseWorkerClient(
    { wasmPath: absoluteUrl(urls.wasmPath), modelPath: absoluteUrl(urls.modelPath) },
    mainThreadWebGL(),
  );
  try {
    const info = await client.ready;
    const engine: PoseEngine = {
      kind: 'worker',
      delegate: info.delegate,
      loadMs: info.loadMs,
      detect(video: HTMLVideoElement, timestampMs: number): Promise<PoseFrameResult> {
        return createImageBitmap(video).then(
          (bitmap) => client.detect(bitmap, timestampMs),
          (error: unknown) => {
            throw error instanceof Error ? error : new Error(String(error));
          },
        );
      },
      close(): void {
        client.close();
      },
    };
    return { engine, kind: 'worker', delegate: info.delegate, loadMs: info.loadMs };
  } catch (error) {
    client.close();
    throw error;
  }
}

async function createMainEngine(): Promise<LoadedPoseEngine> {
  const loaded = await loadPoseLandmarker();
  const landmarker: PoseLandmarker = loaded.landmarker;
  const engine: PoseEngine = {
    kind: 'main',
    delegate: loaded.delegate,
    loadMs: loaded.loadMs,
    detect(video: HTMLVideoElement, timestampMs: number): PoseFrameResult {
      const t0 = performance.now();
      const result = landmarker.detectForVideo(video, timestampMs);
      const inferenceMs = performance.now() - t0;
      const rawLandmarks = result.landmarks.length > 0 ? result.landmarks[0] : null;
      const rawWorld = result.worldLandmarks.length > 0 ? result.worldLandmarks[0] : null;
      return {
        landmarks: rawLandmarks && rawLandmarks.length >= 33 ? toPoints(rawLandmarks) : null,
        worldLandmarks: rawWorld && rawWorld.length >= 33 ? toPoints(rawWorld) : null,
        inferenceMs,
      };
    },
    close(): void {
      disposePoseLandmarker();
    },
  };
  return { engine, kind: 'main', delegate: loaded.delegate, loadMs: loaded.loadMs };
}

let cached: Promise<LoadedPoseEngine> | null = null;

/**
 * 加载并缓存姿态推理引擎：优先 Web Worker（推理不阻塞主线程），
 * Worker 不可用或初始化失败时自动回退主线程。失败后清空缓存，允许界面重试。
 */
export function loadPoseEngine(): Promise<LoadedPoseEngine> {
  if (cached) return cached;
  const promise = (async () => {
    let workerError: unknown = null;
    if (canUseWorker()) {
      try {
        return await createWorkerEngine();
      } catch (error) {
        workerError = error;
        console.warn('[poseEngine] Worker 姿态推理不可用，回退主线程', error);
      }
    }
    try {
      return await createMainEngine();
    } catch (error) {
      if (workerError) console.warn('[poseEngine] 回退主线程同样失败', error);
      throw error;
    }
  })().catch((error: unknown) => {
    if (cached === promise) cached = null;
    throw error;
  });
  cached = promise;
  return promise;
}

/** 释放当前缓存的推理引擎（Worker 终止 / 主线程 Landmarker 关闭） */
export function disposePoseEngine(): void {
  const pending = cached;
  cached = null;
  if (!pending) return;
  pending
    .then((loaded) => {
      try {
        loaded.engine.close();
      } catch {
        // 已释放则忽略
      }
    })
    .catch(() => {
      // 加载失败的实例无需释放
    });
}
