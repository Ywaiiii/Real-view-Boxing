import type { GuardLevel } from '../game/core/types';
import {
  DEFAULT_RECOGNIZER_CONFIG,
  type ActionRecognizerConfig,
} from './config';
import { sanitizeCalibrationProfile, type CalibrationProfile } from './calibration';
import {
  OneEuroBank,
  clamp,
  clamp01,
  emaAlpha,
  marginScore,
} from './filters';
import { PoseHistory } from './history';
import {
  createEmptyCounts,
  type ActionCounts,
  type ActionEvent,
  type ActionEventType,
  type ActionSide,
  type PosePoint,
  type VisionDebugState,
} from './types';

// MediaPipe Pose 33 点中的关键点索引（左右按被摄者解剖方向，对应未镜像的原始视频帧）
const L_SHOULDER = 11;
const R_SHOULDER = 12;
const L_ELBOW = 13;
const R_ELBOW = 14;
const L_WRIST = 15;
const R_WRIST = 16;
const L_HIP = 23;
const R_HIP = 24;

const HISTORY_CAPACITY = 96;
const ACTION_DISPLAY_MS = 550;
const BODY_GAP_RESET_MS = 360;
const HAND_GAP_FILTER_RESET_MS = 300;

// OneEuroBank 索引：0 躯干中线；每侧 5 个（画面 x/y + 世界 x/y/z）
const IDX_TORSO_X = 0;
const SIDE_FILTER_BASE = 1;
const SIDE_FILTER_STRIDE = 5;

const GUARD_RANK: Record<GuardLevel, number> = { none: 0, half: 1, full: 2 };

interface SideRuntime {
  armLen: number;
  armLenReady: boolean;
  ext: number;
  extReady: boolean;
  punchReady: boolean;
  nextPunchAt: number;
  hookReady: boolean;
  nextHookAt: number;
  /** 平滑后的肩部转动量（出拳侧肩前伸 / 躯干长度） */
  twist: number;
  twistReady: boolean;
  hasValid: boolean;
  lastValidAt: number;
  /** 最近一次直拳触发时刻：预备（chamber）证据只采信该时刻之后的帧，收拳未完成时不会被再次触发 */
  lastPunchAt: number;
  /** 最近一次“腕速达标且可出拳”的时刻与速度（速度记忆窗口用） */
  lastSpeedOkAt: number;
  lastSpeedOkSpeed: number;
}

function createSideRuntime(): SideRuntime {
  return {
    armLen: 0.55,
    armLenReady: false,
    ext: 0,
    extReady: false,
    punchReady: true,
    nextPunchAt: 0,
    hookReady: true,
    nextHookAt: 0,
    twist: 0,
    twistReady: false,
    hasValid: false,
    lastValidAt: 0,
    lastPunchAt: Number.NEGATIVE_INFINITY,
    lastSpeedOkAt: Number.NEGATIVE_INFINITY,
    lastSpeedOkSpeed: 0,
  };
}

function resetHandDebug(hand: VisionDebugState['left']): void {
  hand.valid = false;
  hand.wristX = 0;
  hand.wristY = 0;
  hand.wristZ = 0;
  hand.visibility = 0;
  hand.speed = 0;
  hand.forwardSpeed = 0;
  hand.imgSpeed = 0;
  hand.extension = 0;
  hand.extensionAmp = 0;
  hand.reach = 0;
  hand.forward = 0;
  hand.rise = 0;
  hand.elbowAngle = 0;
  hand.guardHigh = false;
  hand.punchArmed = false;
  hand.punchPhase = 'inactive';
  hand.cooldownLeftMs = 0;
  hand.inward = 0;
  hand.lateralSpeed = 0;
  hand.inwardAmp = 0;
  hand.elbowDrive = 0;
  hand.shoulderTwist = 0;
  hand.hookArmed = false;
  hand.hookPhase = 'inactive';
  hand.hookCooldownLeftMs = 0;
}

/**
 * 真实人体动作识别核心（纯 TypeScript，不依赖 DOM / MediaPipe 运行时，可单测）。
 *
 * 输入：一帧 MediaPipe Pose 关键点（图像归一化坐标 + 世界坐标）与时间戳。
 * 输出：PUNCH_LEFT / PUNCH_RIGHT / HOOK_LEFT / HOOK_RIGHT / GUARD / DODGE_LEFT / DODGE_RIGHT 统一事件。
 *
 * 坐标约定：
 * - 传入的必须是对原始（未镜像）视频帧的推理结果，landmark 15/16 分别是被摄者左手/右手。
 * - 内部把图像 x 镜像为 (1 - x) 并乘以宽高比，得到与镜像预览一致的各向同性坐标；
 *   因此 DODGE_LEFT 表示玩家向自己的左侧（镜像画面左侧）移动。
 * - 世界坐标使用 MediaPipe 约定：z 越负表示越靠近摄像头。
 *
 * 出拳不只看出手位置，而是综合：肘伸展比（肩-肘-腕几何）、肩到腕 3D 距离、
 * 手腕领先肩部的前向深度、时间窗内的前向/3D/画面速度、相对预备姿态的伸展增幅、
 * 肩肘腕关键点可见度，并配合 One Euro 平滑、预备/冷却状态机与收拳再武装。
 * 勾拳走独立的"横摆弧线"通道：腕部向内坐标（相对肩中线的水平位置）、向内横摆速度、
 * 时间窗内向内横移幅度、屈肘区间（伸展比上限）、高度带、前伸与 3D 腕速，
 * 并额外要求肩部转动（出拳侧肩前伸）或肘部前摆（肘向前顶出）至少一项关节自由度达标；
 * 触发后需收拳回本侧再武装，与直拳共享冷却互斥（一次挥拳只产出一个出拳事件）。
 * 格挡要求双手高位（抬升 + 靠近中线 + 屈肘 + 前伸 + 肘低于腕）持续保持；
 * 闪避基于肩部中线的横向偏移、峰值速度、时间窗位移幅度与自适应站姿基线。
 */
/** 全局实例序号：区分同一页面里先后创建的多个识别器（如对局与同步实验室） */
let recognizerInstanceSeq = 0;

