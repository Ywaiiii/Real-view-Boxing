import { describe, expect, it } from 'vitest';
import { ActionRecognizer } from '../../src/vision/ActionRecognizer';
import {
  CALIBRATION_STORAGE_KEY,
  CALIBRATION_VERSION,
  StanceCalibrator,
  clearCalibrationProfile,
  loadCalibrationProfile,
  sanitizeCalibrationProfile,
  saveCalibrationProfile,
  type CalibrationProfile,
  type CalibrationStorage,
} from '../../src/vision/calibration';
import { configFromPreset } from '../../src/vision/config';
import type { ActionEvent, ActionEventType } from '../../src/vision/types';
import { buildPose, FIXTURE_ASPECT, type PoseFrame, type PoseOptions } from './visionFixtures';

const FRAME_MS = 1000 / 60;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function runCalibration(
  poseAt: (elapsedMs: number, index: number) => PoseFrame | null,
  options: { durationMs?: number; stepMs?: number } = {},
) {
  const durationMs = options.durationMs ?? 1800;
  const stepMs = options.stepMs ?? 50;
  const calibrator = new StanceCalibrator({ durationMs, aspect: FIXTURE_ASPECT });
  calibrator.begin(0);
  let status = calibrator.getStatus();
  for (let t = 0, index = 0; t < durationMs; t += stepMs, index += 1) {
    const frame = poseAt(t, index);
    status = calibrator.addFrame(frame?.landmarks ?? null, frame?.worldLandmarks ?? null, t);
    if (status.phase !== 'collecting') return { calibrator, status };
  }
  status = calibrator.tick(durationMs);
  return { calibrator, status };
}

