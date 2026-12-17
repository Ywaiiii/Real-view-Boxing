import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import type {
  PoseWorkerDetectRequest,
  PoseWorkerInitRequest,
  PoseWorkerRequest,
  PoseWorkerResponse,
} from './poseWorkerProtocol';
import type { PoseDelegate, PosePoint } from './types';

/**
 * 姿态推理 Web Worker：
 * - 模型加载（WASM + pose_landmarker_lite.task，全部来自站点本地静态资源）与每帧 detectForVideo
 *   都在 Worker 内完成，主线程只负责取帧（createImageBitmap）与接收结果，Phaser 渲染循环不再被推理阻塞；
 * - 同一时刻只处理一帧（最新帧优先由主线程 VisionLoop 保证），不积压旧视频帧；
 * - 记录每次 detectForVideo 的真实耗时（inferenceMs）随结果回传。
 */

interface WorkerScope {
  postMessage(message: PoseWorkerResponse): void;
  onmessage: ((event: MessageEvent<PoseWorkerRequest>) => void) | null;
  importScripts?: (...urls: string[]) => void;
  close?: () => void;
}

const scope = globalThis as unknown as WorkerScope;
let active: PoseLandmarker | null = null;

function post(message: PoseWorkerResponse): void {
  scope.postMessage(message);
}

/**
 * tasks-vision 的 WASM 加载器内部通过 importScripts 加载 vision_wasm_internal.js。
 * Chromium 的 module worker 里 importScripts 虽然存在，但一调用就抛 TypeError（随后会退到动态
 * import，使 wasm glue 的 ModuleFactory 落在模块作用域而非全局，最终报 "ModuleFactory not set."），
 * 因此这里无条件用同步 XHR + 间接 eval 覆盖它，把 ModuleFactory 挂回 Worker 全局作用域。
 */
function ensureImportScripts(): void {
  if (typeof XMLHttpRequest === 'undefined') return;
  scope.importScripts = (...urls: string[]) => {
    for (const url of urls) {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', url, false);
      xhr.send();
      if (xhr.status !== 200 && xhr.status !== 0) {
        throw new Error(`加载 wasm 脚本失败: ${url} (${xhr.status})`);
      }
      // 间接 eval：让 wasm glue 的顶层声明挂载到 Worker 全局作用域
      (0, eval)(`${xhr.responseText}\n//# sourceURL=${url}`);
    }
  };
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

function warmUp(landmarker: PoseLandmarker): void {
  try {
    const canvas = new OffscreenCanvas(64, 64);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, 64, 64);
    }
    // VIDEO 模式要求时间戳单调递增；预热用 1ms，后续真实帧用 performance.now() 必然更大
    landmarker.detectForVideo(canvas as unknown as TexImageSource, 1);
  } catch {
    // 预热失败不致命，交给真实推理路径处理
  }
}

async function handleInit(msg: PoseWorkerInitRequest): Promise<void> {
  const started = performance.now();
  try {
    ensureImportScripts();
    const vision = await import('@mediapipe/tasks-vision');
    const fileset = await vision.FilesetResolver.forVisionTasks(msg.wasmPath, false);
    const delegates: PoseDelegate[] = msg.preferGpu ? ['GPU', 'CPU'] : ['CPU'];
    let lastError: unknown = null;
    for (const delegate of delegates) {
      try {
        const landmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: msg.modelPath, delegate },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
          outputSegmentationMasks: false,
        });
        warmUp(landmarker);
        active = landmarker;
        post({ type: 'ready', delegate, loadMs: performance.now() - started });
        return;
      } catch (error) {
        lastError = error;
      }
    }
    post({
      type: 'init-error',
      message: lastError instanceof Error ? lastError.message : 'PoseLandmarker 初始化失败',
    });
  } catch (error) {
    post({
      type: 'init-error',
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

function handleDetect(msg: PoseWorkerDetectRequest): void {
  const bitmap = msg.bitmap;
  try {
    if (!active) throw new Error('姿态模型尚未就绪');
    const t0 = performance.now();
    const result = active.detectForVideo(bitmap, msg.timestampMs);
    const inferenceMs = performance.now() - t0;
    bitmap.close();
    const rawLandmarks = result.landmarks.length > 0 ? result.landmarks[0] : null;
    const rawWorld = result.worldLandmarks.length > 0 ? result.worldLandmarks[0] : null;
    const landmarks = rawLandmarks && rawLandmarks.length >= 33 ? toPoints(rawLandmarks) : null;
    const worldLandmarks = rawWorld && rawWorld.length >= 33 ? toPoints(rawWorld) : null;
    post({ type: 'result', id: msg.id, landmarks, worldLandmarks, inferenceMs });
  } catch (error) {
    try {
      bitmap.close();
    } catch {
      // 已关闭则忽略
    }
    post({
      type: 'detect-error',
      id: msg.id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

scope.onmessage = (event: MessageEvent<PoseWorkerRequest>) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'init') {
    void handleInit(msg);
  } else if (msg.type === 'detect') {
    handleDetect(msg);
  } else if (msg.type === 'close') {
    try {
      active?.close();
    } catch {
      // 已释放则忽略
    }
    active = null;
    scope.close?.();
  }
};