export class ActionRecognizer {
  private config: ActionRecognizerConfig;
  private aspect: number;
  /** 实例标签，参与事件 ID 前缀，保证跨实例唯一 */
  private readonly instanceTag: string;
  /** 事件序号：只在实例内单调递增，reset 不清零（避免重置后复用旧 ID） */
  private eventSerial = 0;
  private readonly filters = new OneEuroBank(SIDE_FILTER_BASE + 2 * SIDE_FILTER_STRIDE);
  private readonly history = new PoseHistory(HISTORY_CAPACITY);
  private readonly sides: [SideRuntime, SideRuntime] = [createSideRuntime(), createSideRuntime()];
  private readonly counts: ActionCounts = createEmptyCounts();
  private readonly pending: ActionEvent[] = [];
  private readonly debug: VisionDebugState = {
    timestamp: 0,
    poseVisible: false,
    bodyValid: false,
    bodyConfidence: 0,
    shoulderWidth: 0,
    guardLevel: 'none',
    guardRawLevel: 'none',
    guardConfidence: 0,
    guardHoldProgress: 0,
    torsoOffset: 0,
    torsoSpeed: 0,
    dodgeArmed: true,
    dodgeCooldownLeftMs: 0,
    currentAction: null,
    currentActionAgeMs: 0,
    lastConfidence: 0,
    counts: createEmptyCounts(),
    left: {
      valid: false,
      wristX: 0,
      wristY: 0,
      wristZ: 0,
      visibility: 0,
      speed: 0,
      forwardSpeed: 0,
      imgSpeed: 0,
      extension: 0,
      extensionAmp: 0,
      reach: 0,
      forward: 0,
      rise: 0,
      elbowAngle: 0,
      guardHigh: false,
      punchArmed: false,
      punchPhase: 'inactive',
      cooldownLeftMs: 0,
      inward: 0,
      lateralSpeed: 0,
      inwardAmp: 0,
      elbowDrive: 0,
      shoulderTwist: 0,
      hookArmed: false,
      hookPhase: 'inactive',
      hookCooldownLeftMs: 0,
    },
    right: {
      valid: false,
      wristX: 0,
      wristY: 0,
      wristZ: 0,
      visibility: 0,
      speed: 0,
      forwardSpeed: 0,
      imgSpeed: 0,
      extension: 0,
      extensionAmp: 0,
      reach: 0,
      forward: 0,
      rise: 0,
      elbowAngle: 0,
      guardHigh: false,
      punchArmed: false,
      punchPhase: 'inactive',
      cooldownLeftMs: 0,
      inward: 0,
      lateralSpeed: 0,
      inwardAmp: 0,
      elbowDrive: 0,
      shoulderTwist: 0,
      hookArmed: false,
      hookPhase: 'inactive',
      hookCooldownLeftMs: 0,
    },
  };

  // 平滑后的身体尺度
  private shoulderWidth = 0;
  private shoulderWidthReady = false;
  private torsoImg = 0;
  private torsoImgReady = false;
  private torsoW = 0.5;
  private torsoWReady = false;

  // 站姿校准档案（跨 reset 保留，作为身体尺度与站姿基线的初始锚点）
  private calibration: CalibrationProfile | null = null;

  // 站姿基线与闪避
  private baselineX = 0;
  private baselineReady = false;
  private dodgeArmed = true;
  private nextDodgeAt = 0;

  // 格挡迟滞状态机
  private guardStable: GuardLevel = 'none';
  private guardCandidate: GuardLevel = 'none';
  private guardCandidateSince = 0;
  private guardNextAt = 0;
  private guardFullSince = 0;

  // 事件展示
  private lastEventType: ActionEventType | null = null;
  private lastEventAt = 0;
  private lastConfidence = 0;

  private lastTimestamp = 0;
  private lastBodyAt = 0;

  constructor(config: Partial<ActionRecognizerConfig> = {}, aspect = 4 / 3) {
    this.config = { ...DEFAULT_RECOGNIZER_CONFIG, ...config };
    this.aspect = clamp(aspect, 0.2, 5);
    recognizerInstanceSeq += 1;
    this.instanceTag = recognizerInstanceSeq.toString(36);
    this.debug.counts = this.counts;
  }

  getConfig(): Readonly<ActionRecognizerConfig> {
    return this.config;
  }

  updateConfig(partial: Partial<ActionRecognizerConfig>): void {
    this.config = { ...this.config, ...partial };
  }

  /**
   * 应用（或传 null 清除）站姿校准档案。校准值只作为身体尺度与站姿基线的初始锚点，
   * 之后仍按 EMA 跟随玩家真实姿态；重置追踪状态时不会丢失校准。
   */
  applyCalibration(profile: CalibrationProfile | null): void {
    this.calibration = profile ? sanitizeCalibrationProfile(profile) : null;
    this.primeBodyFromCalibration(true);
  }

  getCalibration(): Readonly<CalibrationProfile> | null {
    return this.calibration;
  }

  private primeBodyFromCalibration(includeBaseline: boolean): void {
    const cal = this.calibration;
    if (cal) {
      const ratio = this.aspect / cal.aspect;
      this.shoulderWidth = cal.shoulderWidth * ratio;
      this.shoulderWidthReady = true;
      this.torsoImg = cal.torsoImg;
      this.torsoImgReady = true;
      this.torsoW = cal.torsoW;
      this.torsoWReady = true;
      if (includeBaseline) {
        this.baselineX = cal.centerX * ratio;
        this.baselineReady = true;
      } else {
        this.baselineX = 0;
        this.baselineReady = false;
      }
      return;
    }
    this.shoulderWidth = 0;
    this.shoulderWidthReady = false;
    this.torsoImg = 0;
    this.torsoImgReady = false;
    this.torsoW = 0.5;
    this.torsoWReady = false;
    if (includeBaseline) {
      this.baselineX = 0;
      this.baselineReady = false;
    }
  }

  setAspect(aspect: number): void {
    if (!Number.isFinite(aspect)) return;
    const next = clamp(aspect, 0.2, 5);
    if (Math.abs(next - this.aspect) < 0.01) return;
    this.aspect = next;
    this.resetInternal(true, false);
  }

  /** 重置追踪状态；keepCounts 为 true 时保留触发计数 */
  reset(keepCounts = true): void {
    this.resetInternal(keepCounts, !keepCounts);
    this.lastTimestamp = 0;
    this.debug.timestamp = 0;
    this.debug.poseVisible = false;
    this.debug.bodyValid = false;
    this.debug.bodyConfidence = 0;
    this.debug.shoulderWidth = 0;
    this.debug.guardLevel = 'none';
    this.debug.guardRawLevel = 'none';
    this.debug.guardConfidence = 0;
    this.debug.guardHoldProgress = 0;
    this.debug.torsoOffset = 0;
    this.debug.torsoSpeed = 0;
    this.debug.dodgeArmed = true;
    this.debug.dodgeCooldownLeftMs = 0;
    this.debug.currentAction = null;
    this.debug.currentActionAgeMs = 0;
    this.debug.lastConfidence = this.lastConfidence;
    resetHandDebug(this.debug.left);
    resetHandDebug(this.debug.right);
  }

  resetCounts(): void {
    this.counts.PUNCH_LEFT = 0;
    this.counts.PUNCH_RIGHT = 0;
    this.counts.HOOK_LEFT = 0;
    this.counts.HOOK_RIGHT = 0;
    this.counts.GUARD = 0;
    this.counts.DODGE_LEFT = 0;
    this.counts.DODGE_RIGHT = 0;
    this.lastEventType = null;
    this.lastEventAt = 0;
    this.lastConfidence = 0;
    this.debug.lastConfidence = 0;
    this.debug.currentAction = this.guardStable === 'full' ? 'GUARD' : null;
    this.debug.currentActionAgeMs = 0;
  }

