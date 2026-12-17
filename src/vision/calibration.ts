import { clamp, clamp01 } from './filters';
import type { PosePoint } from './types';

const L_SHOULDER = 11;
const R_SHOULDER = 12;
const L_ELBOW = 13;
const R_ELBOW = 14;
const L_WRIST = 15;
const R_WRIST = 16;
const L_HIP = 23;
const R_HIP = 24;

const MIN_SHOULDER_WIDTH = 0.06;
const MAX_SHOULDER_WIDTH = 0.9;
const MIN_TORSO_RATIO = 0.9;
const MAX_TORSO_RATIO = 2.6;
const MIN_WORLD_SHOULDER_WIDTH = 0.08;
const MAX_WORLD_SHOULDER_WIDTH = 1.2;

export const CALIBRATION_VERSION = 1;
export const CALIBRATION_DURATION_MS = 1800;
export const CALIBRATION_MIN_VALID_FRAMES = 6;
export const CALIBRATION_STORAGE_KEY = 'real-boxing:calibration:v1';

/** 站姿校准结果：识别器用它作为身体尺度与站姿基线的初始锚点 */
export interface CalibrationProfile {
  version: number;
  /** 镜像+宽高比空间的平滑肩宽（S） */
  shoulderWidth: number;
  /** 肩中点到髋中点的图像高度 */
  torsoImg: number;
  /** 世界系躯干长度（米） */
  torsoW: number;
  /** 镜像+宽高比空间中的躯干中线 x（闪避基线） */
  centerX: number;
  /** 采集时的画面宽高比 */
  aspect: number;
  /** 0..1，姿态稳定度与有效帧占比综合评分 */
  quality: number;
  samples: number;
  capturedAt: number;
}

export type CalibrationPhase = 'idle' | 'collecting' | 'done' | 'failed';
export type CalibrationFailReason =
  | 'no-person'
  | 'body-low-visibility'
  | 'hands-not-visible'
  | 'unstable';

export interface CalibrationStatus {
  phase: CalibrationPhase;
  /** 采集进度 0..1 */
  progress: number;
  hint: string;
  validFrames: number;
  profile: CalibrationProfile | null;
  failReason: CalibrationFailReason | null;
}

export interface StanceCalibratorOptions {
  durationMs?: number;
  minBodyVisibility?: number;
  minHandVisibility?: number;
  aspect?: number;
}

interface CalibrationSample {
  shoulderWidth: number;
  torsoImg: number;
  torsoW: number;
  centerX: number;
}

const FAIL_HINTS: Record<CalibrationFailReason, string> = {
  'no-person': '未检测到人体：请站到镜头前，让头部到腰部完整入镜后再开始校准。',
  'body-low-visibility': '躯干关键点不清晰：请正对镜头站直，避免逆光和遮挡，后退半步让上半身完整入镜。',
  'hands-not-visible': '双拳没有完整入镜：请把双拳抬到下巴两侧、手肘自然下垂，再重新校准。',
  unstable: '动作或站位不够稳定：校准期间请保持自然站立、双拳护住下巴不动，然后重试。',
};

function isFinitePoint(point: PosePoint | undefined): point is PosePoint {
  return (
    !!point &&
    Number.isFinite(point.x) &&
    Number.isFinite(point.y) &&
    Number.isFinite(point.z)
  );
}

function visibilityOf(point: PosePoint): number {
  return clamp01(point.visibility ?? 0);
}

function mean(values: number[]): number {
  let sum = 0;
  for (const value of values) sum += value;
  return values.length > 0 ? sum / values.length : 0;
}

function stdDev(values: number[], avg: number): number {
  if (values.length === 0) return 1;
  let sum = 0;
  for (const value of values) {
    const d = value - avg;
    sum += d * d;
  }
  return Math.sqrt(sum / values.length);
}

/**
 * 站姿校准器（纯 TypeScript，可单测）：
 * 在固定时间窗内采集真实姿态帧，统计肩宽、躯干长度与站姿中线；
 * 帧数不足或晃动明显时明确失败并给出对应指导，绝不输出伪造的校准数据。
 */