class MemoryCalibrationStorage implements CalibrationStorage {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

describe('StanceCalibrator · 站姿校准采集', () => {
  it('稳定站姿 1.8s：输出包含肩宽 / 躯干 / 中线 / 质量评分的校准档案', () => {
    const { status } = runCalibration(() => buildPose());
    expect(status.phase).toBe('done');
    expect(status.failReason).toBeNull();
    expect(status.validFrames).toBe(36);
    expect(status.hint).toContain('校准完成');

    const profile = status.profile!;
    expect(profile).not.toBeNull();
    expect(profile.version).toBe(CALIBRATION_VERSION);
    expect(profile.shoulderWidth).toBeCloseTo(0.288, 3);
    expect(profile.torsoImg).toBeCloseTo(0.36, 3);
    expect(profile.torsoW).toBeCloseTo(0.45, 3);
    expect(profile.centerX).toBeCloseTo(FIXTURE_ASPECT * 0.5, 3);
    expect(profile.aspect).toBeCloseTo(FIXTURE_ASPECT, 3);
    expect(profile.samples).toBe(36);
    expect(profile.quality).toBeGreaterThan(0.9);
    expect(profile.quality).toBeLessThanOrEqual(1);
    expect(profile.capturedAt).toBeGreaterThan(0);
  });

  it('采集中实时回报进度与提示', () => {
    const calibrator = new StanceCalibrator({ durationMs: 1800, aspect: FIXTURE_ASPECT });
    calibrator.begin(0);
    const pose = buildPose();
    let status = calibrator.addFrame(pose.landmarks, pose.worldLandmarks, 900);
    expect(status.phase).toBe('collecting');
    expect(status.progress).toBeCloseTo(0.5, 2);
    expect(status.hint).toContain('正在采集站姿');
    expect(status.validFrames).toBe(1);

    // 还没采到任何有效帧时给出针对性指导
    const empty = new StanceCalibrator({ aspect: FIXTURE_ASPECT });
    empty.begin(0);
    status = empty.addFrame(null, null, 400);
    expect(status.phase).toBe('collecting');
    expect(status.hint).toContain('未检测到人体');

    // 采到足够有效帧后即使摄像头不再出帧，tick 仍能按时收尾并产出档案
    for (let t = 50; t <= 550; t += 50) {
      calibrator.addFrame(pose.landmarks, pose.worldLandmarks, t);
    }
    status = calibrator.tick(1800);
    expect(status.phase).toBe('done');
    expect(status.profile).not.toBeNull();
  });

  it('画面中无人：校准失败并提示站到镜头前', () => {
    const { status } = runCalibration(() => null);
    expect(status.phase).toBe('failed');
    expect(status.failReason).toBe('no-person');
    expect(status.profile).toBeNull();
    expect(status.hint).toContain('未检测到人体');
  });

  it('躯干关键点可见度不足：失败原因 body-low-visibility', () => {
    const { status } = runCalibration(() => buildPose({ visibility: { leftShoulder: 0.2 } }));
    expect(status.phase).toBe('failed');
    expect(status.failReason).toBe('body-low-visibility');
    expect(status.hint).toContain('躯干关键点不清晰');
  });

  it('双拳未完整入镜：失败原因 hands-not-visible', () => {
    const { status } = runCalibration(() => buildPose({ visibility: { leftWrist: 0.1 } }));
    expect(status.phase).toBe('failed');
    expect(status.failReason).toBe('hands-not-visible');
    expect(status.hint).toContain('双拳没有完整入镜');
  });

  it('左右不停晃动：稳定度不足，失败原因 unstable', () => {
    const { status } = runCalibration((_t, index) =>
      buildPose({ shiftX: index % 2 === 0 ? -0.22 : 0.22 }),
    );
    expect(status.phase).toBe('failed');
    expect(status.failReason).toBe('unstable');
    expect(status.hint).toContain('不够稳定');
  });

  it('有效帧占比过低（大部分时间人体丢失）：失败原因 unstable', () => {
    const { status } = runCalibration((t) => (t % 200 === 0 ? buildPose() : null));
    expect(status.phase).toBe('failed');
    expect(status.failReason).toBe('unstable');
  });

  it('有效帧少于最低要求：失败且不产出档案', () => {
    const { status } = runCalibration((t) => (t === 0 ? buildPose() : null));
    expect(status.phase).toBe('failed');
    expect(status.profile).toBeNull();
    expect(status.validFrames).toBe(1);
  });

  it('cancel 立即回到 idle 并清空采样', () => {
    const calibrator = new StanceCalibrator({ aspect: FIXTURE_ASPECT });
    calibrator.begin(0);
    const pose = buildPose();
    calibrator.addFrame(pose.landmarks, pose.worldLandmarks, 100);
    expect(calibrator.getStatus().phase).toBe('collecting');
    calibrator.cancel();
    const status = calibrator.getStatus();
    expect(status.phase).toBe('idle');
    expect(status.profile).toBeNull();
    expect(status.validFrames).toBe(0);
  });

  it('忽略带有非有限数值的关键点（不因坏数据崩溃或产出档案）', () => {
    const { status } = runCalibration(() => {
      const pose = buildPose();
      pose.landmarks[15] = { ...pose.landmarks[15]!, x: Number.NaN };
      return pose;
    });
    expect(status.phase).toBe('failed');
    expect(status.failReason).toBe('hands-not-visible');
  });
});

describe('校准档案 · 清洗与本地存取', () => {
  const valid: CalibrationProfile = {
    version: CALIBRATION_VERSION,
    shoulderWidth: 0.288,
    torsoImg: 0.36,
    torsoW: 0.45,
    centerX: 0.6667,
    aspect: FIXTURE_ASPECT,
    quality: 0.95,
    samples: 36,
    capturedAt: 1700000000000,
  };

  it('保存 / 读取 / 清除闭环，存储键独立于战绩与设置', () => {
    const storage = new MemoryCalibrationStorage();
    expect(loadCalibrationProfile(storage)).toBeNull();
    expect(saveCalibrationProfile(valid, storage)).toBe(true);
    expect(storage.map.has(CALIBRATION_STORAGE_KEY)).toBe(true);
    expect(CALIBRATION_STORAGE_KEY).not.toBe('real-boxing:v1');

    const loaded = loadCalibrationProfile(storage);
    expect(loaded).toEqual(valid);

    clearCalibrationProfile(storage);
    expect(loadCalibrationProfile(storage)).toBeNull();
  });

  it('损坏的 JSON / 错误版本 / 越界字段一律视为无校准', () => {
    const storage = new MemoryCalibrationStorage();
    storage.setItem(CALIBRATION_STORAGE_KEY, '{not-json');
    expect(loadCalibrationProfile(storage)).toBeNull();

    storage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify({ ...valid, version: 2 }));
    expect(loadCalibrationProfile(storage)).toBeNull();

    storage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify({ ...valid, shoulderWidth: 0 }));
    expect(loadCalibrationProfile(storage)).toBeNull();

    storage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify({ ...valid, aspect: 99 }));
    expect(loadCalibrationProfile(storage)).toBeNull();

    storage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify({ ...valid, samples: 0 }));
    expect(loadCalibrationProfile(storage)).toBeNull();
  });

  it('sanitize 拒绝非对象与缺字段输入；保存非法档案返回 false', () => {
    expect(sanitizeCalibrationProfile(null)).toBeNull();
    expect(sanitizeCalibrationProfile('x')).toBeNull();
    expect(sanitizeCalibrationProfile([])).toBeNull();
    expect(sanitizeCalibrationProfile({ ...valid, centerX: 'middle' })).toBeNull();
    const storage = new MemoryCalibrationStorage();
    expect(
      saveCalibrationProfile({ ...valid, shoulderWidth: Number.NaN }, storage),
    ).toBe(false);
    expect(storage.map.size).toBe(0);
  });
});

interface RigEvents {
  events: ActionEvent[];
}

