import { useSyncExternalStore } from 'react';
import { cameraSession, type CameraState } from './cameraSession';

export function useCameraState(): CameraState {
  return useSyncExternalStore(
    cameraSession.subscribe,
    cameraSession.getSnapshot,
    cameraSession.getSnapshot,
  );
}