  /** 供调试面板读取的实时状态（内部复用对象，请勿长期持有） */
  getDebugState(): Readonly<VisionDebugState> {
    return this.debug;
  }

  /** 本帧没有检测到人体关键点：衰减格挡并清空手部状态，不做任何假数据推断 */
  markNoPose(timestampMs: number): void {
    const ts = timestampMs > this.lastTimestamp ? timestampMs : this.lastTimestamp;
    this.lastTimestamp = ts;
    const dbg = this.debug;
    dbg.timestamp = ts;
    dbg.poseVisible = false;
    dbg.bodyValid = false;
    dbg.bodyConfidence = 0;

    this.guardStable = 'none';
    this.guardCandidate = 'none';
    this.guardCandidateSince = ts;
    this.guardFullSince = 0;
    dbg.guardLevel = 'none';
    dbg.guardRawLevel = 'none';
    dbg.guardConfidence = 0;
    dbg.guardHoldProgress = 0;
    dbg.torsoOffset = 0;
    dbg.torsoSpeed = 0;
    dbg.dodgeArmed = this.dodgeArmed;
    dbg.dodgeCooldownLeftMs = Math.max(0, this.nextDodgeAt - ts);
    this.invalidateHand(this.debug.left, this.sides[0], ts);
    this.invalidateHand(this.debug.right, this.sides[1], ts);
    this.lastEventType = null;
    this.lastEventAt = 0;
    dbg.currentAction = null;
    dbg.currentActionAgeMs = 0;
    dbg.lastConfidence = this.lastConfidence;
  }

