import { clamp01 } from './filters';
import { LM, SKELETON_BONES, SKELETON_POINTS, type BoneGroup } from './skeleton';
import type { PosePoint } from './types';

interface BoneStyle {
  color: string;
  width: number;
}

const BONE_STYLES: Record<BoneGroup, BoneStyle> = {
  face: { color: 'rgba(244, 238, 226, 0.55)', width: 1.5 },
  torso: { color: 'rgba(134, 215, 232, 0.72)', width: 2.4 },
  leftArm: { color: '#f2b33d', width: 3 },
  rightArm: { color: '#ff5a4d', width: 3 },
  leftLeg: { color: 'rgba(244, 238, 226, 0.34)', width: 2 },
  rightLeg: { color: 'rgba(244, 238, 226, 0.34)', width: 2 },
};

const LEFT_WRIST_COLOR = '#ffd27a';
const RIGHT_WRIST_COLOR = '#ff7a6e';
const JOINT_COLOR = 'rgba(244, 238, 226, 0.92)';
const MIN_BONE_VISIBILITY = 0.25;
const MIN_JOINT_VISIBILITY = 0.3;
const DPR_CAP = 2;

/**
 * 在摄像头预览上方绘制人体骨骼关键点。
 * - 输入为未镜像的原始关键点坐标，叠加层自行按预览的 object-fit: cover 方式映射并镜像，
 *   与 <video> 的 CSS scaleX(-1) 保持像素级对齐。
 * - 坐标投影使用预分配 TypedArray，不产生逐帧对象分配。
 */
export class SkeletonOverlay {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private mirror = true;
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;
  private readonly sx = new Float32Array(SKELETON_POINTS);
  private readonly sy = new Float32Array(SKELETON_POINTS);
  private readonly sv = new Float32Array(SKELETON_POINTS);

  constructor(canvas: HTMLCanvasElement, mirror = true) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mirror = mirror;
  }

  setMirror(mirror: boolean): void {
    this.mirror = mirror;
  }

  /** 清空画面（摄像头关闭或识别停止时调用） */
  clear(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.canvas.dataset.points = '0';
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

  draw(
    landmarks: readonly PosePoint[] | null,
    videoWidth = 0,
    videoHeight = 0,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.syncSize()) return;

    const frameW = this.cssW;
    const frameH = this.cssH;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, frameW, frameH);

    if (!landmarks || landmarks.length < SKELETON_POINTS) {
      this.canvas.dataset.points = '0';
      return;
    }

    // 与 <video> 的 object-fit: cover 对齐
    const videoAspect =
      videoWidth > 0 && videoHeight > 0 ? videoWidth / videoHeight : frameW / frameH;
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

    const sx = this.sx;
    const sy = this.sy;
    const sv = this.sv;
    let visiblePoints = 0;
    for (let i = 0; i < SKELETON_POINTS; i += 1) {
      const point = landmarks[i];
      if (!point) {
        sv[i] = 0;
        sx[i] = 0;
        sy[i] = 0;
        continue;
      }
      const vis = clamp01(point.visibility ?? 1);
      const nx = this.mirror ? 1 - point.x : point.x;
      sx[i] = offX + nx * dispW;
      sy[i] = offY + point.y * dispH;
      sv[i] = vis;
      if (vis >= MIN_BONE_VISIBILITY) visiblePoints += 1;
    }
    this.canvas.dataset.points = String(visiblePoints);
    if (visiblePoints === 0) return;

    // 背景压暗带：让高亮骨骼在杂乱画面里仍清晰
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1) 骨骼连线（先弱后强，避免手部高亮被躯干遮挡）
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 0; i < SKELETON_BONES.length; i += 1) {
        const bone = SKELETON_BONES[i]!;
        const strong = bone.group === 'leftArm' || bone.group === 'rightArm' || bone.group === 'torso';
        if ((pass === 0) === strong) continue;
        const aVis = sv[bone.from] ?? 0;
        const bVis = sv[bone.to] ?? 0;
        const vis = Math.min(aVis, bVis);
        if (vis < MIN_BONE_VISIBILITY) continue;
        const style = BONE_STYLES[bone.group];
        const ax = sx[bone.from] ?? 0;
        const ay = sy[bone.from] ?? 0;
        const bx = sx[bone.to] ?? 0;
        const by = sy[bone.to] ?? 0;
        // 深色描边提升对比度
        ctx.globalAlpha = 0.45 * Math.min(1, vis + 0.2);
        ctx.strokeStyle = 'rgba(7, 6, 10, 0.9)';
        ctx.lineWidth = style.width + 2.6;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.globalAlpha = Math.min(1, 0.3 + vis * 0.75);
        ctx.strokeStyle = style.color;
        ctx.lineWidth = style.width;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
    }

    // 2) 关节圆点
    for (let i = 0; i < SKELETON_POINTS; i += 1) {
      const vis = sv[i] ?? 0;
      if (vis < MIN_JOINT_VISIBILITY) continue;
      const x = sx[i] ?? 0;
      const y = sy[i] ?? 0;
      const isWrist = i === LM.L_WRIST || i === LM.R_WRIST;
      if (isWrist) continue; // 手腕在后面单独高亮
      const major =
        i === LM.L_SHOULDER ||
        i === LM.R_SHOULDER ||
        i === LM.L_ELBOW ||
        i === LM.R_ELBOW ||
        i === LM.L_HIP ||
        i === LM.R_HIP;
      ctx.globalAlpha = Math.min(1, 0.35 + vis * 0.7);
      ctx.fillStyle = JOINT_COLOR;
      ctx.beginPath();
      ctx.arc(x, y, major ? 3.1 : 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3) 左右手腕高亮 + 标签（画面左右与镜像一致）
    this.drawWrist(ctx, LM.L_WRIST, LEFT_WRIST_COLOR, 'L');
    this.drawWrist(ctx, LM.R_WRIST, RIGHT_WRIST_COLOR, 'R');

    ctx.globalAlpha = 1;
  }

  private drawWrist(
    ctx: CanvasRenderingContext2D,
    index: number,
    color: string,
    label: string,
  ): void {
    const vis = this.sv[index] ?? 0;
    if (vis < MIN_JOINT_VISIBILITY) return;
    const x = this.sx[index] ?? 0;
    const y = this.sy[index] ?? 0;
    ctx.globalAlpha = Math.min(1, 0.35 + vis * 0.7);

    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 8.5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(7, 6, 10, 0.78)';
    ctx.beginPath();
    ctx.arc(x, y, 6.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 3.4, 0, Math.PI * 2);
    ctx.fill();

    const labelX = x + 14;
    const labelY = y - 18;
    ctx.globalAlpha = Math.min(1, 0.5 + vis * 0.5);
    ctx.fillStyle = 'rgba(7, 6, 10, 0.82)';
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(labelX - 8, labelY - 9, 22, 15, 4);
    else ctx.rect(labelX - 8, labelY - 9, 22, 15);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.font = '700 10px "Inter", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, labelX + 3, labelY - 1);
  }
}
