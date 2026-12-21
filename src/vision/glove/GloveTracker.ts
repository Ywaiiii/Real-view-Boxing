import { clamp, clamp01, OneEuroFilter } from '../filters';
import { LM } from '../skeleton';
import type { PosePoint } from '../types';

export type GloveSide = 'left' | 'right';
export const GLOVE_SIDES: readonly GloveSide[] = ['left', 'right'];

/**
 * 拳套实时跟手系统（A 系统）的单帧读数。
 * 所有位置均为“镜像画面”语义：玩家的左手永远出现在画面左侧（对应左手套），
 * 与预览是否开启镜像无关——镜像只影响叠加层画法，不影响左右手归属。
 * 拳套平面坐标：0..1，x 向右、y 向下，与渲染画布宽高相乘即得像素位置。
 */
export interface GloveHandReading {
  /** 本帧是否看到该侧手腕/肘/肩 */
  visible: boolean;
  /**
   * 是否正在追踪：看到该手的帧为 true；短暂掉点（可见度不足 / 无人体）在 lostAfterMs 宽限期内
   * 保持 true 并保留最后有效位姿、速度清零（不保持旧位置冒充新帧：updatedAt 不前移，超过宽限期立即 false）
   */
  tracking: boolean;
  /** 关键点最低可见度 0..1，作为动作置信度 */
  confidence: number;
  /** 未滤波的拳套平面目标位置 */
  rawX: number;
  rawY: number;
  rawDepth: number;
  rawRotation: number;
  /** One Euro 滤波后的目标位置 */
  x: number;
  y: number;
  depth: number;
  rotation: number;
  /** 目标速度（归一化单位/秒） */
  vx: number;
  vy: number;
  vDepth: number;
  vRot: number;
  /** 画面内手腕速度（归一化单位/秒，滤波值） */
  speed: number;
  /** 手腕速度变化率（归一化单位/秒²） */
  accel: number;
  /** 移动方向（弧度，画面坐标 atan2(vy, vx)）；静止时为 0 */
  direction: number;
  /** 手腕相对肩中点的偏移（肩宽倍数；x 向右为正，y 向下为正） */
  relX: number;
  relY: number;
  /** 手腕-肩 3D 距离 / 躯干长度 */
  reach: number;
  /** 肘关节角度（度，180 = 完全伸直） */
  elbowAngle: number;
  /** 肩部转动：该侧肩相对另一侧肩的前伸 / 躯干长度（正 = 该侧肩更靠近摄像头） */
  shoulderTwist: number;
  /** 手腕领先肩部的前向距离 / 躯干长度（深度依据） */
  forward: number;
  /** 镜像画面归一化坐标（左上原点，0..1），用于调试叠加 */
  wristX: number;
  wristY: number;
  /** 本次连续动作的起始帧时间（performance.now 同钟）；未处于动作中为 null */
  onsetAt: number | null;
  /** 累计检测到的动作起始次数 */
  onsetCount: number;
  /** 最近一次有效帧的时间 */
  updatedAt: number;
}

export interface GloveTrackerConfig {
  /** One Euro：位置通道静止截止频率（Hz） */
  filterMinCutoff: number;
  /** One Euro：位置通道速度系数（越大快速动作越跟手） */
  filterBeta: number;
  /** One Euro：导数截止频率（Hz） */
  filterDerivativeCutoff: number;
  /** 深度通道 One Euro 参数（更平滑） */
  depthMinCutoff: number;
  depthBeta: number;
  /** 旋转通道 One Euro 参数 */
  rotationMinCutoff: number;
  rotationBeta: number;
  /** 肩宽倍数 → 拳套平面横向位移：gx = 0.5 + relX * xGain */
  xGain: number;
  /** 肩宽倍数 → 拳套平面纵向位移：gy = yBase + relY * yGain */
  yGain: number;
  yBase: number;
  /** 深度 0..1 对应的“前向距离 / 躯干长度”范围 */
  depthMinForward: number;
  depthMaxForward: number;
  /** 拳套平面安全范围（0..1） */
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  /** 肩/肘/腕最低可见度 */
  minVisibility: number;
  /** 肩宽（画面高度归一的各向同性单位）低于该值视为人体无效 */
  minShoulderWidth: number;
  /** 肩中/肩宽锚点 EMA 时间常数（ms） */
  anchorTauMs: number;
  /** 速度 EMA 时间常数（ms；越小外推速度越跟手，越大越平稳） */
  velocityTauMs: number;
  /** 运动起始：原始拳套平面速度阈值（归一化单位/秒） */
  onsetSpeedMin: number;
  /** 运动结束：速度回落到该值以下并保持 quietMs 才结束本次动作 */
  onsetReleaseSpeed: number;
  onsetQuietMs: number;
  /** 追踪丢失：超过该时长没有有效帧即视为丢失（ms） */
  lostAfterMs: number;
  /** 无法从髋部估计躯干长度时使用的默认值（米） */
  fallbackTorsoW: number;
}