  /**
   * 处理一帧姿态结果。仅在有事件触发时分配事件对象（动作是稀疏事件，不是每帧都有）。
   */
  process(
    landmarks: readonly PosePoint[],
    worldLandmarks: readonly PosePoint[],
    timestampMs: number,
  ): ActionEvent[] | null {
    const lmCount = landmarks ? landmarks.length : 0;
    const wCount = worldLandmarks ? worldLandmarks.length : 0;
    if (lmCount <= R_HIP || wCount <= R_HIP) {
      this.markNoPose(timestampMs);
      return null;
    }

    const lm = landmarks;
    const wl = worldLandmarks;
    const tsRaw = Number.isFinite(timestampMs) ? timestampMs : this.lastTimestamp + 16;
    const ts = tsRaw > this.lastTimestamp ? tsRaw : this.lastTimestamp + 1;
    const prevTs = this.lastTimestamp;
    this.lastTimestamp = ts;
    const dtMs = prevTs > 0 ? Math.min(Math.max(ts - prevTs, 1), 100) : 16.67;
    const cfg = this.config;
    const aspect = this.aspect;
    const dbg = this.debug;
    dbg.timestamp = ts;
    dbg.poseVisible = true;

    // ---------- 1. 躯干尺度与可靠性 ----------
    const lsh = lm[L_SHOULDER];
    const rsh = lm[R_SHOULDER];
    if (!lsh || !rsh) {
      return this.processBodyInvalid(ts, dbg, 0);
    }
    const lshX = (1 - lsh.x) * aspect;
    const lshY = lsh.y;
    const rshX = (1 - rsh.x) * aspect;
    const rshY = rsh.y;
    const lshVis = clamp01(lsh.visibility ?? 1);
    const rshVis = clamp01(rsh.visibility ?? 1);
    const shoulderVis = Math.min(lshVis, rshVis);
    const rawS = Math.hypot(lshX - rshX, lshY - rshY);
    const bodyOk =
      Number.isFinite(rawS) &&
      Number.isFinite(lshX) &&
      Number.isFinite(lshY) &&
      Number.isFinite(rshX) &&
      Number.isFinite(rshY) &&
      shoulderVis >= cfg.minBodyVisibility &&
      rawS >= cfg.minShoulderWidth &&
      rawS <= cfg.maxShoulderWidth;

    if (!bodyOk) {
      return this.processBodyInvalid(ts, dbg, shoulderVis);
    }

    // 长时间丢失人体（或刚启动）后重置追踪，保留计数
    if (ts - this.lastBodyAt > BODY_GAP_RESET_MS) {
      this.resetInternal(true, false);
    }
    this.lastBodyAt = ts;

    // 肩宽（作为主要身体尺度）平滑
    if (!this.shoulderWidthReady) {
      this.shoulderWidth = rawS;
      this.shoulderWidthReady = true;
    } else {
      this.shoulderWidth += emaAlpha(dtMs, 160) * (rawS - this.shoulderWidth);
    }
    const S = Math.max(this.shoulderWidth, 1e-3);
    const shMidX = (lshX + rshX) * 0.5;
    const shMidY = (lshY + rshY) * 0.5;

    // 躯干图像高度（肩中点到髋中点），髋不可见时退化为肩宽比例
    let torsoImgOk = false;
    const lhip = lm[L_HIP];
    const rhip = lm[R_HIP];
    if (lhip && rhip) {
      const hipsVis = Math.min(clamp01(lhip.visibility ?? 0), clamp01(rhip.visibility ?? 0));
      if (hipsVis >= cfg.minBodyVisibility) {
        const rawTorso = (lhip.y + rhip.y) * 0.5 - shMidY;
        if (Number.isFinite(rawTorso) && rawTorso >= S * 0.9 && rawTorso <= S * 2.6) {
          torsoImgOk = true;
          if (!this.torsoImgReady) {
            this.torsoImg = rawTorso;
            this.torsoImgReady = true;
          } else {
            this.torsoImg += emaAlpha(dtMs, 220) * (rawTorso - this.torsoImg);
          }
        }
      }
    }
    if (torsoImgOk) {
      this.torsoImg = clamp(this.torsoImg, S * 0.9, S * 2.6);
    } else if (!this.torsoImgReady) {
      this.torsoImg = S * 1.5;
    } else {
      this.torsoImg = clamp(this.torsoImg, S * 0.9, S * 2.6);
    }
    const torsoImg = Math.max(this.torsoImg, 1e-3);

    // 世界系躯干长度（米），髋不可靠时用肩宽估算
    const wLsh = wl[L_SHOULDER];
    const wRsh = wl[R_SHOULDER];
    if (!wLsh || !wRsh) {
      return this.processBodyInvalid(ts, dbg, shoulderVis);
    }
    const wsw = Math.hypot(wLsh.x - wRsh.x, wLsh.y - wRsh.y, wLsh.z - wRsh.z);
    let torsoWRaw = 0;
    let torsoWOk = false;
    if (Number.isFinite(wsw) && wsw >= 0.08 && wsw <= 1.2) {
      const wLhip = wl[L_HIP];
      const wRhip = wl[R_HIP];
      if (wLhip && wRhip) {
        const whipVis = Math.min(
          clamp01(wLhip.visibility ?? 0),
          clamp01(wRhip.visibility ?? 0),
        );
        if (whipVis >= cfg.minBodyVisibility) {
          const d = Math.hypot(
            (wLsh.x + wRsh.x - wLhip.x - wRhip.x) * 0.5,
            (wLsh.y + wRsh.y - wLhip.y - wRhip.y) * 0.5,
            (wLsh.z + wRsh.z - wLhip.z - wRhip.z) * 0.5,
          );
          if (Number.isFinite(d) && d >= wsw * 0.8 && d <= wsw * 2.4) {
            torsoWRaw = d;
            torsoWOk = true;
          }
        }
      }
      if (!torsoWOk) {
        torsoWRaw = wsw * 1.35;
        torsoWOk = true;
      }
    }
    if (torsoWOk) {
      if (!this.torsoWReady) {
        this.torsoW = torsoWRaw;
        this.torsoWReady = true;
      } else {
        this.torsoW += emaAlpha(dtMs, 300) * (torsoWRaw - this.torsoW);
      }
    } else if (!this.torsoWReady) {
      this.torsoW = 0.5;
    }
    const torsoW = clamp(this.torsoW, 0.25, 0.9);

    // ---------- 2. 躯干中线、站姿基线与横移速度 ----------
    const torsoXFilt = this.filters.apply(IDX_TORSO_X, shMidX, ts, cfg);
    if (!this.baselineReady) {
      this.baselineX = torsoXFilt;
      this.baselineReady = true;
    } else {
      this.baselineX += emaAlpha(dtMs, cfg.dodgeBaselineTauMs) * (torsoXFilt - this.baselineX);
    }
    const torsoOffset = (torsoXFilt - this.baselineX) / S;

    let torsoSpeed = 0;
    let torsoHasSpeed = false;
    if (this.history.length > 0) {
      const past = this.history.findAtOrBefore(ts - cfg.speedWindowMs, 200);
      if (past && past.torsoValid) {
        const dtWin = (ts - past.timestamp) / 1000;
        if (dtWin >= 0.02) {
          torsoSpeed = (torsoOffset - past.torsoOffset) / dtWin;
          torsoHasSpeed = true;
        }
      }
    }
    if (!this.dodgeArmed && ts >= this.nextDodgeAt && Math.abs(torsoOffset) <= cfg.dodgeRearmOffset) {
      this.dodgeArmed = true;
    }

    // 先占位当前帧，手部计算时可通过 findAtOrBefore 回看历史（当前帧时间戳更大不会被选中）
    const frame = this.history.push(ts);
    frame.bodyValid = true;
    frame.bodyConfidence = shoulderVis;
    frame.shoulderWidth = S;
    frame.torsoValid = true;
    frame.torsoX = torsoXFilt;
    frame.torsoOffset = torsoOffset;
    frame.torsoSpeed = torsoHasSpeed ? torsoSpeed : 0;
    frame.torsoVisibility = shoulderVis;

    // ---------- 3. 左右手特征与出拳 / 格挡判定 ----------
    let leftHigh = false;
    let rightHigh = false;
    let leftGuardConf = 0;
    let rightGuardConf = 0;
    let leftExt = 0;
    let rightExt = 0;
    let leftRise = 0;
    let rightRise = 0;
    let leftHandVis = 0;
    let rightHandVis = 0;

    for (let side = 0; side < 2; side += 1) {
      const shIdx = side === 0 ? L_SHOULDER : R_SHOULDER;
      const elIdx = side === 0 ? L_ELBOW : R_ELBOW;
      const wrIdx = side === 0 ? L_WRIST : R_WRIST;
      const imgEl = lm[elIdx];
      const imgWr = lm[wrIdx];
      const wSh = wl[shIdx];
      const wEl = wl[elIdx];
      const wWr = wl[wrIdx];
      const rt = this.sides[side] as SideRuntime;
      const smp = side === 0 ? frame.left : frame.right;
      const dh = side === 0 ? dbg.left : dbg.right;
      const filterBase = SIDE_FILTER_BASE + side * SIDE_FILTER_STRIDE;

      if (!imgEl || !imgWr || !wSh || !wEl || !wWr) {
        this.invalidateHand(dh, rt, ts);
        continue;
      }

      const vis = Math.min(
        clamp01(lm[shIdx]?.visibility ?? 1),
        clamp01(imgEl.visibility ?? 1),
        clamp01(imgWr.visibility ?? 1),
      );
      const finite =
        Number.isFinite(imgEl.x) &&
        Number.isFinite(imgEl.y) &&
        Number.isFinite(imgWr.x) &&
        Number.isFinite(imgWr.y) &&
        Number.isFinite(wSh.x) &&
        Number.isFinite(wSh.y) &&
        Number.isFinite(wSh.z) &&
        Number.isFinite(wEl.x) &&
        Number.isFinite(wEl.y) &&
        Number.isFinite(wEl.z) &&
        Number.isFinite(wWr.x) &&
        Number.isFinite(wWr.y) &&
        Number.isFinite(wWr.z);

      dh.wristX = Number.isFinite(imgWr.x) ? 1 - imgWr.x : 0;
      dh.wristY = Number.isFinite(imgWr.y) ? imgWr.y : 0;
      dh.wristZ = Number.isFinite(imgWr.z) ? imgWr.z : 0;
      dh.visibility = vis;

      if (vis < cfg.minVisibility || !finite) {
        this.invalidateHand(dh, rt, ts);
        continue;
      }

      // 该侧从长时间遮挡恢复时重置滤波器，避免陈旧状态造成速度尖峰
      if (!rt.hasValid || ts - rt.lastValidAt > HAND_GAP_FILTER_RESET_MS) {
        for (let k = 0; k < SIDE_FILTER_STRIDE; k += 1) {
          this.filters.resetAt(filterBase + k);
        }
        rt.armLenReady = false;
        rt.extReady = false;
        rt.twistReady = false;
        rt.lastPunchAt = Number.NEGATIVE_INFINITY;
        rt.lastSpeedOkAt = Number.NEGATIVE_INFINITY;
        rt.lastSpeedOkSpeed = 0;
      }
      rt.hasValid = true;
      rt.lastValidAt = ts;

      // 画面系：手腕相对肩中点（镜像空间，按肩宽归一）
      const wrIsoX = (1 - imgWr.x) * aspect;
      const fx = this.filters.apply(filterBase, (wrIsoX - shMidX) / S, ts, cfg);
      const fy = this.filters.apply(filterBase + 1, (imgWr.y - shMidY) / S, ts, cfg);

      // 向内坐标：左拳向右摆为正、右拳向左摆为正（越过躯干中线 = 正值）
      const inward = side === 0 ? fx : -fx;

      // 肩部转动自由度：出拳侧肩相对另一侧肩的前伸（世界系 z 越负越靠前）
      const wOther = wl[side === 0 ? R_SHOULDER : L_SHOULDER];
      if (wOther) {
        const twistRaw = (wOther.z - wSh.z) / torsoW;
        if (!rt.twistReady) {
          rt.twist = twistRaw;
          rt.twistReady = true;
        } else {
          rt.twist += emaAlpha(dtMs, 90) * (twistRaw - rt.twist);
        }
      }

      // 世界系：肘伸展比、3D 手腕相对肩关节位置
      const dxS = wWr.x - wSh.x;
      const dyS = wWr.y - wSh.y;
      const dzS = wWr.z - wSh.z;
      const reachRaw = Math.hypot(dxS, dyS, dzS);
      const upper = Math.hypot(wEl.x - wSh.x, wEl.y - wSh.y, wEl.z - wSh.z);
      const fore = Math.hypot(wWr.x - wEl.x, wWr.y - wEl.y, wWr.z - wEl.z);
      const armLenRaw = upper + fore;
      const armOk = upper > 0.06 && fore > 0.06 && armLenRaw < 1.6 && reachRaw > 0.03;
      if (!rt.armLenReady || !armOk) {
        if (armOk) {
          rt.armLen = armLenRaw;
          rt.armLenReady = true;
        }
      } else {
        rt.armLen += emaAlpha(dtMs, 150) * (armLenRaw - rt.armLen);
      }
      const extRaw = armOk ? clamp(reachRaw / armLenRaw, 0, 1.05) : 0;
      if (!rt.extReady) {
        rt.ext = extRaw;
        rt.extReady = true;
      } else {
        rt.ext += emaAlpha(dtMs, 45) * (extRaw - rt.ext);
      }
      const ext = rt.ext;

      const wxF = this.filters.apply(filterBase + 2, dxS / torsoW, ts, cfg);
      const wyF = this.filters.apply(filterBase + 3, dyS / torsoW, ts, cfg);
      const wzF = this.filters.apply(filterBase + 4, dzS / torsoW, ts, cfg);
      const reach = Math.hypot(wxF, wyF, wzF);
      const forward = -wzF;
      const rise = (-fy * S) / torsoImg;
      const centerOffset = Math.abs(fx);
      const wristFiltY = shMidY + fy * S;
      const elbowBelow = (imgEl.y - wristFiltY) / torsoImg;
      // 肘部前伸（躯干长度）：世界系肘相对肩向前（z 更负为正）
      const elbowFwd = -(wEl.z - wSh.z) / torsoW;
      const shoulderTwist = rt.twistReady ? rt.twist : 0;

      // 肘关节角度（调试展示）
      const aUx = wSh.x - wEl.x;
      const aUy = wSh.y - wEl.y;
      const aUz = wSh.z - wEl.z;
      const aFx = wWr.x - wEl.x;
      const aFy = wWr.y - wEl.y;
      const aFz = wWr.z - wEl.z;
      const denom = Math.hypot(aUx, aUy, aUz) * Math.hypot(aFx, aFy, aFz);
      const cosA = denom > 1e-6 ? clamp((aUx * aFx + aUy * aFy + aUz * aFz) / denom, -1, 1) : 1;
      const elbowAngle = (Math.acos(cosA) * 180) / Math.PI;

      // 速度（基于平滑位置，在 ~speedWindowMs 的回看窗口上求平均，抗单帧抖动）
      let speed3d = 0;
      let forwardSpeed = 0;
      let imgSpeed = 0;
      let lateralSpeed = 0;
      if (this.history.length > 1) {
        const past = this.history.findAtOrBefore(ts - cfg.speedWindowMs, 200);
        const pastHand = past ? (side === 0 ? past.left : past.right) : null;
        if (past && pastHand && pastHand.valid) {
          const dtWin = (ts - past.timestamp) / 1000;
          if (dtWin >= 0.02) {
            speed3d = Math.hypot(wxF - pastHand.wx, wyF - pastHand.wy, wzF - pastHand.wz) / dtWin;
            forwardSpeed = (pastHand.wz - wzF) / dtWin;
            imgSpeed = Math.hypot(fx - pastHand.rx, fy - pastHand.ry) / dtWin;
            const pastInward = side === 0 ? pastHand.rx : -pastHand.rx;
            lateralSpeed = (inward - pastInward) / dtWin;
          }
        }
      }

      // 动作前状态：preWindowMs 时间窗内该手的最小伸展值/最小向内坐标/最小肘前伸（收拳/预备证据）
      // 直拳的最小伸展只取上次直拳触发之后的帧：刚出拳时不能拿出拳前的旧站姿当预备证据
      let minExtRecent = ext;
      let minInwardRecent = inward;
      let minElbowFwdRecent = elbowFwd;
      let preValid = false;
      let extPreValid = false;
      for (let i = 1; i < this.history.length; i += 1) {
        const f = this.history.newest(i);
        if (!f) break;
        if (ts - f.timestamp > cfg.preWindowMs) break;
        const hs = side === 0 ? f.left : f.right;
        if (!hs.valid) continue;
        const hsInward = side === 0 ? hs.rx : -hs.rx;
        if (!preValid) {
          preValid = true;
          minInwardRecent = hsInward;
          minElbowFwdRecent = hs.elbowFwd;
        } else {
          if (hsInward < minInwardRecent) minInwardRecent = hsInward;
          if (hs.elbowFwd < minElbowFwdRecent) minElbowFwdRecent = hs.elbowFwd;
        }
        if (f.timestamp > rt.lastPunchAt && (!extPreValid || hs.ext < minExtRecent)) {
          extPreValid = true;
          minExtRecent = hs.ext;
        }
      }
      const chambered = extPreValid && minExtRecent <= cfg.punchRearmExt;
      const extAmp = chambered ? Math.max(0, ext - minExtRecent) : 0;
      const inwardAmp = preValid ? Math.max(0, inward - minInwardRecent) : 0;
      const elbowDrive = preValid ? Math.max(0, elbowFwd - minElbowFwdRecent) : 0;

      // 收拳后重新允许出拳（再武装）；勾拳需拳头回到本侧且屈肘
      if (!rt.punchReady && ext <= cfg.punchRearmExt) {
        rt.punchReady = true;
      }
      if (!rt.hookReady && inward <= cfg.hookRearmInward && ext <= cfg.punchRearmExt) {
        rt.hookReady = true;
      }

      // 关节自由度：肘部前摆（肘向前顶出）或肩部内转（出拳侧肩前伸）任一达标。
      // 勾拳必须依赖它；直拳在伸展比略低时可用它走辅助通道，抵消真实相机深度估计偏低。
      const jointDriveOk =
        shoulderTwist >= cfg.hookMinShoulderTwist || elbowDrive >= cfg.hookMinElbowDrive;

      // 出拳综合判定：几何 + 速度 + 前后变化 + 可见度 + 冷却，全部满足才触发
      const speedOk =
        speed3d >= cfg.punchSpeedMin &&
        (forwardSpeed >= cfg.punchForwardSpeedMin || imgSpeed >= cfg.punchImgSpeedMin);
      if (speedOk && rt.punchReady && ts >= rt.nextPunchAt) {
        rt.lastSpeedOkAt = ts;
        rt.lastSpeedOkSpeed = speed3d;
      }
      // 速度记忆：速度峰值已达标、但位置类条件（reach/前伸）晚一帧才补齐时仍判为有效出拳
      const speedLatched = ts - rt.lastSpeedOkAt <= cfg.punchSpeedMemoryMs;
      const triggerSpeed = speedOk ? speed3d : rt.lastSpeedOkSpeed;
      const extOk =
        (ext >= cfg.punchExtMin && extAmp >= cfg.punchExtDeltaMin) ||
        (ext >= cfg.punchAssistExtMin && extAmp >= cfg.punchExtDeltaMin && jointDriveOk);
      const punchTriggered =
        rt.punchReady &&
        ts >= rt.nextPunchAt &&
        chambered &&
        extOk &&
        reach >= cfg.punchReachMin &&
        forward >= cfg.punchForwardMin &&
        rise >= cfg.punchWristMinRise &&
        (speedOk || speedLatched);

      if (punchTriggered) {
        // 辅助通道触发时伸展比低于 punchExtMin，按辅助阈值计分，避免合理置信度被压到 0
        const extRef = ext >= cfg.punchExtMin ? cfg.punchExtMin : cfg.punchAssistExtMin;
        const confidence = clamp01(
          0.24 * marginScore(triggerSpeed, cfg.punchSpeedMin, cfg.punchSpeedMin * 0.8) +
            0.2 * marginScore(ext, extRef, 0.05) +
            0.18 * marginScore(extAmp, cfg.punchExtDeltaMin, cfg.punchExtDeltaMin * 0.8) +
            0.14 * marginScore(reach, cfg.punchReachMin, 0.25) +
            0.12 * marginScore(forward, cfg.punchForwardMin, 0.3) +
            0.12 * marginScore(vis, 0.5, 0.45),
        );
        rt.punchReady = false;
        rt.nextPunchAt = ts + cfg.punchCooldownMs;
        rt.hookReady = false;
        rt.nextHookAt = Math.max(rt.nextHookAt, ts + cfg.hookCooldownMs);
        rt.lastPunchAt = ts;
        rt.lastSpeedOkAt = Number.NEGATIVE_INFINITY;
        rt.lastSpeedOkSpeed = 0;
        this.pushEvent(
          side === 0 ? 'PUNCH_LEFT' : 'PUNCH_RIGHT',
          side === 0 ? 'left' : 'right',
          ts,
          confidence,
          triggerSpeed,
          ext,
          extAmp,
          forward,
          vis,
        );
      }

      // 勾拳综合判定：横向弧线（向内坐标/横摆速度/横移幅度）+ 屈肘 + 高度带 + 前伸 +
      // 前向速度上限（排除朝镜头直刺）+ 3D 腕速 + 关节驱动自由度（肩部转动或肘部前摆任一达标）
      const hookChambered = preValid && minInwardRecent <= cfg.hookChamberInwardMax;
      const hookTriggered =
        !punchTriggered &&
        rt.hookReady &&
        ts >= rt.nextHookAt &&
        hookChambered &&
        inwardAmp >= cfg.hookLateralAmpMin &&
        inward >= cfg.hookImpactInwardMin &&
        lateralSpeed >= cfg.hookLateralSpeedMin &&
        forwardSpeed <= cfg.hookMaxForwardSpeed &&
        speed3d >= cfg.hookSpeedMin &&
        ext >= cfg.hookMinExt &&
        ext <= cfg.hookMaxExt &&
        rise >= cfg.hookMinRise &&
        rise <= cfg.hookMaxRise &&
        forward >= cfg.hookMinForward &&
        jointDriveOk;

      if (hookTriggered) {
        const jointScore = Math.max(
          marginScore(
            shoulderTwist,
            cfg.hookMinShoulderTwist,
            Math.max(0.04, cfg.hookMinShoulderTwist),
          ),
          marginScore(elbowDrive, cfg.hookMinElbowDrive, Math.max(0.03, cfg.hookMinElbowDrive)),
        );
        const confidence = clamp01(
          0.24 *
            marginScore(
              lateralSpeed,
              cfg.hookLateralSpeedMin,
              Math.max(0.3, cfg.hookLateralSpeedMin * 0.8),
            ) +
            0.2 *
              marginScore(
                inwardAmp,
                cfg.hookLateralAmpMin,
                Math.max(0.08, cfg.hookLateralAmpMin * 0.8),
              ) +
            0.16 *
              marginScore(speed3d, cfg.hookSpeedMin, Math.max(0.3, cfg.hookSpeedMin * 0.8)) +
            0.12 * marginScore(cfg.hookMaxExt - ext, 0, 0.2) +
            0.16 * jointScore +
            0.12 * marginScore(vis, 0.5, 0.45),
        );
        rt.hookReady = false;
        rt.nextHookAt = ts + cfg.hookCooldownMs;
        rt.punchReady = false;
        rt.nextPunchAt = Math.max(rt.nextPunchAt, ts + cfg.punchCooldownMs);
        rt.lastSpeedOkAt = Number.NEGATIVE_INFINITY;
        rt.lastSpeedOkSpeed = 0;
        this.pushEvent(
          side === 0 ? 'HOOK_LEFT' : 'HOOK_RIGHT',
          side === 0 ? 'left' : 'right',
          ts,
          confidence,
          speed3d,
          ext,
          inwardAmp,
          inward,
          vis,
        );
      }

      // 单手法到高位（格挡原始条件）：抬高 + 靠中线 + 屈肘 + 前伸 + 肘低于腕
      const guardHigh =
        rise >= cfg.guardMinRise &&
        rise <= cfg.guardMaxRise &&
        centerOffset <= cfg.guardMaxCenterOffset &&
        ext <= cfg.guardMaxExt &&
        forward >= cfg.guardMinForward &&
        elbowBelow >= cfg.guardMinElbowDrop;
      const guardConf = guardHigh
        ? clamp01(
            0.3 * marginScore(vis, cfg.minVisibility, 0.35) +
              0.2 * marginScore(rise, cfg.guardMinRise, 0.25) +
              0.2 * marginScore(cfg.guardMaxExt - ext, 0, 0.25) +
              0.15 * marginScore(forward, cfg.guardMinForward, 0.25) +
              0.15 * marginScore(elbowBelow, cfg.guardMinElbowDrop, 0.25),
          )
        : 0;

      // 写入历史样本
      smp.valid = true;
      smp.wx = wxF;
      smp.wy = wyF;
      smp.wz = wzF;
      smp.rx = fx;
      smp.ry = fy;
      smp.ext = ext;
      smp.reach = reach;
      smp.forward = forward;
      smp.rise = rise;
      smp.visibility = vis;
      smp.speed3d = speed3d;
      smp.forwardSpeed = forwardSpeed;
      smp.imgSpeed = imgSpeed;
      smp.elbowFwd = elbowFwd;

      // 调试状态
      dh.valid = true;
      dh.visibility = vis;
      dh.speed = speed3d;
      dh.forwardSpeed = forwardSpeed;
      dh.imgSpeed = imgSpeed;
      dh.extension = ext;
      dh.extensionAmp = extAmp;
      dh.reach = reach;
      dh.forward = forward;
      dh.rise = rise;
      dh.elbowAngle = elbowAngle;
      dh.guardHigh = guardHigh;
      dh.punchArmed = rt.punchReady;
      dh.cooldownLeftMs = Math.max(0, rt.nextPunchAt - ts);
      dh.punchPhase =
        dh.cooldownLeftMs > 0
          ? 'cooldown'
          : rt.punchReady && ext <= cfg.punchRearmExt
            ? 'ready'
            : 'extended';
      dh.inward = inward;
      dh.lateralSpeed = lateralSpeed;
      dh.inwardAmp = inwardAmp;
      dh.elbowDrive = elbowDrive;
      dh.shoulderTwist = shoulderTwist;
      dh.hookArmed = rt.hookReady;
      dh.hookCooldownLeftMs = Math.max(0, rt.nextHookAt - ts);
      dh.hookPhase =
        dh.hookCooldownLeftMs > 0
          ? 'cooldown'
          : rt.hookReady && inward <= cfg.hookRearmInward && ext <= cfg.punchRearmExt
            ? 'ready'
            : 'extended';

      if (side === 0) {
        leftHigh = guardHigh;
        leftGuardConf = guardConf;
        leftExt = ext;
        leftRise = rise;
        leftHandVis = vis;
      } else {
        rightHigh = guardHigh;
        rightGuardConf = guardConf;
        rightExt = ext;
        rightRise = rise;
        rightHandVis = vis;
      }
    }

    // ---------- 4. 双手格挡（迟滞保持） ----------
    const rawGuard: GuardLevel =
      leftHigh && rightHigh ? 'full' : leftHigh || rightHigh ? 'half' : 'none';
    const guardHoldProgress = this.advanceGuard(
      ts,
      rawGuard,
      leftGuardConf,
      rightGuardConf,
      leftExt,
      rightExt,
      leftRise,
      rightRise,
      Math.min(leftHandVis, rightHandVis),
    );
    let guardConfidence = 0;
    if (rawGuard === 'full') guardConfidence = Math.min(leftGuardConf, rightGuardConf);
    else if (rawGuard === 'half') guardConfidence = Math.max(leftGuardConf, rightGuardConf);

    frame.guardRaw = rawGuard;
    frame.guardStable = this.guardStable;

    // ---------- 5. 左右闪避（躯干中线横移 + 峰值速度 + 位移幅度 + 冷却/回中再武装） ----------
    let minOffset = torsoOffset;
    let maxOffset = torsoOffset;
    let peakLeftSpeed = 0;
    let peakRightSpeed = 0;
    let oldestInWindowOffset = torsoOffset;
    for (let i = 0; i < this.history.length; i += 1) {
      const f = this.history.newest(i);
      if (!f) break;
      if (ts - f.timestamp > cfg.dodgeWindowMs) break;
      if (!f.torsoValid) continue;
      if (f.torsoOffset < minOffset) minOffset = f.torsoOffset;
      if (f.torsoOffset > maxOffset) maxOffset = f.torsoOffset;
      if (-f.torsoSpeed > peakLeftSpeed) peakLeftSpeed = -f.torsoSpeed;
      if (f.torsoSpeed > peakRightSpeed) peakRightSpeed = f.torsoSpeed;
      oldestInWindowOffset = f.torsoOffset;
    }
    const windowBase = this.history.findAtOrBefore(ts - cfg.dodgeWindowMs, 160);
    const startOffset = windowBase && windowBase.torsoValid ? windowBase.torsoOffset : oldestInWindowOffset;
    const leftAmp = startOffset - minOffset;
    const rightAmp = maxOffset - startOffset;

    if (this.dodgeArmed && ts >= this.nextDodgeAt) {
      const leftOk =
        torsoOffset <= -cfg.dodgeMinOffset &&
        peakLeftSpeed >= cfg.dodgeMinSpeed &&
        leftAmp >= cfg.dodgeMinAmplitude;
      const rightOk =
        torsoOffset >= cfg.dodgeMinOffset &&
        peakRightSpeed >= cfg.dodgeMinSpeed &&
        rightAmp >= cfg.dodgeMinAmplitude;
      if (leftOk || rightOk) {
        const isLeft = leftOk;
        const offsetUsed = isLeft ? -torsoOffset : torsoOffset;
        const peakSpeed = isLeft ? peakLeftSpeed : peakRightSpeed;
        const amplitude = isLeft ? leftAmp : rightAmp;
        const confidence = clamp01(
          0.18 * marginScore(shoulderVis, cfg.minVisibility, 0.35) +
            0.28 * marginScore(offsetUsed, cfg.dodgeMinOffset, 0.3) +
            0.28 * marginScore(peakSpeed, cfg.dodgeMinSpeed, cfg.dodgeMinSpeed * 0.8) +
            0.26 * marginScore(amplitude, cfg.dodgeMinAmplitude, cfg.dodgeMinAmplitude * 0.8),
        );
        this.dodgeArmed = false;
        this.nextDodgeAt = ts + cfg.dodgeCooldownMs;
        this.pushEvent(
          isLeft ? 'DODGE_LEFT' : 'DODGE_RIGHT',
          isLeft ? 'left' : 'right',
          ts,
          confidence,
          peakSpeed,
          0,
          amplitude,
          torsoOffset,
          shoulderVis,
        );
      }
    }

    // ---------- 6. 调试状态汇总 ----------
    dbg.bodyValid = true;
    dbg.bodyConfidence = shoulderVis;
    dbg.shoulderWidth = S;
    dbg.guardLevel = this.guardStable;
    dbg.guardRawLevel = rawGuard;
    dbg.guardConfidence = guardConfidence;
    dbg.guardHoldProgress = guardHoldProgress;
    dbg.torsoOffset = torsoOffset;
    dbg.torsoSpeed = torsoHasSpeed ? torsoSpeed : 0;
    dbg.dodgeArmed = this.dodgeArmed;
    dbg.dodgeCooldownLeftMs = Math.max(0, this.nextDodgeAt - ts);
    dbg.lastConfidence = this.lastConfidence;
    this.updateCurrentAction(dbg, ts);

    if (this.pending.length === 0) return null;
    return this.pending.splice(0, this.pending.length);
  }