export class StanceCalibrator {
  private readonly durationMs: number;
  private readonly minBodyVisibility: number;
  private readonly minHandVisibility: number;
  private aspect: number;

  private phase: CalibrationPhase = 'idle';
  private startedAt = 0;
  private lastNow = 0;
  private totalFrames = 0;
  private validFrames = 0;
  private lastReject: CalibrationFailReason = 'no-person';
  private samples: CalibrationSample[] = [];
  private profile: CalibrationProfile | null = null;
  private failReason: CalibrationFailReason | null = null;

  constructor(options: StanceCalibratorOptions = {}) {
    this.durationMs = options.durationMs ?? CALIBRATION_DURATION_MS;
    this.minBodyVisibility = options.minBodyVisibility ?? 0.55;
    this.minHandVisibility = options.minHandVisibility ?? 0.5;
    this.aspect = options.aspect ?? 4 / 3;
  }

  setAspect(aspect: number): void {
    if (Number.isFinite(aspect) && aspect > 0.2 && aspect < 5) this.aspect = aspect;
  }

  begin(now: number): void {
    this.phase = 'collecting';
    this.startedAt = now;
    this.lastNow = now;
    this.totalFrames = 0;
    this.validFrames = 0;
    this.lastReject = 'no-person';
    this.samples = [];
    this.profile = null;
    this.failReason = null;
  }

  cancel(): void {
    this.phase = 'idle';
    this.samples = [];
    this.profile = null;
    this.failReason = null;
  }

  addFrame(
    landmarks: readonly PosePoint[] | null | undefined,
    worldLandmarks: readonly PosePoint[] | null | undefined,
    now: number,
  ): CalibrationStatus {
    if (this.phase !== 'collecting') return this.getStatus();
    this.lastNow = now;
    if (now - this.startedAt >= this.durationMs) {
      this.finish();
      return this.getStatus();
    }
    this.totalFrames += 1;
    const sample = this.extract(landmarks, worldLandmarks);
    if (sample) {
      this.validFrames += 1;
      this.samples.push(sample);
    }
    return this.getStatus();
  }

  /** 摄像头长时间无新帧时由外部定时器推进，保证校准一定会按时结束 */
  tick(now: number): CalibrationStatus {
    if (this.phase !== 'collecting') return this.getStatus();
    this.lastNow = now;
    if (now - this.startedAt >= this.durationMs) {
      this.finish();
    }
    return this.getStatus();
  }

  getStatus(): CalibrationStatus {
    if (this.phase === 'collecting') {
      const elapsed = Math.max(0, this.lastNow - this.startedAt);
      const progress = clamp01(elapsed / this.durationMs);
      const remainSec = Math.max(0, (this.durationMs - elapsed) / 1000).toFixed(1);
      let hint: string;
      if (this.validFrames === 0) {
        hint = `${FAIL_HINTS[this.lastReject]}（剩余 ${remainSec}s）`;
      } else {
        hint = `正在采集站姿… 请保持不动（剩余 ${remainSec}s）`;
      }
      return {
        phase: 'collecting',
        progress,
        hint,
        validFrames: this.validFrames,
        profile: null,
        failReason: null,
      };
    }
    if (this.phase === 'done' && this.profile) {
      return {
        phase: 'done',
        progress: 1,
        hint: `校准完成 · 稳定度 ${Math.round(this.profile.quality * 100)}%`,
        validFrames: this.validFrames,
        profile: this.profile,
        failReason: null,
      };
    }
    if (this.phase === 'failed') {
      const reason = this.failReason ?? 'unstable';
      return {
        phase: 'failed',
        progress: 0,
        hint: FAIL_HINTS[reason],
        validFrames: this.validFrames,
        profile: null,
        failReason: reason,
      };
    }
    return { phase: 'idle', progress: 0, hint: '', validFrames: 0, profile: null, failReason: null };
  }

  // ---------------------------------------------------------------- internal