export const GLOVE_TRACKER_DEFAULTS: GloveTrackerConfig = {
  // 静止时截止频率低（约 66ms 时间常数）压住关键点抖动；出拳时截止频率随导数快速抬高，跟手不拖尾
  filterMinCutoff: 2.4,
  filterBeta: 6.5,
  filterDerivativeCutoff: 3.0,
  // 深度与旋转是直拳前伸 / 勾拳横摆的主要通道，导数系数给足，避免出拳瞬间被平滑拖慢
  depthMinCutoff: 2.2,
  depthBeta: 6.0,
  rotationMinCutoff: 2.4,
  rotationBeta: 5.0,
  xGain: 0.62,
  yGain: 0.55,
  yBase: 0.5,
  depthMinForward: 0.25,
  depthMaxForward: 1.05,
  xMin: 0.08,
  xMax: 0.92,
  yMin: 0.12,
  yMax: 0.94,
  minVisibility: 0.35,
  minShoulderWidth: 0.06,
  anchorTauMs: 110,
  velocityTauMs: 28,
  onsetSpeedMin: 0.55,
  onsetReleaseSpeed: 0.15,
  onsetQuietMs: 100,
  lostAfterMs: 220,
  fallbackTorsoW: 0.5,
};

interface SideState {
  reading: GloveHandReading;
  fx: OneEuroFilter;
  fy: OneEuroFilter;
  fd: OneEuroFilter;
  fr: OneEuroFilter;
  primed: boolean;
  prevRawX: number;
  prevRawY: number;
  prevRawAt: number;
  rawSpeedEma: number;
  prevFx: number;
  prevFy: number;
  prevFd: number;
  prevAt: number;
  vx: number;
  vy: number;
  vDepth: number;
  vRot: number;
  speed: number;
  accel: number;
  onsetActive: boolean;
  onsetAt: number | null;
  quietSince: number;
}

function createReading(): GloveHandReading {
  return {
    visible: false,
    tracking: false,
    confidence: 0,
    rawX: 0.5,
    rawY: 0.5,
    rawDepth: 0,
    rawRotation: 0,
    x: 0.5,
    y: 0.5,
    depth: 0,
    rotation: 0,
    vx: 0,
    vy: 0,
    vDepth: 0,
    vRot: 0,
    speed: 0,
    accel: 0,
    direction: 0,
    relX: 0,
    relY: 0,
    reach: 0,
    elbowAngle: 0,
    shoulderTwist: 0,
    forward: 0,
    wristX: 0.5,
    wristY: 0.5,
    onsetAt: null,
    onsetCount: 0,
    updatedAt: 0,
  };
}

function createSide(): SideState {
  return {
    reading: createReading(),
    fx: new OneEuroFilter(),
    fy: new OneEuroFilter(),
    fd: new OneEuroFilter(),
    fr: new OneEuroFilter(),
    primed: false,
    prevRawX: 0.5,
    prevRawY: 0.5,
    prevRawAt: 0,
    rawSpeedEma: 0,
    prevFx: 0.5,
    prevFy: 0.5,
    prevFd: 0,
    prevAt: 0,
    vx: 0,
    vy: 0,
    vDepth: 0,
    vRot: 0,
    speed: 0,
    accel: 0,
    onsetActive: false,
    onsetAt: null,
    quietSince: 0,
  };
}

function vis(point: PosePoint | undefined): number {
  if (!point) return 0;
  const v = point.visibility;
  return typeof v === 'number' && Number.isFinite(v) ? v : 1;
}

function elbowAngleDeg(
  shoulder: PosePoint,
  elbow: PosePoint,
  wrist: PosePoint,
): number {
  const ax = shoulder.x - elbow.x;
  const ay = shoulder.y - elbow.y;
  const az = shoulder.z - elbow.z;
  const bx = wrist.x - elbow.x;
  const by = wrist.y - elbow.y;
  const bz = wrist.z - elbow.z;
  const la = Math.hypot(ax, ay, az);
  const lb = Math.hypot(bx, by, bz);
  if (la < 1e-6 || lb < 1e-6) return 180;
  const cos = clamp((ax * bx + ay * by + az * bz) / (la * lb), -1, 1);
  return (Math.acos(cos) * 180) / Math.PI;
}