  // ---------------------------------------------------------------------------

  private advanceGuard(
    ts: number,
    raw: GuardLevel,
    leftConf: number,
    rightConf: number,
    leftExt: number,
    rightExt: number,
    leftRise: number,
    rightRise: number,
    visMin: number,
  ): number {
    const cfg = this.config;
    let holdProgress = 1;

    if (raw === this.guardStable) {
      this.guardCandidate = raw;
      this.guardCandidateSince = ts;
    } else {
      if (raw !== this.guardCandidate) {
        this.guardCandidate = raw;
        this.guardCandidateSince = ts;
      }
      const entering = GUARD_RANK[raw] > GUARD_RANK[this.guardStable];
      const holdMs = entering ? cfg.guardHoldMs : cfg.guardReleaseMs;
      const elapsed = ts - this.guardCandidateSince;
      holdProgress = holdMs > 0 ? clamp01(elapsed / holdMs) : 1;
      if (elapsed >= holdMs) {
        this.guardStable = raw;
        this.guardCandidate = raw;
        this.guardCandidateSince = ts;
        if (raw === 'full') {
          this.guardFullSince = ts;
          if (ts >= this.guardNextAt) {
            this.guardNextAt = ts + cfg.guardCooldownMs;
            this.pushEvent(
              'GUARD',
              null,
              ts,
              Math.min(leftConf, rightConf),
              0,
              (leftExt + rightExt) * 0.5,
              Math.min(leftRise, rightRise),
              0,
              visMin,
            );
          }
        }
      }
    }
    return holdProgress;
  }