  private extract(
    landmarks: readonly PosePoint[] | null | undefined,
    worldLandmarks: readonly PosePoint[] | null | undefined,
  ): CalibrationSample | null {
    if (!landmarks || !worldLandmarks || landmarks.length <= R_HIP || worldLandmarks.length <= R_HIP) {
      this.lastReject = 'no-person';
      return null;
    }
    const lsh = landmarks[L_SHOULDER];
    const rsh = landmarks[R_SHOULDER];
    const lel = landmarks[L_ELBOW];
    const rel = landmarks[R_ELBOW];
    const lwr = landmarks[L_WRIST];
    const rwr = landmarks[R_WRIST];
    const lhip = landmarks[L_HIP];
    const rhip = landmarks[R_HIP];
    if (
      !isFinitePoint(lsh) ||
      !isFinitePoint(rsh) ||
      !isFinitePoint(lhip) ||
      !isFinitePoint(rhip)
    ) {
      this.lastReject = 'no-person';
      return null;
    }
    const shoulderVis = Math.min(visibilityOf(lsh), visibilityOf(rsh));
    const hipVis = Math.min(visibilityOf(lhip), visibilityOf(rhip));
    if (shoulderVis < this.minBodyVisibility || hipVis < this.minBodyVisibility) {
      this.lastReject = 'body-low-visibility';
      return null;
    }

    const aspect = this.aspect;
    const lshX = (1 - lsh.x) * aspect;
    const rshX = (1 - rsh.x) * aspect;
    const shMidX = (lshX + rshX) * 0.5;
    const shMidY = (lsh.y + rsh.y) * 0.5;
    const shoulderWidth = Math.hypot(lshX - rshX, lsh.y - rsh.y);
    const torsoImg = (lhip.y + rhip.y) * 0.5 - shMidY;
    if (
      !Number.isFinite(shoulderWidth) ||
      shoulderWidth < MIN_SHOULDER_WIDTH ||
      shoulderWidth > MAX_SHOULDER_WIDTH ||
      !Number.isFinite(torsoImg) ||
      torsoImg < shoulderWidth * MIN_TORSO_RATIO ||
      torsoImg > shoulderWidth * MAX_TORSO_RATIO
    ) {
      this.lastReject = 'body-low-visibility';
      return null;
    }

    if (
      !isFinitePoint(lel) ||
      !isFinitePoint(rel) ||
      !isFinitePoint(lwr) ||
      !isFinitePoint(rwr) ||
      Math.min(visibilityOf(lel), visibilityOf(lwr), visibilityOf(rel), visibilityOf(rwr)) <
        this.minHandVisibility
    ) {
      this.lastReject = 'hands-not-visible';
      return null;
    }

    const wLsh = worldLandmarks[L_SHOULDER];
    const wRsh = worldLandmarks[R_SHOULDER];
    const wLhip = worldLandmarks[L_HIP];
    const wRhip = worldLandmarks[R_HIP];
    if (
      !isFinitePoint(wLsh) ||
      !isFinitePoint(wRsh) ||
      !isFinitePoint(wLhip) ||
      !isFinitePoint(wRhip)
    ) {
      this.lastReject = 'body-low-visibility';
      return null;
    }
    const wsw = Math.hypot(wLsh.x - wRsh.x, wLsh.y - wRsh.y, wLsh.z - wRsh.z);
    if (!Number.isFinite(wsw) || wsw < MIN_WORLD_SHOULDER_WIDTH || wsw > MAX_WORLD_SHOULDER_WIDTH) {
      this.lastReject = 'body-low-visibility';
      return null;
    }
    const torsoW = Math.hypot(
      (wLsh.x + wRsh.x - wLhip.x - wRhip.x) * 0.5,
      (wLsh.y + wRsh.y - wLhip.y - wRhip.y) * 0.5,
      (wLsh.z + wRsh.z - wLhip.z - wRhip.z) * 0.5,
    );
    if (!Number.isFinite(torsoW) || torsoW < wsw * 0.8 || torsoW > wsw * 2.4) {
      this.lastReject = 'body-low-visibility';
      return null;
    }

    return { shoulderWidth, torsoImg, torsoW, centerX: shMidX };
  }