const SIDE_JOINTS: Record<
  GloveSide,
  { shoulder: number; elbow: number; wrist: number; hip: number; otherShoulder: number }
> = {
  left: {
    shoulder: LM.L_SHOULDER,
    elbow: LM.L_ELBOW,
    wrist: LM.L_WRIST,
    hip: LM.L_HIP,
    otherShoulder: LM.R_SHOULDER,
  },
  right: {
    shoulder: LM.R_SHOULDER,
    elbow: LM.R_ELBOW,
    wrist: LM.R_WRIST,
    hip: LM.R_HIP,
    otherShoulder: LM.L_SHOULDER,
  },
};

/**
 * 拳套实时跟手跟踪器（A 系统）。
 * 直接消费 MediaPipe Pose 33 点，把真实手腕位置/肘腕几何实时映射成拳套平面的目标位姿：
 * - 镜像处理：nx = 1 - landmark.x（玩家的左手始终对应画面左侧 = 左手套），不使用原始未镜像坐标做左右映射；
 * - 身体锚定：位置以肩中点为原点、肩宽为尺度做归一化，再按 xGain/yGain 映射到拳套平面，
 *   站得远近、左右平移不会让拳套漂移；若提供了站姿校准档，则用其 centerX / shoulderWidth 作为锚点初值；
 * - 每个通道独立 One Euro 滤波：静止时强平滑抑制抖动，快速出拳时截止频率随速度上升，避免拖尾；
 * - 记录速度、加速度、方向、腕肩距离、肘角、肩部转动、置信度，以及每次连续动作的起始时间（用于延迟测量）。
 * 不依赖 ActionRecognizer，也不等待任何拳法分类结果——手腕动，拳套就动。
 */
export class GloveTracker {
  private readonly cfg: GloveTrackerConfig;
  private readonly sides: Record<GloveSide, SideState>;
  private anchorIsoX = 0;
  private anchorNy = 0.4;
  private anchorS = 0;
  private anchorReady = false;
  private anchorYReady = false;
  private lastBodyAt = 0;
  private aspect = 4 / 3;

  constructor(config: Partial<GloveTrackerConfig> = {}) {
    this.cfg = { ...GLOVE_TRACKER_DEFAULTS, ...config };
    this.sides = { left: createSide(), right: createSide() };
  }

  getConfig(): GloveTrackerConfig {
    return this.cfg;
  }

  get left(): GloveHandReading {
    return this.sides.left.reading;
  }

  get right(): GloveHandReading {
    return this.sides.right.reading;
  }

  getReading(side: GloveSide): GloveHandReading {
    return this.sides[side].reading;
  }

  /** 当前身体锚点（镜像各向同性单位），用于把拳套平面坐标反算回画面坐标做延迟可视化 */
  getAnchor(): { isoX: number; ny: number; shoulderWidth: number; aspect: number } {
    return {
      isoX: this.anchorIsoX,
      ny: this.anchorNy,
      shoulderWidth: this.anchorS,
      aspect: this.aspect,
    };
  }

  /** 用一拳套平面坐标反算镜像画面归一化坐标（开发叠加层对比真实手腕与虚拟拳套） */
  glovePointToView(_side: GloveSide, gx: number, gy: number): { x: number; y: number } | null {
    if (!this.anchorReady || !this.anchorYReady || this.anchorS <= 0 || this.aspect <= 0) {
      return null;
    }
    const cfg = this.cfg;
    const relX = (gx - 0.5) / cfg.xGain;
    const relY = (gy - cfg.yBase) / cfg.yGain;
    const isoX = this.anchorIsoX + relX * this.anchorS;
    const ny = this.anchorNy + relY * this.anchorS;
    return { x: clamp01(isoX / this.aspect), y: clamp(ny, 0, 1) };
  }

  reset(): void {
    for (const side of GLOVE_SIDES) {
      const s = this.sides[side];
      const onsetCount = s.reading.onsetCount;
      s.reading = createReading();
      s.reading.onsetCount = onsetCount;
      s.fx.reset();
      s.fy.reset();
      s.fd.reset();
      s.fr.reset();
      s.primed = false;
      s.rawSpeedEma = 0;
      s.vx = 0;
      s.vy = 0;
      s.vDepth = 0;
      s.vRot = 0;
      s.speed = 0;
      s.accel = 0;
      s.onsetActive = false;
      s.onsetAt = null;
      s.quietSince = 0;
    }
    this.anchorReady = false;
    this.anchorYReady = false;
    this.lastBodyAt = 0;
  }