  private processBodyInvalid(
    ts: number,
    dbg: VisionDebugState,
    confidence: number,
  ): ActionEvent[] | null {
    const frame = this.history.push(ts);
    frame.timestamp = ts;
    frame.bodyValid = false;
    frame.bodyConfidence = confidence;

    this.advanceGuard(ts, 'none', 0, 0, 0, 0, 0, 0, 0);
    frame.guardRaw = 'none';
    frame.guardStable = this.guardStable;

    this.primeBodyFromCalibration(false);

    dbg.bodyValid = false;
    dbg.bodyConfidence = confidence;
    dbg.shoulderWidth = 0;
    dbg.guardLevel = this.guardStable;
    dbg.guardRawLevel = 'none';
    dbg.guardConfidence = 0;
    dbg.guardHoldProgress = 0;
    dbg.torsoOffset = 0;
    dbg.torsoSpeed = 0;
    dbg.dodgeArmed = this.dodgeArmed;
    dbg.dodgeCooldownLeftMs = Math.max(0, this.nextDodgeAt - ts);
    dbg.lastConfidence = this.lastConfidence;
    this.invalidateHand(dbg.left, this.sides[0], ts);
    this.invalidateHand(dbg.right, this.sides[1], ts);
    this.updateCurrentAction(dbg, ts);

    if (this.pending.length === 0) return null;
    return this.pending.splice(0, this.pending.length);
  }

