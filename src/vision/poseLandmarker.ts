import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import type { PoseDelegate } from './types';

export interface PoseAssetUrls {
  wasmPath: string;
  modelPath: string;
}

export interface LoadedPoseLandmarker {
  landmarker: PoseLandmarker;
  delegate: PoseDelegate;
  loadMs: number;
}

/**
 * 本地优先资源路径：WASM 与模型全部从站点自身静态目录加载，运行时不请求任何境外 CDN。
 * public/mediapipe/wasm  ← @mediapipe/tasks-vision/wasm（非 module 版内部加载器）
 * public/mediapipe/models ← pose_landmarker_lite.task
 */
export function getPoseAssetUrls(): PoseAssetUrls {
  const rawBase = import.meta.env.BASE_URL || '/';
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  return {
    wasmPath: `${base}mediapipe/wasm`,
    modelPath: `${base}mediapipe/models/pose_landmarker_lite.task`,
  };
}

function hasWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

let cached: Promise<LoadedPoseLandmarker> | null = null;

/**
 * 首次推理需要初始化计算图 / 编译着色器，在部分设备上可能阻塞主线程数秒。
 * 这里用一张 64×64 的空白画布提前完成一次推理，把冷启动开销摊到"模型加载中"阶段，
 * 避免吞掉站姿校准的采集窗口或开局第一帧的识别。失败不影响后续真实推理。
 */
function warmUpPoseLandmarker(landmarker: PoseLandmarker): void {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, 64, 64);
    }
    // VIDEO 模式要求时间戳从任意值单调递增；预热用 1ms，后续真实帧用 performance.now() 必然更大
    landmarker.detectForVideo(canvas, 1);
  } catch {
    // 预热失败时保留实例，交给真实推理路径处理
  }
}

async function createPoseLandmarker(): Promise<LoadedPoseLandmarker> {
  const started = performance.now();
  const vision = await import('@mediapipe/tasks-vision');
  const { wasmPath, modelPath } = getPoseAssetUrls();
  const fileset = await vision.FilesetResolver.forVisionTasks(wasmPath, false);
  const commonOptions = {
    runningMode: 'VIDEO' as const,
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    outputSegmentationMasks: false,
  };

  // 优先使用 GPU 委托，初始化失败时自动退回 CPU，保证无 WebGL / 驱动异常环境也能运行
  const delegates: PoseDelegate[] = hasWebGL() ? ['GPU', 'CPU'] : ['CPU'];
  let lastError: unknown = null;
  for (const delegate of delegates) {
    try {
      const landmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: modelPath, delegate },
        ...commonOptions,
      });
      warmUpPoseLandmarker(landmarker);
      return { landmarker, delegate, loadMs: performance.now() - started };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('PoseLandmarker 初始化失败：未知错误');
}

/**
 * 加载并缓存 PoseLandmarker（VIDEO 模式）。失败后清空缓存，允许界面重试。
 * 只在真正需要识别时才动态加载 tasks-vision，避免拖慢首屏。
 */
export function loadPoseLandmarker(): Promise<LoadedPoseLandmarker> {
  if (cached) return cached;
  const promise = createPoseLandmarker().catch((error: unknown) => {
    if (cached === promise) cached = null;
    throw error;
  });
  cached = promise;
  return promise;
}

/** 释放底层 WASM / GPU 资源（页面卸载或模型出错重载时调用） */
export function disposePoseLandmarker(): void {
  const pending = cached;
  cached = null;
  if (!pending) return;
  pending
    .then((loaded) => {
      try {
        loaded.landmarker.close();
      } catch {
        // 已释放则忽略
      }
    })
    .catch(() => {
      // 加载失败的实例无需释放
    });
}
