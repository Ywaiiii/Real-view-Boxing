import type { GuardLevel } from '../game/core/types';

export interface HandSample {
  valid: boolean;
  /** 世界系手腕相对肩关节坐标（已按躯干长度归一） */
  wx: number;
  wy: number;
  wz: number;
  /** 画面系手腕相对肩中点坐标（已按肩宽归一，镜像空间） */
  rx: number;
  ry: number;
  ext: number;
  reach: number;
  forward: number;
  rise: number;
  visibility: number;
  speed3d: number;
  forwardSpeed: number;
  imgSpeed: number;
  extRate: number;
  /** 肘部前伸 / 躯干长度（世界系；用于勾拳肘前摆幅度） */
  elbowFwd: number;
}

export interface FrameSample {
  timestamp: number;
  bodyValid: boolean;
  bodyConfidence: number;
  shoulderWidth: number;
  torsoValid: boolean;
  torsoX: number;
  torsoOffset: number;
  torsoSpeed: number;
  torsoVisibility: number;
  guardRaw: GuardLevel;
  guardStable: GuardLevel;
  left: HandSample;
  right: HandSample;
}

function createHandSample(): HandSample {
  return {
    valid: false,
    wx: 0,
    wy: 0,
    wz: 0,
    rx: 0,
    ry: 0,
    ext: 0,
    reach: 0,
    forward: 0,
    rise: 0,
    visibility: 0,
    speed3d: 0,
    forwardSpeed: 0,
    imgSpeed: 0,
    extRate: 0,
    elbowFwd: 0,
  };
}

function createFrameSample(): FrameSample {
  return {
    timestamp: 0,
    bodyValid: false,
    bodyConfidence: 0,
    shoulderWidth: 0,
    torsoValid: false,
    torsoX: 0,
    torsoOffset: 0,
    torsoSpeed: 0,
    torsoVisibility: 0,
    guardRaw: 'none',
    guardStable: 'none',
    left: createHandSample(),
    right: createHandSample(),
  };
}

/**
 * 姿态特征历史环形缓冲。所有帧对象在构造时一次性分配，写入时只改字段，
 * 识别循环每帧零分配。
 */
export class PoseHistory {
  readonly capacity: number;
  private readonly frames: FrameSample[];
  private head = 0;
  private size = 0;

  constructor(capacity = 96) {
    this.capacity = capacity;
    this.frames = Array.from({ length: capacity }, () => createFrameSample());
  }

  reset(): void {
    this.head = 0;
    this.size = 0;
  }

  get length(): number {
    return this.size;
  }

  /** 取第 i 新的历史帧（0 = 最新一帧，必须在 push 之后调用） */
  newest(i: number): FrameSample | null {
    if (i < 0 || i >= this.size) return null;
    const index = (this.head - 1 - i + this.capacity * 2) % this.capacity;
    return this.frames[index] ?? null;
  }

  /** 写入一帧并返回复用的槽位；调用方负责填充字段 */
  push(timestamp: number): FrameSample {
    const frame = this.frames[this.head];
    if (!frame) throw new Error('PoseHistory 槽位缺失');
    this.head = (this.head + 1) % this.capacity;
    if (this.size < this.capacity) this.size += 1;
    frame.timestamp = timestamp;
    frame.bodyValid = false;
    frame.bodyConfidence = 0;
    frame.shoulderWidth = 0;
    frame.torsoValid = false;
    frame.torsoX = 0;
    frame.torsoOffset = 0;
    frame.torsoSpeed = 0;
    frame.torsoVisibility = 0;
    frame.guardRaw = 'none';
    frame.guardStable = 'none';
    frame.left.valid = false;
    frame.right.valid = false;
    return frame;
  }

  /**
   * 查找时间戳不大于 targetTs 的最新一帧。
   * 如果该帧比 targetTs 早超过 maxGapMs（历史不足或数据过旧）则返回 null。
   */
  findAtOrBefore(targetTs: number, maxGapMs = 200): FrameSample | null {
    for (let i = 0; i < this.size; i += 1) {
      const frame = this.newest(i);
      if (!frame) break;
      if (frame.timestamp <= targetTs) {
        return targetTs - frame.timestamp <= maxGapMs ? frame : null;
      }
    }
    return null;
  }
}