  private invalidateHand(
    dh: VisionDebugState['left'],
    rt: SideRuntime,
    ts: number,
  ): void {
    rt.armLenReady = false;
    rt.extReady = false;
    rt.twistReady = false;
    rt.lastPunchAt = Number.NEGATIVE_INFINITY;
    rt.lastSpeedOkAt = Number.NEGATIVE_INFINITY;
    rt.lastSpeedOkSpeed = 0;
    const wristX = dh.wristX;
    const wristY = dh.wristY;
    const wristZ = dh.wristZ;
    const visibility = dh.visibility;
    resetHandDebug(dh);
    dh.wristX = wristX;
    dh.wristY = wristY;
    dh.wristZ = wristZ;
    dh.visibility = visibility;
    dh.punchArmed = rt.punchReady;
    dh.cooldownLeftMs = Math.max(0, rt.nextPunchAt - ts);
    dh.hookArmed = rt.hookReady;
    dh.hookCooldownLeftMs = Math.max(0, rt.nextHookAt - ts);
  }

  private updateCurrentAction(dbg: VisionDebugState, ts: number): void {
    if (this.guardStable === 'full') {
      dbg.currentAction = 'GUARD';
      dbg.currentActionAgeMs = Math.max(0, ts - this.guardFullSince);
      return;
    }
    if (this.lastEventType !== null && ts - this.lastEventAt <= ACTION_DISPLAY_MS) {
      dbg.currentAction = this.lastEventType;
      dbg.currentActionAgeMs = ts - this.lastEventAt;
      return;
    }
    dbg.currentAction = null;
    dbg.currentActionAgeMs = 0;
  }

