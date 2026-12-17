import { detectCameraSupport } from './capabilities';
import {
  CAMERA_ERROR_INFO,
  cameraSupportError,
  classifyMediaError,
  type CameraErrorInfo,
} from './cameraErrors';

export type CameraStatus = 'idle' | 'starting' | 'ready' | 'error';

export interface CameraDevice {
  deviceId: string;
  label: string;
}

export interface CameraState {
  status: CameraStatus;
  stream: MediaStream | null;
  deviceId: string | null;
  devices: CameraDevice[];
  error: CameraErrorInfo | null;
}

type Listener = () => void;

const PREFERRED_CONSTRAINTS: MediaStreamConstraints = {
  video: {
    facingMode: 'user',
    width: { ideal: 640 },
    height: { ideal: 480 },
  },
  audio: false,
};

function buildConstraints(deviceId?: string): MediaStreamConstraints {
  if (deviceId) {
    return {
      video: {
        deviceId: { exact: deviceId },
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    };
  }
  return PREFERRED_CONSTRAINTS;
}

function isConstraintFailure(error: unknown): boolean {
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name: unknown }).name)
      : '';
  return (
    name === 'OverconstrainedError' ||
    name === 'ConstraintNotSatisfiedError' ||
    name === 'TypeError'
  );
}

function stopStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // 轨道可能已被浏览器回收，忽略
    }
  }
}

/**
 * 模块级摄像头会话单例：管理 MediaStream 生命周期、设备切换与错误分类。
 * 约束：任何时刻最多持有一条活动流；stop() 后必须释放所有轨道。
 */
class CameraSession {
  private state: CameraState = {
    status: 'idle',
    stream: null,
    deviceId: null,
    devices: [],
    error: null,
  };
  private readonly listeners = new Set<Listener>();
  private token = 0;
  /** 当前活动视频轨道的 ended 监听清理函数（设备拔出 / 权限被收回时触发） */
  private detachTrack: (() => void) | null = null;

  getSnapshot = (): CameraState => this.state;

  /** 先解除监听再停止轨道，避免主动关闭时被误判为设备断开 */
  private releaseStream(): void {
    const detach = this.detachTrack;
    this.detachTrack = null;
    if (detach) {
      try {
        detach();
      } catch {
        // 忽略已失效轨道上的监听移除错误
      }
    }
    stopStream(this.state.stream);
  }

  private attachTrack(stream: MediaStream, token: number): void {
    const track = stream.getVideoTracks()[0];
    if (!track || typeof track.addEventListener !== 'function') return;
    const handleEnded = (): void => {
      if (token !== this.token) return;
      this.detachTrack = null;
      this.token += 1;
      stopStream(stream);
      this.update({
        status: 'error',
        stream: null,
        error: CAMERA_ERROR_INFO.disconnected,
      });
    };
    track.addEventListener('ended', handleEnded);
    this.detachTrack = () => {
      track.removeEventListener('ended', handleEnded);
    };
  }

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getStream(): MediaStream | null {
    return this.state.stream;
  }

  async start(deviceId?: string): Promise<void> {
    const token = ++this.token;
    this.releaseStream();

    const supportError = cameraSupportError(detectCameraSupport());
    if (supportError) {
      this.update({
        status: 'error',
        stream: null,
        deviceId: deviceId ?? null,
        error: supportError,
      });
      return;
    }

    this.update({
      status: 'starting',
      stream: null,
      deviceId: deviceId ?? null,
      error: null,
    });

    const mediaDevices = navigator.mediaDevices;
    let stream: MediaStream | null = null;
    try {
      stream = await mediaDevices.getUserMedia(buildConstraints(deviceId));
    } catch (error) {
      if (token !== this.token) return;
      if (isConstraintFailure(error)) {
        try {
          stream = await mediaDevices.getUserMedia({ video: true, audio: false });
        } catch (fallbackError) {
          if (token !== this.token) return;
          this.update({
            status: 'error',
            stream: null,
            error: classifyMediaError(fallbackError),
          });
          return;
        }
      } else {
        this.update({
          status: 'error',
          stream: null,
          error: classifyMediaError(error),
        });
        return;
      }
    }

    if (token !== this.token) {
      stopStream(stream);
      return;
    }

    const track = stream.getVideoTracks()[0];
    const settings = typeof track?.getSettings === 'function' ? track.getSettings() : undefined;
    const actualDeviceId =
      typeof settings?.deviceId === 'string' && settings.deviceId.length > 0
        ? settings.deviceId
        : deviceId ?? null;

    this.update({
      status: 'ready',
      stream,
      deviceId: actualDeviceId,
      error: null,
    });
    this.attachTrack(stream, token);
    void this.refreshDevices();
  }

  async switchDevice(deviceId: string): Promise<void> {
    await this.start(deviceId);
  }

  retry(): Promise<void> {
    return this.start(this.state.deviceId ?? undefined);
  }

  async refreshDevices(): Promise<void> {
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!mediaDevices || typeof mediaDevices.enumerateDevices !== 'function') return;
    try {
      const all = await mediaDevices.enumerateDevices();
      const devices: CameraDevice[] = all
        .filter((device) => device.kind === 'videoinput')
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label || `摄像头 ${index + 1}`,
        }));
      this.update({ devices });
    } catch {
      // 设备枚举失败不影响已就绪的预览
    }
  }

  stop(): void {
    this.token += 1;
    this.releaseStream();
    if (this.state.status === 'idle' && !this.state.stream && !this.state.error) return;
    this.update({
      status: 'idle',
      stream: null,
      deviceId: null,
      error: null,
    });
  }

  private update(partial: Partial<CameraState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) listener();
  }
}

export const cameraSession = new CameraSession();
export type { CameraErrorInfo };
