import { describe, expect, it } from 'vitest';
import { copyPerfSnapshot, PerfMonitor } from '../../src/vision/perf';
import { deriveRecognitionStatus, type RecognitionStatusInput } from '../../src/vision/status';
import { SKELETON_BONES, SKELETON_POINTS } from '../../src/vision/skeleton';

describe('PerfMonitor', () => {
  it('空监控返回全 0', () => {
    const perf = new PerfMonitor();
    const snap = perf.snapshot(1000);
    expect(snap).toEqual({
      loopFps: 0,
      cameraFps: 0,
      detectionFps: 0,
      inferenceMs: 0,
      inferenceMaxMs: 0,
      processMs: 0,
      droppedFrames: 0,
    });
  });

  it('统计视频新帧到达帧率与丢帧数（presented − detections）', () => {
    const perf = new PerfMonitor();
    for (let i = 0; i < 30; i += 1) {
      const t = 1000 + i * (1000 / 30);
      perf.recordPresented(t);
      if (i % 2 === 0) perf.recordDetection(t, 9, 0.03);
    }
    const snap = perf.snapshot(2000);
    expect(snap.cameraFps).toBeGreaterThan(28);
    expect(snap.cameraFps).toBeLessThan(31);
    expect(snap.detectionFps).toBeGreaterThan(13);
    expect(snap.detectionFps).toBeLessThan(16);
    expect(snap.droppedFrames).toBe(15);
    // 未到达的帧不会让丢帧数为负
    perf.recordDetection(2000, 9, 0.03);
    expect(perf.snapshot(2000).droppedFrames).toBe(14);
    perf.reset();
    expect(perf.snapshot(2000)).toEqual({
      loopFps: 0,
      cameraFps: 0,
      detectionFps: 0,
      inferenceMs: 0,
      inferenceMaxMs: 0,
      processMs: 0,
      droppedFrames: 0,
    });
  });

  it('按时间窗统计 rAF 循环与推理帧率、推理/判定耗时', () => {
    const perf = new PerfMonitor();
    // 1 秒内 60 次 rAF，30 次推理
    for (let i = 0; i < 60; i += 1) {
      const t = 1000 + i * (1000 / 60);
      perf.recordLoop(t);
      if (i % 2 === 0) perf.recordDetection(t, 10 + (i % 4), 0.05);
    }
    const snap = perf.snapshot(2100);
    expect(snap.loopFps).toBeGreaterThan(57);
    expect(snap.loopFps).toBeLessThan(61);
    expect(snap.detectionFps).toBeGreaterThan(28);
    expect(snap.detectionFps).toBeLessThan(31);
    expect(snap.inferenceMs).toBeGreaterThanOrEqual(10);
    expect(snap.inferenceMaxMs).toBeGreaterThanOrEqual(snap.inferenceMs);
    expect(snap.processMs).toBeCloseTo(0.05, 5);
  });

  it('超出时间窗的旧帧不再计入帧率，长时间停滞后归零', () => {
    const perf = new PerfMonitor();
    for (let i = 0; i < 30; i += 1) {
      perf.recordLoop(1000 + i * 16);
      perf.recordDetection(1000 + i * 16, 8, 0.02);
    }
    expect(perf.snapshot(1500).loopFps).toBeGreaterThan(50);
    expect(perf.snapshot(1000 + 30 * 16 + 5000).loopFps).toBe(0);
    expect(perf.snapshot(1000 + 30 * 16 + 5000).detectionFps).toBe(0);
  });

  it('环形缓冲溢出后仍保持稳定（>240 帧、>45 次推理）', () => {
    const perf = new PerfMonitor();
    let t = 0;
    for (let i = 0; i < 600; i += 1) {
      t += 1000 / 60;
      perf.recordLoop(t);
      perf.recordDetection(t, 12, 0.03);
    }
    const snap = perf.snapshot(t + 1000 / 60);
    expect(snap.loopFps).toBeGreaterThan(57);
    expect(snap.loopFps).toBeLessThan(61);
    expect(snap.detectionFps).toBeGreaterThan(57);
    expect(snap.inferenceMs).toBeCloseTo(12, 5);
    expect(snap.inferenceMaxMs).toBeCloseTo(12, 5);
    expect(snap.processMs).toBeCloseTo(0.03, 5);
  });

  it('reset 清空所有统计；snapshot 复用对象而 copyPerfSnapshot 产生独立拷贝', () => {
    const perf = new PerfMonitor();
    for (let i = 0; i < 20; i += 1) {
      perf.recordLoop(100 + i * 16);
      perf.recordDetection(100 + i * 16, 15, 0.04);
    }
    const snap = perf.snapshot(500);
    const copy = copyPerfSnapshot(snap);
    expect(copy).not.toBe(snap);
    expect(copy).toEqual(snap);
    expect(perf.snapshot(500)).toBe(snap);

    perf.reset();
    expect(snap.loopFps).toBe(0);
    expect(snap.detectionFps).toBe(0);
    expect(snap.inferenceMs).toBe(0);
    expect(snap.processMs).toBe(0);
    expect(copy.loopFps).toBeGreaterThan(0);
  });
});