  /** 应用站姿校准档：仅作为锚点初值，后续由实时肩部缓动跟随 */
  applyCalibration(profile: {
    centerX: number;
    shoulderWidth: number;
    aspect?: number;
  } | null): void {
    if (!profile) return;
    if (!(profile.shoulderWidth > 0.01 && profile.shoulderWidth < 2)) return;
    if (!(profile.centerX > -2 && profile.centerX < 5)) return;
    this.anchorIsoX = profile.centerX;
    this.anchorS = profile.shoulderWidth;
    this.anchorReady = true;
    if (profile.aspect && profile.aspect > 0.2) this.aspect = profile.aspect;
  }

  /**
   * 处理一帧姿态。landmarks / worldLandmarks 为 MediaPipe 原始输出（未镜像）；
   * 无人体或无效时传 null，本帧两侧标记为不可见。
   */
  update(
    landmarks: readonly PosePoint[] | null,
    worldLandmarks: readonly PosePoint[] | null,
    timestampMs: number,
    aspect: number,
  ): void {
    if (aspect > 0 && Number.isFinite(aspect)) this.aspect = aspect;
    if (
      !landmarks ||
      landmarks.length < 33 ||
      !worldLandmarks ||
      worldLandmarks.length < 33
    ) {
      this.markLost(timestampMs);
      return;
    }

    const cfg = this.cfg;
    const lSh = landmarks[LM.L_SHOULDER];
    const rSh = landmarks[LM.R_SHOULDER];
    const lShIsoX = (1 - lSh.x) * aspect;
    const lShY = lSh.y;
    const rShIsoX = (1 - rSh.x) * aspect;
    const rShY = rSh.y;
    const shoulderWidth = Math.hypot(rShIsoX - lShIsoX, rShY - lShY);
    const bodyVisible =
      Math.min(vis(lSh), vis(rSh)) >= cfg.minVisibility &&
      Number.isFinite(shoulderWidth) &&
      shoulderWidth >= cfg.minShoulderWidth &&
      shoulderWidth <= 1.5;

    if (!bodyVisible) {
      this.markLost(timestampMs);
      return;
    }

    const midIsoX = (lShIsoX + rShIsoX) * 0.5;
    const midNy = (lShY + rShY) * 0.5;
    const dt = this.lastBodyAt > 0 ? clamp(timestampMs - this.lastBodyAt, 1, 400) : 0;

    if (!this.anchorReady) {
      this.anchorIsoX = midIsoX;
      this.anchorS = shoulderWidth;
      this.anchorReady = true;
    } else {
      const k = dt > 0 ? 1 - Math.exp(-dt / cfg.anchorTauMs) : 0;
      this.anchorIsoX += (midIsoX - this.anchorIsoX) * k;
      this.anchorS += (shoulderWidth - this.anchorS) * k;
    }
    if (!this.anchorYReady) {
      this.anchorNy = midNy;
      this.anchorYReady = true;
    } else if (dt > 0) {
      const k = 1 - Math.exp(-dt / cfg.anchorTauMs);
      this.anchorNy += (midNy - this.anchorNy) * k;
    }
    this.lastBodyAt = timestampMs;

    this.updateSide('left', landmarks, worldLandmarks, timestampMs);
    this.updateSide('right', landmarks, worldLandmarks, timestampMs);
  }

