import type { GloveSide } from './GloveTracker';

export interface GloveTrajectoryInput {
  /** 真实手腕镜像归一化坐标（0..1），未看到为 null */
  wrist: { x: number; y: number } | null;
  /** 虚拟拳套反算回镜像画面坐标（0..1），不可见为 null */
  glove: { x: number; y: number } | null;
}

interface TrailPoint {
  x: number;
  y: number;
  at: number;
}

const TRAIL_MS = 700;
const MAX_TRAIL = 64;
const DPR_CAP = 2;
const GLOVE_SIDES: readonly GloveSide[] = ['left', 'right'];

const COLORS: Record<GloveSide, { wrist: string; glove: string }> = {
  left: { wrist: '#ffd27a', glove: '#f6cc78' },
  right: { wrist: '#ff7a6e', glove: '#ff4b44' },
};

/**
 * 开发模式延迟叠加层：在镜像摄像头预览上同时画出
 * - 真实手腕（实心点 + 轨迹），以及
 * - 虚拟拳套（由当前渲染用拳套位姿反算回画面坐标：滤波 + 预测后的位置）及其轨迹。
 * 两者在同一镜像画面坐标系内对比，轨迹拖后即为滤波/推理迟滞，超前即为预测补偿生效。
 */
export class GloveTrajectoryPainter {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private mirror = true;
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;
  private readonly trails: Record<GloveSide, { wrist: TrailPoint[]; glove: TrailPoint[] }> = {
    left: { wrist: [], glove: [] },
    right: { wrist: [], glove: [] },
  };

  constructor(canvas: HTMLCanvasElement, mirror = true) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mirror = mirror;
  }

  setMirror(mirror: boolean): void {
    this.mirror = mirror;
  }

  clear(): void {
    for (const side of GLOVE_SIDES) {
      this.trails[side].wrist.length = 0;
      this.trails[side].glove.length = 0;
    }
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private syncSize(): boolean {
    const canvas = this.canvas;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w <= 0 || h <= 0) return false;
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    if (w !== this.cssW || h !== this.cssH || dpr !== this.dpr) {
      this.cssW = w;
      this.cssH = h;
      this.dpr = dpr;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    return true;
  }

  private pushTrail(list: TrailPoint[], point: { x: number; y: number } | null, nowMs: number): void {
    if (point) {
      list.push({ x: point.x, y: point.y, at: nowMs });
    }
    while (list.length > 0 && (list.length > MAX_TRAIL || nowMs - (list[0]?.at ?? 0) > TRAIL_MS)) {
      list.shift();
    }
  }

  /**
   * 每帧调用。data 内坐标均为镜像画面归一化坐标（0..1，玩家的左手在左侧）；
   * mirror 为预览是否镜像（非镜像预览时翻转 x）。
   * viewWidth / viewHeight 为摄像头视频像素尺寸，用于按 object-fit: cover 映射到画布。
   */
  update(
    nowMs: number,
    data: Record<GloveSide, GloveTrajectoryInput>,
    viewWidth: number,
    viewHeight: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    for (const side of GLOVE_SIDES) {
      this.pushTrail(this.trails[side].wrist, data[side].wrist, nowMs);
      this.pushTrail(this.trails[side].glove, data[side].glove, nowMs);
    }
    if (!this.syncSize()) return;

    const frameW = this.cssW;
    const frameH = this.cssH;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, frameW, frameH);

    const videoAspect =
      viewWidth > 0 && viewHeight > 0 ? viewWidth / viewHeight : frameW / frameH;
    const frameAspect = frameW / frameH;
    let dispW: number;
    let dispH: number;
    let offX: number;
    let offY: number;
    if (videoAspect > frameAspect) {
      dispH = frameH;
      dispW = frameH * videoAspect;
      offX = (frameW - dispW) * 0.5;
      offY = 0;
    } else {
      dispW = frameW;
      dispH = frameW / videoAspect;
      offX = 0;
      offY = (frameH - dispH) * 0.5;
    }
    const toPx = (p: { x: number; y: number }): { x: number; y: number } => {
      // 输入已是“镜像画面”坐标（玩家的左手在左侧）：镜像预览直接使用，非镜像预览翻转 x
      const nx = this.mirror ? p.x : 1 - p.x;
      return { x: offX + nx * dispW, y: offY + p.y * dispH };
    };

    for (const side of GLOVE_SIDES) {
      const colors = COLORS[side];
      const trail = this.trails[side];
      const wristPx = data[side].wrist ? toPx(data[side].wrist!) : null;
      const glovePx = data[side].glove ? toPx(data[side].glove!) : null;

      // 真实手腕 ↔ 虚拟拳套 连线（长度即当前滞后/超前距离）
      if (wristPx && glovePx) {
        ctx.strokeStyle = 'rgba(134, 215, 232, 0.55)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(wristPx.x, wristPx.y);
        ctx.lineTo(glovePx.x, glovePx.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 轨迹：真实手腕（细） / 虚拟拳套（粗）
      this.drawTrail(ctx, trail.glove, toPx, colors.glove, 6.5, nowMs);
      this.drawTrail(ctx, trail.wrist, toPx, colors.wrist, 3.2, nowMs);

      if (wristPx) {
        ctx.fillStyle = colors.wrist;
        ctx.beginPath();
        ctx.arc(wristPx.x, wristPx.y, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(5, 5, 6, 0.85)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      if (glovePx) {
        ctx.beginPath();
        ctx.arc(glovePx.x, glovePx.y, 9, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(5, 5, 6, 0.35)';
        ctx.fill();
        ctx.strokeStyle = colors.glove;
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.fillStyle = colors.glove;
        ctx.beginPath();
        ctx.arc(glovePx.x, glovePx.y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawTrail(
    ctx: CanvasRenderingContext2D,
    trail: TrailPoint[],
    toPx: (p: { x: number; y: number }) => { x: number; y: number },
    color: string,
    radius: number,
    nowMs: number,
  ): void {
    for (const p of trail) {
      const life = 1 - (nowMs - p.at) / TRAIL_MS;
      if (life <= 0) continue;
      const px = toPx(p);
      ctx.globalAlpha = 0.08 + 0.5 * life;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(px.x, px.y, radius * (0.45 + 0.55 * life), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