describe('deriveRecognitionStatus', () => {
  const base: RecognitionStatusInput = {
    cameraStatus: 'ready',
    modelStatus: 'ready',
    loopRunning: true,
    loopError: false,
    hasProcessedFrame: true,
    poseVisible: true,
    bodyValid: true,
  };

  it('正常追踪时返回 tracking', () => {
    expect(deriveRecognitionStatus(base)).toBe('tracking');
  });

  it('按优先级处理错误与未就绪状态', () => {
    expect(deriveRecognitionStatus({ ...base, loopError: true, cameraStatus: 'error' })).toBe('error');
    expect(
      deriveRecognitionStatus({ ...base, cameraStatus: 'error', modelStatus: 'loading' }),
    ).toBe('error');
    expect(
      deriveRecognitionStatus({ ...base, cameraStatus: 'starting', loopError: true }),
    ).toBe('error');
    expect(deriveRecognitionStatus({ ...base, cameraStatus: 'idle' })).toBe('idle');
    expect(deriveRecognitionStatus({ ...base, cameraStatus: 'starting' })).toBe('idle');
    expect(deriveRecognitionStatus({ ...base, modelStatus: 'error' })).toBe('error');
    expect(deriveRecognitionStatus({ ...base, modelStatus: 'loading' })).toBe('model-loading');
    expect(deriveRecognitionStatus({ ...base, modelStatus: 'idle' })).toBe('model-loading');
    expect(deriveRecognitionStatus({ ...base, loopRunning: false })).toBe('model-loading');
  });

  it('循环启动后依次区分 ready / no-person / low-confidence / tracking', () => {
    expect(deriveRecognitionStatus({ ...base, hasProcessedFrame: false })).toBe('ready');
    expect(
      deriveRecognitionStatus({ ...base, hasProcessedFrame: false, poseVisible: false }),
    ).toBe('ready');
    expect(deriveRecognitionStatus({ ...base, poseVisible: false })).toBe('no-person');
    expect(
      deriveRecognitionStatus({ ...base, poseVisible: false, bodyValid: false }),
    ).toBe('no-person');
    expect(deriveRecognitionStatus({ ...base, bodyValid: false })).toBe('low-confidence');
  });
});

describe('骨骼模型常量', () => {
  it('33 个关键点、35 段骨骼，索引均合法且左右手部关键点存在', () => {
    expect(SKELETON_POINTS).toBe(33);
    expect(SKELETON_BONES.length).toBe(35);
    for (const bone of SKELETON_BONES) {
      expect(bone.from).toBeGreaterThanOrEqual(0);
      expect(bone.to).toBeGreaterThanOrEqual(0);
      expect(bone.from).toBeLessThan(SKELETON_POINTS);
      expect(bone.to).toBeLessThan(SKELETON_POINTS);
      expect(bone.from).not.toBe(bone.to);
    }
  });
});
