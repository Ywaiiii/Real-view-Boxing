import type { PosePoint } from './types';

/**
 * 开发 / 自动化测试专用的确定性姿态回放源（仅在 import.meta.env.DEV 下挂载）。
 * 用途：无真实摄像头的自动化验收中，把一组预先录制的关键点序列按真实时间回放，
 * 驱动与真实摄像头完全相同的后续链路（VisionLoop → ActionRecognizer / GloveTracker → GloveRuntime → 渲染），
 * 从而可重复地验证左右映射、拳套跟手、勾直拳分类与延迟统计。
 * 它不是产品运行路径：生产构建不安装该对象，真实摄像头模式下也从不启用。
 */

export interface DevPoseFrame {
  /** 相对回放开始时刻的偏移（ms） */
  offsetMs: number;
  landmarks: PosePoint[] | null;
  worldLandmarks: PosePoint[] | null;
}

export interface DevPoseSample {
  landmarks: PosePoint[] | null;
  worldLandmarks: PosePoint[] | null;
  index: number;
}

export interface DevPoseSource {
  /** 开始回放一帧序列（按 offsetMs 实时推进）；loop = true 时循环 */
  play(frames: DevPoseFrame[], options?: { loop?: boolean }): void;
  /** 停止回放并恢复由真实摄像头（若开启）驱动 */
  stop(): void;
  isActive(): boolean;
}

/** 仅供 VisionLoop 使用的回放控制器（多一个按时间取帧的方法） */
export interface DevPosePlaybackHandle extends DevPoseSource {
  nextFrame(nowMs: number): DevPoseSample | null;
}

class DevPosePlayback implements DevPosePlaybackHandle {
  private frames: DevPoseFrame[] = [];
  private loop = false;
  private active = false;
  private startedAt = 0;
  private firstMs = 0;
  private cycleMs = 0;
  private lastKey = -1;

  play(frames: DevPoseFrame[], options: { loop?: boolean } = {}): void {
    this.stop();
    if (!Array.isArray(frames) || frames.length === 0) return;
    const sorted = frames
      .filter((f) => f && Number.isFinite(f.offsetMs))
      .map((f) => ({
        offsetMs: f.offsetMs,
        landmarks: f.landmarks ?? null,
        worldLandmarks: f.worldLandmarks ?? null,
      }))
      .sort((a, b) => a.offsetMs - b.offsetMs);
    if (sorted.length === 0) return;
    this.frames = sorted;
    this.loop = Boolean(options.loop);
    this.firstMs = sorted[0]!.offsetMs;
    const last = sorted[sorted.length - 1]!;
    const stepMs =
      sorted.length > 1
        ? Math.max(1, (last.offsetMs - this.firstMs) / (sorted.length - 1))
        : 33;
    this.cycleMs = Math.max(1, last.offsetMs - this.firstMs + stepMs);
    this.startedAt = 0;
    this.lastKey = -1;
    this.active = true;
  }

  stop(): void {
    this.active = false;
    this.frames = [];
    this.lastKey = -1;
    this.startedAt = 0;
  }

  isActive(): boolean {
    return this.active && this.frames.length > 0;
  }

  /** 取当前时刻应播放的最新帧；同一帧不重复返回，回放结束自动失活 */
  nextFrame(nowMs: number): DevPoseSample | null {
    if (!this.active || this.frames.length === 0) return null;
    if (this.startedAt === 0) this.startedAt = nowMs;
    let raw = nowMs - this.startedAt;
    if (raw < 0) return null;
    let cycle = 0;
    if (this.loop) {
      cycle = Math.floor(raw / this.cycleMs);
      raw -= cycle * this.cycleMs;
    } else if (raw >= this.cycleMs) {
      this.active = false;
      return null;
    }
    const target = this.firstMs + raw;
    let index = -1;
    for (let i = 0; i < this.frames.length; i += 1) {
      if (this.frames[i]!.offsetMs <= target) index = i;
      else break;
    }
    if (index < 0) return null;
    const key = cycle * this.frames.length + index;
    if (key === this.lastKey) return null;
    this.lastKey = key;
    const frame = this.frames[index]!;
    return { landmarks: frame.landmarks, worldLandmarks: frame.worldLandmarks, index };
  }
}

declare global {
  interface Window {
    __rbDevPose?: DevPoseSource;
  }
}

let playback: DevPosePlayback | null = null;

if (import.meta.env.DEV && typeof window !== 'undefined') {
  playback = new DevPosePlayback();
  window.__rbDevPose = playback;
}

/** 仅供 VisionLoop 使用：DEV 环境下返回回放控制器，其他环境返回 null */
export function getDevPosePlayback(): DevPosePlaybackHandle | null {
  return import.meta.env.DEV ? playback : null;
}