  private updateSide(
    side: GloveSide,
    landmarks: readonly PosePoint[],
    worldLandmarks: readonly PosePoint[],
    timestampMs: number,
  ): void {
    const cfg = this.cfg;
    const s = this.sides[side];
    const r = s.reading;
    const joints = SIDE_JOINTS[side];
    const shoulder = landmarks[joints.shoulder];
    const elbow = landmarks[joints.elbow];
    const wrist = landmarks[joints.wrist];
    const wShoulder = worldLandmarks[joints.shoulder];
    const wElbow = worldLandmarks[joints.elbow];
    const wWrist = worldLandmarks[joints.wrist];
    const wHip = worldLandmarks[joints.hip];
    const wOtherSh = worldLandmarks[joints.otherShoulder];

    const confidence = Math.min(vis(shoulder), vis(elbow), vis(wrist));
    const visible =
      confidence >= cfg.minVisibility &&
      Number.isFinite(wrist.x) &&
      Number.isFinite(wrist.y) &&
      Number.isFinite(elbow.x) &&
      Number.isFinite(elbow.y) &&
      Number.isFinite(shoulder.x) &&
      Number.isFinite(shoulder.y);

    if (!visible) {
      this.holdOrLoseSide(s, timestampMs);
      return;
    }

    const aspect = this.aspect;
    const anchorS = Math.max(this.anchorS, 1e-4);

    // 镜像画面坐标：玩家的左手 / 右手始终对应镜像画面的左 / 右
    const wristIsoX = (1 - wrist.x) * aspect;
    const wristIsoY = wrist.y;
    const elbowIsoX = (1 - elbow.x) * aspect;
    const elbowIsoY = elbow.y;
    r.wristX = 1 - wrist.x;
    r.wristY = wrist.y;

    const relX = (wristIsoX - this.anchorIsoX) / anchorS;
    const relY = (wristIsoY - this.anchorNy) / anchorS;
    r.relX = relX;
    r.relY = relY;

    // 世界系：躯干长度、腕肩距离、前向距离、肩部转动、肘角
    let torsoW = Math.hypot(
      wShoulder.x - wHip.x,
      wShoulder.y - wHip.y,
      wShoulder.z - wHip.z,
    );
    if (!(torsoW >= 0.15 && torsoW <= 0.9)) torsoW = cfg.fallbackTorsoW;
    const reach3d = Math.hypot(
      wWrist.x - wShoulder.x,
      wWrist.y - wShoulder.y,
      wWrist.z - wShoulder.z,
    );
    r.reach = reach3d / torsoW;
    const forward = -(wWrist.z - wShoulder.z) / torsoW;
    r.forward = forward;
    r.shoulderTwist = Number.isFinite(wOtherSh.z) ? (wOtherSh.z - wShoulder.z) / torsoW : 0;
    r.elbowAngle = elbowAngleDeg(wShoulder, wElbow, wWrist);

    // 拳套平面原始目标
    const rawX = clamp(0.5 + relX * cfg.xGain, cfg.xMin, cfg.xMax);
    const rawY = clamp(cfg.yBase + relY * cfg.yGain, cfg.yMin, cfg.yMax);
    const rawDepth = clamp01(
      (forward - cfg.depthMinForward) / (cfg.depthMaxForward - cfg.depthMinForward),
    );
    const fdx = wristIsoX - elbowIsoX;
    const fdy = wristIsoY - elbowIsoY;
    const rawRotation = Math.hypot(fdx, fdy) > 1e-4 ? Math.atan2(fdx, -fdy) : 0;

    // One Euro 低延迟滤波
    const x = s.fx.filter(rawX, timestampMs, cfg.filterMinCutoff, cfg.filterBeta, cfg.filterDerivativeCutoff);
    const y = s.fy.filter(rawY, timestampMs, cfg.filterMinCutoff, cfg.filterBeta, cfg.filterDerivativeCutoff);
    const depth = s.fd.filter(rawDepth, timestampMs, cfg.depthMinCutoff, cfg.depthBeta, cfg.filterDerivativeCutoff);
    const rotation = s.fr.filter(rawRotation, timestampMs, cfg.rotationMinCutoff, cfg.rotationBeta, cfg.filterDerivativeCutoff);

    // 速度 / 加速度 / 方向（滤波后位置的差分 + EMA）
    const dtMs = s.primed ? clamp(timestampMs - s.prevAt, 1, 200) : 0;
    if (dtMs > 0) {
      const dtSec = dtMs / 1000;
      const kVel = 1 - Math.exp(-dtMs / Math.max(1, cfg.velocityTauMs));
      const vx = ((x - s.prevFx) / dtSec) * kVel + s.vx * (1 - kVel);
      const vy = ((y - s.prevFy) / dtSec) * kVel + s.vy * (1 - kVel);
      const vDepth = ((depth - s.prevFd) / dtSec) * kVel + s.vDepth * (1 - kVel);
      const vRot = ((rotation - r.rotation) / dtSec) * kVel + s.vRot * (1 - kVel);
      s.vx = vx;
      s.vy = vy;
      s.vDepth = vDepth;
      s.vRot = vRot;
      const speed = Math.hypot(vx, vy);
      const kAccel = 1 - Math.exp(-dtMs / 90);
      s.accel = ((speed - s.speed) / dtSec) * kAccel + s.accel * (1 - kAccel);
      s.speed = speed;

      // 运动起始检测（基于未滤波的拳套平面位移，保证起始时刻不滞后）
      const rawSpeed = Math.hypot(rawX - s.prevRawX, rawY - s.prevRawY) / dtSec;
      const kRaw = 1 - Math.exp(-dtMs / 25);
      s.rawSpeedEma = rawSpeed * kRaw + s.rawSpeedEma * (1 - kRaw);
      if (!s.onsetActive) {
        if (s.rawSpeedEma >= cfg.onsetSpeedMin) {
          s.onsetActive = true;
          s.onsetAt = timestampMs;
          s.quietSince = 0;
          r.onsetCount += 1;
        }
      } else if (s.rawSpeedEma <= cfg.onsetReleaseSpeed) {
        if (s.quietSince === 0) {
          s.quietSince = timestampMs;
        } else if (timestampMs - s.quietSince >= cfg.onsetQuietMs) {
          s.onsetActive = false;
          s.onsetAt = null;
          s.quietSince = 0;
        }
      } else {
        s.quietSince = 0;
      }
    } else {
      s.vx = 0;
      s.vy = 0;
      s.vDepth = 0;
      s.vRot = 0;
      s.speed = 0;
      s.accel = 0;
      s.rawSpeedEma = 0;
      s.onsetActive = false;
      s.onsetAt = null;
      s.quietSince = 0;
    }

    s.primed = true;
    s.prevRawX = rawX;
    s.prevRawY = rawY;
    s.prevRawAt = timestampMs;
    s.prevFx = x;
    s.prevFy = y;
    s.prevFd = depth;
    s.prevAt = timestampMs;

    r.visible = true;
    r.tracking = true;
    r.confidence = confidence;
    r.rawX = rawX;
    r.rawY = rawY;
    r.rawDepth = rawDepth;
    r.rawRotation = rawRotation;
    r.x = x;
    r.y = y;
    r.depth = depth;
    r.rotation = rotation;
    r.vx = s.vx;
    r.vy = s.vy;
    r.vDepth = s.vDepth;
    r.vRot = s.vRot;
    r.speed = s.speed;
    r.accel = s.accel;
    r.direction = s.speed > 0.05 ? Math.atan2(s.vy, s.vx) : 0;
    r.onsetAt = s.onsetActive ? s.onsetAt : null;
    r.updatedAt = timestampMs;
  }