  private finish(): void {
    if (this.validFrames < CALIBRATION_MIN_VALID_FRAMES || this.samples.length === 0) {
      this.phase = 'failed';
      this.failReason = this.validFrames === 0 ? this.lastReject : 'unstable';
      return;
    }
    const sList = this.samples.map((s) => s.shoulderWidth);
    const cList = this.samples.map((s) => s.centerX);
    const meanS = mean(sList);
    const meanC = mean(cList);
    const cvS = stdDev(sList, meanS) / Math.max(meanS, 1e-3);
    const centerShift = stdDev(cList, meanC) / Math.max(meanS, 1e-3);
    const stability = clamp01(1 - Math.max(cvS / 0.2, centerShift / 0.3));
    const validRatio = clamp01(this.samples.length / Math.max(1, this.totalFrames));
    if (stability < 0.25 || validRatio < 0.45) {
      this.phase = 'failed';
      this.failReason = 'unstable';
      return;
    }
    const profile: CalibrationProfile = {
      version: CALIBRATION_VERSION,
      shoulderWidth: round4(meanS),
      torsoImg: round4(mean(this.samples.map((s) => s.torsoImg))),
      torsoW: round4(mean(this.samples.map((s) => s.torsoW))),
      centerX: round4(meanC),
      aspect: round4(this.aspect),
      quality: round3(clamp01(0.35 + 0.35 * stability + 0.3 * validRatio)),
      samples: this.samples.length,
      capturedAt: Date.now(),
    };
    this.profile = profile;
    this.failReason = null;
    this.phase = 'done';
  }
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** 清洗外部来源（localStorage）的校准档案；任何字段非法都返回 null，绝不带入坏数据 */
export function sanitizeCalibrationProfile(raw: unknown): CalibrationProfile | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const num = (key: string): number =>
    typeof src[key] === 'number' && Number.isFinite(src[key]) ? (src[key] as number) : Number.NaN;
  if (src.version !== CALIBRATION_VERSION) return null;
  const shoulderWidth = num('shoulderWidth');
  const torsoImg = num('torsoImg');
  const torsoW = num('torsoW');
  const centerX = num('centerX');
  const aspect = num('aspect');
  const quality = num('quality');
  const samples = num('samples');
  const capturedAt = num('capturedAt');
  if (
    !(shoulderWidth > 0.01 && shoulderWidth < 2) ||
    !(torsoImg > 0.01 && torsoImg < 3) ||
    !(torsoW > 0.15 && torsoW < 1.5) ||
    !(centerX > -2 && centerX < 5) ||
    !(aspect >= 0.2 && aspect <= 5) ||
    !(quality >= 0 && quality <= 1) ||
    !(samples >= 1 && samples <= 100000) ||
    !(capturedAt >= 0)
  ) {
    return null;
  }
  return {
    version: CALIBRATION_VERSION,
    shoulderWidth,
    torsoImg,
    torsoW: clamp(torsoW, 0.2, 1.2),
    centerX,
    aspect,
    quality: clamp01(quality),
    samples: Math.round(samples),
    capturedAt,
  };
}

export interface CalibrationStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

function defaultStorage(): CalibrationStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadCalibrationProfile(storage?: CalibrationStorage | null): CalibrationProfile | null {
  const target = storage === undefined ? defaultStorage() : storage;
  if (!target) return null;
  try {
    const text = target.getItem(CALIBRATION_STORAGE_KEY);
    if (!text) return null;
    return sanitizeCalibrationProfile(JSON.parse(text));
  } catch {
    return null;
  }
}

export function saveCalibrationProfile(
  profile: CalibrationProfile,
  storage?: CalibrationStorage | null,
): boolean {
  const clean = sanitizeCalibrationProfile(profile);
  if (!clean) return false;
  const target = storage === undefined ? defaultStorage() : storage;
  if (!target) return false;
  try {
    target.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function clearCalibrationProfile(storage?: CalibrationStorage | null): void {
  const target = storage === undefined ? defaultStorage() : storage;
  if (!target) return;
  try {
    target.removeItem?.(CALIBRATION_STORAGE_KEY);
  } catch {
    // 隐私模式等场景下删除失败不影响当前对局
  }
}
