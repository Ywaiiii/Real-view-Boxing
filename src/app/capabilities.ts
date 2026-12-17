export interface CapabilityEnv {
  isSecureContext?: boolean;
  location?: { protocol: string; hostname: string };
  mediaDevices?: { getUserMedia?: unknown; enumerateDevices?: unknown } | null;
  hasWorker?: boolean;
  hasWasm?: boolean;
}

export type CapabilityBlocker = 'insecure-context' | 'unsupported';

export interface CameraCapabilities {
  supported: boolean;
  secureContext: boolean;
  localHost: boolean;
  hasMediaDevices: boolean;
  hasGetUserMedia: boolean;
  hasEnumerateDevices: boolean;
  hasWorker: boolean;
  hasWasm: boolean;
  blocker: CapabilityBlocker | null;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function isLocalHostname(hostname: string): boolean {
  return LOCAL_HOSTS.has(hostname.toLowerCase());
}

export function isSecureForCamera(protocol: string, hostname: string): boolean {
  if (protocol === 'https:') return true;
  if (protocol === 'http:' && isLocalHostname(hostname)) return true;
  return false;
}

function resolveEnv(env?: CapabilityEnv): CapabilityEnv {
  if (env) return env;
  const win = typeof window !== 'undefined' ? window : undefined;
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  return {
    isSecureContext: win?.isSecureContext,
    location: win?.location ? { protocol: win.location.protocol, hostname: win.location.hostname } : undefined,
    mediaDevices: nav?.mediaDevices ?? null,
    hasWorker: typeof Worker !== 'undefined',
    hasWasm: typeof WebAssembly !== 'undefined',
  };
}

/**
 * 检测当前环境是否具备启用摄像头的基础能力。
 * 仅做能力判断，不触发权限弹窗；真正的设备错误由 cameraSession 处理。
 */
export function detectCameraSupport(env?: CapabilityEnv): CameraCapabilities {
  const resolved = resolveEnv(env);
  const protocol = resolved.location?.protocol ?? '';
  const hostname = resolved.location?.hostname ?? '';
  const localHost = protocol === 'http:' && isLocalHostname(hostname);
  const secureContext = resolved.isSecureContext === true || isSecureForCamera(protocol, hostname);
  const hasMediaDevices = Boolean(resolved.mediaDevices);
  const hasGetUserMedia = typeof resolved.mediaDevices?.getUserMedia === 'function';
  const hasEnumerateDevices = typeof resolved.mediaDevices?.enumerateDevices === 'function';
  const hasWorker = resolved.hasWorker === true;
  const hasWasm = resolved.hasWasm === true;

  let blocker: CapabilityBlocker | null = null;
  if (!secureContext) {
    blocker = 'insecure-context';
  } else if (!hasMediaDevices || !hasGetUserMedia) {
    blocker = 'unsupported';
  }

  return {
    supported: blocker === null,
    secureContext,
    localHost,
    hasMediaDevices,
    hasGetUserMedia,
    hasEnumerateDevices,
    hasWorker,
    hasWasm,
    blocker,
  };
}
