import type { CameraCapabilities } from './capabilities';

export type CameraErrorCode =
  | 'permission-denied'
  | 'no-device'
  | 'device-busy'
  | 'insecure-context'
  | 'unsupported'
  | 'constraint'
  | 'disconnected'
  | 'unknown';

export interface CameraErrorInfo {
  code: CameraErrorCode;
  title: string;
  detail: string;
  suggestions: string[];
}

export const CAMERA_ERROR_INFO: Record<CameraErrorCode, CameraErrorInfo> = {
  'permission-denied': {
    code: 'permission-denied',
    title: '摄像头权限被拒绝',
    detail: '浏览器阻止了页面访问摄像头，暂时无法显示实时预览。',
    suggestions: [
      '点击地址栏左侧的站点图标，将“摄像头”改为“允许”后重试',
      '检查系统隐私设置（Windows：设置 → 隐私和安全性 → 相机）是否允许桌面浏览器访问',
      '如果修改过权限，请刷新页面再试一次',
    ],
  },
  'no-device': {
    code: 'no-device',
    title: '未检测到可用摄像头',
    detail: '当前设备没有找到可用的视频输入设备，或摄像头被硬件开关禁用。',
    suggestions: [
      '确认摄像头已连接（外置 USB 摄像头请换一个接口重试）',
      '笔记本请检查键盘上的摄像头物理开关或遮挡盖',
      '连接好后点击“重试”',
    ],
  },
  'device-busy': {
    code: 'device-busy',
    title: '摄像头无法启动或被占用',
    detail: '摄像头可能正被其他应用使用，或系统暂时无法读取视频流。',
    suggestions: [
      '关闭正在使用摄像头的会议、直播或相机应用后重试',
      '断开并重新连接外置摄像头',
      '仍然失败时，可先使用键盘备用模式进入对战',
    ],
  },
  'insecure-context': {
    code: 'insecure-context',
    title: '当前页面不是安全环境',
    detail: '浏览器只允许在 HTTPS 或 localhost 下访问摄像头，当前地址无法调用摄像头。',
    suggestions: [
      '本地开发请通过 http://localhost:5173 访问',
      '正式部署请为站点配置 HTTPS 证书后重新访问',
      '或者直接使用键盘备用模式开始对战',
    ],
  },
  unsupported: {
    code: 'unsupported',
    title: '当前浏览器不支持摄像头采集',
    detail: '浏览器缺少 mediaDevices.getUserMedia 接口，无法读取摄像头画面。',
    suggestions: [
      '推荐使用最新稳定版 Chrome 或 Microsoft Edge',
      '360 浏览器请切换到“极速模式”（Chromium 内核）',
      '或者使用键盘备用模式继续游戏',
    ],
  },
  constraint: {
    code: 'constraint',
    title: '摄像头不支持请求的画面参数',
    detail: '摄像头无法按默认分辨率启动，且自动降级后仍未成功。',
    suggestions: [
      '在设备列表中选择另一个摄像头重试',
      '关闭占用摄像头的其他应用',
      '或者使用键盘备用模式继续游戏',
    ],
  },
  disconnected: {
    code: 'disconnected',
    title: '摄像头连接已中断',
    detail: '摄像头可能被拔出、被系统禁用，或浏览器收回了摄像头权限，实时画面已经停止。',
    suggestions: [
      '重新插好摄像头或检查笔记本的摄像头物理开关后再点击“重试”',
      '检查浏览器地址栏的摄像头权限是否仍为“允许”',
      '仍然不可用时，可直接使用键盘备用模式继续游戏',
    ],
  },
  unknown: {
    code: 'unknown',
    title: '摄像头启动失败',
    detail: '读取摄像头时发生了未知错误。',
    suggestions: [
      '点击“重试”再试一次',
      '检查浏览器与系统权限设置',
      '或者使用键盘备用模式继续游戏',
    ],
  },
};

export function cameraSupportError(capabilities: CameraCapabilities): CameraErrorInfo | null {
  if (capabilities.blocker === 'insecure-context') return CAMERA_ERROR_INFO['insecure-context'];
  if (capabilities.blocker === 'unsupported') return CAMERA_ERROR_INFO.unsupported;
  return null;
}

export function classifyMediaError(error: unknown): CameraErrorInfo {
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name: unknown }).name)
      : '';
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : '';

  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return CAMERA_ERROR_INFO['permission-denied'];
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return CAMERA_ERROR_INFO['no-device'];
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return CAMERA_ERROR_INFO['device-busy'];
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return CAMERA_ERROR_INFO.constraint;
    case 'TypeError':
      if (/mediaDevices|getUserMedia|secure|https/i.test(message)) {
        return /secure|https/i.test(message)
          ? CAMERA_ERROR_INFO['insecure-context']
          : CAMERA_ERROR_INFO.unsupported;
      }
      return CAMERA_ERROR_INFO.unknown;
    default:
      return CAMERA_ERROR_INFO.unknown;
  }
}