  private pushEvent(
    type: ActionEventType,
    side: ActionSide | null,
    timestamp: number,
    confidence: number,
    speed: number,
    extension: number,
    amplitude: number,
    displacement: number,
    visibility: number,
  ): void {
    this.counts[type] += 1;
    this.lastEventType = type;
    this.lastEventAt = timestamp;
    this.lastConfidence = confidence;
    this.eventSerial += 1;
    this.pending.push({
      id: `act-${this.instanceTag}-${this.eventSerial.toString(36)}`,
      type,
      timestamp,
      confidence,
      side,
      metrics: { speed, extension, amplitude, displacement, visibility },
    });
  }

  private resetInternal(keepCounts: boolean, clearEvent: boolean): void {
    this.filters.reset();
    this.history.reset();
    this.primeBodyFromCalibration(true);
    this.guardStable = 'none';
    this.guardCandidate = 'none';
    this.guardCandidateSince = 0;
    this.guardNextAt = 0;
    this.guardFullSince = 0;
    this.dodgeArmed = true;
    this.nextDodgeAt = 0;
    this.lastBodyAt = 0;
    for (const rt of this.sides) {
      rt.armLenReady = false;
      rt.extReady = false;
      rt.hasValid = false;
      rt.lastValidAt = 0;
      rt.punchReady = true;
      rt.nextPunchAt = 0;
      rt.hookReady = true;
      rt.nextHookAt = 0;
      rt.twist = 0;
      rt.twistReady = false;
      rt.lastPunchAt = Number.NEGATIVE_INFINITY;
      rt.lastSpeedOkAt = Number.NEGATIVE_INFINITY;
      rt.lastSpeedOkSpeed = 0;
    }
    if (!keepCounts) {
      this.counts.PUNCH_LEFT = 0;
      this.counts.PUNCH_RIGHT = 0;
      this.counts.HOOK_LEFT = 0;
      this.counts.HOOK_RIGHT = 0;
      this.counts.GUARD = 0;
      this.counts.DODGE_LEFT = 0;
      this.counts.DODGE_RIGHT = 0;
    }
    if (clearEvent) {
      this.lastEventType = null;
      this.lastEventAt = 0;
      this.lastConfidence = 0;
    }
    this.pending.length = 0;
  }
}
