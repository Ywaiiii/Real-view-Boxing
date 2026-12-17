import type { PoseDelegate, PosePoint } from './types';

/** Web Worker 姿态推理协议（主线程 ↔ poseWorker） */

export interface PoseWorkerInitRequest {
  type: 'init';
  wasmPath: string;
  modelPath: string;
  preferGpu: boolean;
}

export interface PoseWorkerDetectRequest {
  type: 'detect';
  id: number;
  timestampMs: number;
  bitmap: ImageBitmap;
}

export interface PoseWorkerCloseRequest {
  type: 'close';
}

export type PoseWorkerRequest =
  | PoseWorkerInitRequest
  | PoseWorkerDetectRequest
  | PoseWorkerCloseRequest;

export interface PoseWorkerReadyResponse {
  type: 'ready';
  delegate: PoseDelegate;
  loadMs: number;
}

export interface PoseWorkerInitErrorResponse {
  type: 'init-error';
  message: string;
}

export interface PoseWorkerResultResponse {
  type: 'result';
  id: number;
  landmarks: PosePoint[] | null;
  worldLandmarks: PosePoint[] | null;
  /** Worker 内 detectForVideo 调用耗时（ms） */
  inferenceMs: number;
}

export interface PoseWorkerDetectErrorResponse {
  type: 'detect-error';
  id: number;
  message: string;
}

export type PoseWorkerResponse =
  | PoseWorkerReadyResponse
  | PoseWorkerInitErrorResponse
  | PoseWorkerResultResponse
  | PoseWorkerDetectErrorResponse;