  /** 单帧掉点（可见度不足等）：lostAfterMs 宽限期内保留最后有效位姿并停止外推，超过才判定丢失 */
  private holdOrLoseSide(s: SideState, timestampMs: number): void {
    const r = s.reading;
    r.visible = false;
    if (r.tracking && r.updatedAt > 0 && timestampMs - r.updatedAt <= this.cfg.lostAfterMs) {
      // 宽限期内：位置/深度/旋转保持最后有效值，速度清零（运行时不再外推），updatedAt 不前移
      r.vx = 0;
      r.vy = 0;
      r.vDepth = 0;
      r.vRot = 0;
      r.speed = 0;
      r.accel = 0;
      r.direction = 0;
      r.onsetAt = null;
      s.vx = 0;
      s.vy = 0;
      s.vDepth = 0;
      s.vRot = 0;
      s.speed = 0;
      s.accel = 0;
      s.rawSpeedEma = 0;
      s.onsetActive = false;
      s.onsetAt = null;
      s.quietSince = 0;
      return;
    }
    this.loseSide(s);
  }

  private loseSide(s: SideState): void {
    const r = s.reading;
    r.visible = false;
    r.tracking = false;
    r.speed = 0;
    r.accel = 0;
    r.vx = 0;
    r.vy = 0;
    r.vDepth = 0;
    r.vRot = 0;
    r.onsetAt = null;
    s.fx.reset();
    s.fy.reset();
    s.fd.reset();
    s.fr.reset();
    s.primed = false;
    s.vx = 0;
    s.vy = 0;
    s.vDepth = 0;
    s.vRot = 0;
    s.speed = 0;
    s.accel = 0;
    s.rawSpeedEma = 0;
    s.onsetActive = false;
    s.onsetAt = null;
    s.quietSince = 0;
  }

  private markLost(timestampMs: number): void {
    this.holdOrLoseSide(this.sides.left, timestampMs);
    this.holdOrLoseSide(this.sides.right, timestampMs);
  }

  /** 生成两份读数的独立拷贝（供 GloveRuntime 发布） */
  snapshot(): { left: GloveHandReading; right: GloveHandReading } {
    return { left: { ...this.sides.left.reading }, right: { ...this.sides.right.reading } };
  }
}
