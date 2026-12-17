import { describe, expect, it } from 'vitest';
import { detectCameraSupport, isLocalHostname, isSecureForCamera } from '../../src/app/capabilities';
import { cameraSupportError, classifyMediaError } from '../../src/app/cameraErrors';

const fullMediaDevices = {
  getUserMedia: () => Promise.resolve(),
  enumerateDevices: () => Promise.resolve([]),
};

describe('capabilities —— 安全上下文与 API 能力检测', () => {
  it('HTTPS 且具备 mediaDevices 时支持摄像头', () => {
    const caps = detectCameraSupport({
      location: { protocol: 'https:', hostname: 'boxing.example.com' },
      mediaDevices: fullMediaDevices,
      hasWorker: true,
      hasWasm: true,
    });
    expect(caps.supported).toBe(true);
    expect(caps.blocker).toBeNull();
    expect(caps.secureContext).toBe(true);
    expect(caps.hasWorker).toBe(true);
    expect(caps.hasWasm).toBe(true);
  });

  it('localhost / 127.0.0.1 的 http 视为安全上下文', () => {
    expect(isLocalHostname('localhost')).toBe(true);
    expect(isLocalHostname('127.0.0.1')).toBe(true);
    expect(isLocalHostname('example.com')).toBe(false);
    expect(isSecureForCamera('http:', 'localhost')).toBe(true);
    expect(isSecureForCamera('http:', '192.168.1.20')).toBe(false);

    const caps = detectCameraSupport({
      location: { protocol: 'http:', hostname: 'localhost' },
      mediaDevices: fullMediaDevices,
    });
    expect(caps.supported).toBe(true);
    expect(caps.localHost).toBe(true);
  });

  it('非 HTTPS 且非 localhost 时返回 insecure-context 阻断', () => {
    const caps = detectCameraSupport({
      location: { protocol: 'http:', hostname: '192.168.1.20' },
      mediaDevices: fullMediaDevices,
    });
    expect(caps.supported).toBe(false);
    expect(caps.blocker).toBe('insecure-context');
    expect(cameraSupportError(caps)?.code).toBe('insecure-context');
    expect(cameraSupportError(caps)?.suggestions.length).toBeGreaterThan(0);
  });

  it('缺少 mediaDevices 或 getUserMedia 时返回 unsupported', () => {
    const noApi = detectCameraSupport({
      location: { protocol: 'https:', hostname: 'boxing.example.com' },
      mediaDevices: null,
    });
    expect(noApi.supported).toBe(false);
    expect(noApi.blocker).toBe('unsupported');
    expect(cameraSupportError(noApi)?.code).toBe('unsupported');

    const partial = detectCameraSupport({
      location: { protocol: 'https:', hostname: 'boxing.example.com' },
      mediaDevices: { enumerateDevices: () => Promise.resolve([]) },
    });
    expect(partial.supported).toBe(false);
    expect(partial.blocker).toBe('unsupported');
  });
});

describe('cameraErrors —— 设备错误分类', () => {
  it('将浏览器异常名映射为可操作的中文错误信息', () => {
    expect(classifyMediaError({ name: 'NotAllowedError' }).code).toBe('permission-denied');
    expect(classifyMediaError({ name: 'PermissionDeniedError' }).code).toBe('permission-denied');
    expect(classifyMediaError({ name: 'NotFoundError' }).code).toBe('no-device');
    expect(classifyMediaError({ name: 'NotReadableError' }).code).toBe('device-busy');
    expect(classifyMediaError({ name: 'TrackStartError' }).code).toBe('device-busy');
    expect(classifyMediaError({ name: 'OverconstrainedError' }).code).toBe('constraint');
    expect(
      classifyMediaError({ name: 'TypeError', message: 'Cannot read properties of undefined (reading getMediaDevices)' })
        .code,
    ).toBe('unsupported');
    expect(classifyMediaError({ name: 'TypeError', message: 'Only secure origins are allowed' }).code).toBe(
      'insecure-context',
    );
    expect(classifyMediaError(new Error('boom')).code).toBe('unknown');
    expect(classifyMediaError(null).code).toBe('unknown');

    for (const name of ['NotAllowedError', 'NotFoundError', 'NotReadableError']) {
      const info = classifyMediaError({ name });
      expect(info.title.length).toBeGreaterThan(0);
      expect(info.detail.length).toBeGreaterThan(0);
      expect(info.suggestions.length).toBeGreaterThanOrEqual(2);
    }
  });
});