function makeRig(config?: Parameters<typeof configFromPreset>[0]) {
  const recognizer = new ActionRecognizer(configFromPreset(config ?? 'standard'), FIXTURE_ASPECT);
  const rig: RigEvents & {
    recognizer: ActionRecognizer;
    now: number;
    feed: (
      durationMs: number,
      pose: PoseFrame | ((elapsedMs: number) => PoseFrame | null) | null,
    ) => void;
    types: () => ActionEventType[];
  } = {
    recognizer,
    events: [],
    now: 0,
    feed(durationMs, pose) {
      const frames = Math.max(1, Math.round(durationMs / FRAME_MS));
      const dt = durationMs / frames;
      for (let i = 0; i < frames; i += 1) {
        rig.now += dt;
        const elapsed = (i + 1) * dt;
        const frame = typeof pose === 'function' ? pose(elapsed) : pose;
        if (!frame) {
          recognizer.markNoPose(rig.now);
          continue;
        }
        const produced = recognizer.process(frame.landmarks, frame.worldLandmarks, rig.now);
        if (produced) rig.events.push(...produced);
      }
    },
    types() {
      return rig.events.map((event) => event.type);
    },
  };
  return rig;
}

function punchSegment(side: 'left' | 'right'): (elapsed: number) => PoseFrame {
  const extendMs = 160;
  const holdMs = 120;
  const retractMs = 200;
  return (elapsed) => {
    let progress: number;
    if (elapsed <= extendMs) progress = elapsed / extendMs;
    else if (elapsed <= extendMs + holdMs) progress = 1;
    else progress = clamp01(1 - (elapsed - extendMs - holdMs) / retractMs);
    const extra: PoseOptions = { leftPunch: 0, rightPunch: 0 };
    if (side === 'left') extra.leftPunch = progress;
    else extra.rightPunch = progress;
    return buildPose(extra);
  };
}

describe('ActionRecognizer · 校准档案锚定', () => {
  const profile: CalibrationProfile = {
    version: CALIBRATION_VERSION,
    shoulderWidth: 0.288,
    torsoImg: 0.36,
    torsoW: 0.45,
    centerX: 0.6667,
    aspect: FIXTURE_ASPECT,
    quality: 0.95,
    samples: 36,
    capturedAt: 1,
  };

  it('applyCalibration 清洗非法档案并可用 null 清除', () => {
    const recognizer = new ActionRecognizer(configFromPreset('standard'), FIXTURE_ASPECT);
    recognizer.applyCalibration(profile);
    expect(recognizer.getCalibration()?.shoulderWidth).toBeCloseTo(0.288, 3);

    recognizer.applyCalibration({ ...profile, version: 99 });
    expect(recognizer.getCalibration()).toBeNull();

    recognizer.applyCalibration(profile);
    recognizer.applyCalibration(null);
    expect(recognizer.getCalibration()).toBeNull();
  });

  it('应用校准后首帧即具备身体尺度：无需热身即可稳定识别左右直拳', () => {
    const rig = makeRig();
    rig.recognizer.applyCalibration(profile);
    // 直接开始动作（仅 300ms 格挡预备，远短于未校准时的尺度学习期）
    rig.feed(300, buildPose());
    rig.events.length = 0;
    rig.feed(160 + 120 + 200, punchSegment('left'));
    rig.feed(200, buildPose());
    expect(rig.types()).toContain('PUNCH_LEFT');
    expect(rig.types()).not.toContain('PUNCH_RIGHT');

    rig.events.length = 0;
    rig.feed(200, buildPose());
    rig.feed(160 + 120 + 200, punchSegment('right'));
    rig.feed(200, buildPose());
    expect(rig.types()).toContain('PUNCH_RIGHT');
    expect(rig.types()).not.toContain('PUNCH_LEFT');
  });

  it('reset 与人体短暂丢失后校准档案仍保留，识别可继续', () => {
    const rig = makeRig();
    rig.recognizer.applyCalibration(profile);

    rig.feed(400, buildPose());
    rig.recognizer.reset(true);
    expect(rig.recognizer.getCalibration()).not.toBeNull();

    // 人体离开画面 400ms 再回来：尺度锚点不丢失，基线重新锚定
    rig.feed(400, buildPose());
    rig.feed(400, null);
    rig.feed(400, buildPose());
    rig.events.length = 0;
    rig.feed(160 + 120 + 200, punchSegment('left'));
    rig.feed(200, buildPose());
    expect(rig.types()).toContain('PUNCH_LEFT');

    // 校准后闪避基线仍工作：向左横移触发 DODGE_LEFT
    rig.events.length = 0;
    rig.feed(300, buildPose());
    rig.feed(240 + 240 + 240, (t) => {
      let meters: number;
      if (t <= 240) meters = (-0.24 * t) / 240;
      else if (t <= 480) meters = -0.24;
      else meters = -0.24 * Math.max(0, 1 - (t - 480) / 240);
      return buildPose({ shiftX: meters });
    });
    rig.feed(300, buildPose());
    expect(rig.types()).toContain('DODGE_LEFT');
    expect(rig.types()).not.toContain('DODGE_RIGHT');
  });
});
