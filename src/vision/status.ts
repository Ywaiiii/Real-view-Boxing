import type { ModelStatus, RecognitionStatus } from './types';

export interface RecognitionStatusInput {
  cameraStatus: 'idle' | 'starting' | 'ready' | 'error';
  modelStatus: ModelStatus;
  loopRunning: boolean;
  loopError: boolean;
  /** 识别器是否已处理过至少一帧 */
  hasProcessedFrame: boolean;
  poseVisible: boolean;
  bodyValid: boolean;
}

/** 由摄像头 / 模型 / 识别循环 / 当前帧状态推导对用户展示的识别状态 */
export function deriveRecognitionStatus(input: RecognitionStatusInput): RecognitionStatus {
  if (input.loopError) return 'error';
  if (input.cameraStatus === 'error') return 'error';
  if (input.cameraStatus !== 'ready') return 'idle';
  if (input.modelStatus === 'error') return 'error';
  if (input.modelStatus !== 'ready') return 'model-loading';
  if (!input.loopRunning) return 'model-loading';
  if (!input.hasProcessedFrame) return 'ready';
  if (!input.poseVisible) return 'no-person';
  if (!input.bodyValid) return 'low-confidence';
  return 'tracking';
}
