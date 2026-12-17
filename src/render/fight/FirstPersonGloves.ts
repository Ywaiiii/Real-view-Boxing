import type { GameObjects, Scene } from 'phaser';
import type { GloveRuntime } from '../../vision/glove/GloveRuntime';
import {
  createGloveDisplayState,
  resetGloveDisplayState,
  stepGloveDisplay,
  type GloveDisplayState,
} from '../../vision/glove/gloveDisplay';
import { GLOVE_SIDES, type GloveSide } from '../../vision/glove/GloveTracker';
import { SCENE_HEIGHT, SCENE_WIDTH } from './layout';

const BASE_RADIUS = 56;
const TRAIL_LIFE_MS = 130;
const TRAIL_MAX = 10;
const TRAIL_MIN_SPEED = 0.35;
const TRAIL_MIN_DIST = 5;
const DEPTH_GLOVES = 55;

interface TrailPoint {
  x: number;
  y: number;
  scale: number;
  at: number;
}

/**
 * 第一人称拳套层（CAMERA 模式下叠在拳台场景最前层）：
 * - 只读取 GloveRuntime 的最新跟手样本（A 系统），与 ActionRecognizer / 出拳判定完全无关：
 *   真实手腕一动，同侧拳套下一渲染帧就动；识别没有出结果也不影响拳套跟随；
 * - 每帧对左右手独立执行 sample → stepGloveDisplay → noteRendered：
 *   sample 在两次推理之间按最新姿态年龄做有上限的短时外推，noteRendered 记录真实端到端延迟；
 * - 位置/旋转/缩放全部来自拳套平面坐标（x/y 归一化 → 1280×720），深度越大拳套越大越靠前，
 *   左右各自持握方向镜像（拇指朝向画面内侧）；
 * - 只有真实手腕移动时才出现短促拖尾（reduceMotion 时禁用）；静止时 One Euro 滤波已抑制抖动。
 */
export class FirstPersonGloves {
  private readonly gfx: GameObjects.Graphics;
  private readonly runtime: GloveRuntime;
  private readonly reduceMotion: boolean;
  private readonly states: Record<GloveSide, GloveDisplayState>;
  private readonly trails: Record<GloveSide, TrailPoint[]> = { left: [], right: [] };
  private visible = false;
  private lastAt = 0;

  constructor(
    scene: Scene,
    runtime: GloveRuntime,
    options: { reduceMotion?: boolean } = {},
  ) {
    this.runtime = runtime;
    this.reduceMotion = options.reduceMotion ?? false;
    this.gfx = scene.add.graphics();
    this.gfx.setDepth(DEPTH_GLOVES);
    this.states = {
      left: createGloveDisplayState('left'),
      right: createGloveDisplayState('right'),
    };
  }

  /** 对局重开时回到守备位 */
  reset(): void {
    for (const side of GLOVE_SIDES) {
      resetGloveDisplayState(this.states[side], side);
      this.trails[side].length = 0;
    }
    this.lastAt = 0;
    this.gfx.clear();
  }

  destroy(): void {
    this.gfx.destroy();
  }

  /**
   * 每个渲染帧调用。nowMs 必须与 VisionLoop / GloveRuntime 使用同一时钟（performance.now）。
   * active = false 时清空并隐藏；重新激活时从守备位开始。
   */
  update(nowMs: number, active: boolean): void {
    if (!active) {
      if (this.visible) {
        this.visible = false;
        this.lastAt = 0;
        this.gfx.clear();
        for (const side of GLOVE_SIDES) {
          resetGloveDisplayState(this.states[side], side);
          this.trails[side].length = 0;
        }
      }
      return;
    }
    const dt = this.lastAt > 0 ? Math.min(Math.max(nowMs - this.lastAt, 0), 100) : 16;
    this.lastAt = nowMs;
    this.visible = true;

    for (const side of GLOVE_SIDES) {
      // sample 返回内部复用对象：只在本轮同步读取，避免跨帧持有
      const sample = this.runtime.sample(side, nowMs);
      const speed = Math.hypot(sample.vx, sample.vy);
      const state = this.states[side];
      stepGloveDisplay(state, side, sample, dt);
      if (!this.reduceMotion && state.tracking && speed >= TRAIL_MIN_SPEED) {
        this.pushTrail(side, state.x * SCENE_WIDTH, state.y * SCENE_HEIGHT, state.scale, nowMs);
      }
      this.pruneTrail(side, nowMs);
    }
    this.runtime.noteRendered(nowMs);
    this.render(nowMs);
  }

  private pushTrail(side: GloveSide, x: number, y: number, scale: number, nowMs: number): void {
    const trail = this.trails[side];
    const last = trail[trail.length - 1];
    if (last && Math.hypot(last.x - x, last.y - y) < TRAIL_MIN_DIST) return;
    trail.push({ x, y, scale, at: nowMs });
    if (trail.length > TRAIL_MAX) trail.shift();
  }

  private pruneTrail(side: GloveSide, nowMs: number): void {
    const trail = this.trails[side];
    while (trail.length > 0 && nowMs - trail[0]!.at > TRAIL_LIFE_MS) trail.shift();
  }

  private render(nowMs: number): void {
    const g = this.gfx;
    g.clear();
    // 深度小的先画，靠前的拳套压在上面
    const order: GloveSide[] =
      this.states.left.depth <= this.states.right.depth ? ['left', 'right'] : ['right', 'left'];
    for (const side of order) {
      const state = this.states[side];
      const px = state.x * SCENE_WIDTH;
      const py = state.y * SCENE_HEIGHT;
      if (!this.reduceMotion) {
        const trail = this.trails[side];
        for (const p of trail) {
          const life = 1 - (nowMs - p.at) / TRAIL_LIFE_MS;
          if (life <= 0) continue;
          g.fillStyle(0xff4b44, 0.15 * life);
          g.fillCircle(p.x, p.y, BASE_RADIUS * 0.82 * p.scale * (0.6 + 0.4 * life));
          g.fillStyle(0xffb6ae, 0.1 * life);
          g.fillCircle(p.x, p.y, BASE_RADIUS * 0.4 * p.scale * (0.6 + 0.4 * life));
        }
      }
      this.drawGlove(side, px, py, state.rotation, state.scale, state.depth);
    }
  }

  private drawGlove(
    side: GloveSide,
    px: number,
    py: number,
    rotation: number,
    scale: number,
    depth: number,
  ): void {
    const g = this.gfx;
    const R = BASE_RADIUS;
    const thumb = side === 'left' ? 1 : -1;
    g.save();
    g.translateCanvas(px, py);
    g.rotateCanvas(rotation);
    g.scaleCanvas(scale, scale);

    // 前臂（从画面下缘伸入）
    g.fillStyle(0xd99a6c, 1);
    g.beginPath();
    g.moveTo(-R * 0.6, R * 0.62);
    g.lineTo(R * 0.6, R * 0.62);
    g.lineTo(R * 1.0, R * 4.4);
    g.lineTo(-R * 1.0, R * 4.4);
    g.closePath();
    g.fillPath();
    g.fillStyle(0xb57550, 0.5);
    g.beginPath();
    g.moveTo(R * 0.18, R * 0.62);
    g.lineTo(R * 0.6, R * 0.62);
    g.lineTo(R * 1.0, R * 4.4);
    g.lineTo(R * 0.42, R * 4.4);
    g.closePath();
    g.fillPath();

    // 腕部缠带
    g.fillStyle(0xf4f2ed, 1);
    g.fillRoundedRect(-R * 0.74, R * 0.42, R * 1.48, R * 0.62, R * 0.22);
    g.fillStyle(0xc9ccd2, 0.7);
    g.fillRoundedRect(-R * 0.74, R * 0.86, R * 1.48, R * 0.18, R * 0.09);
    g.lineStyle(2, 0xa3a19b, 0.55);
    g.lineBetween(-R * 0.6, R * 0.62, R * 0.6, R * 0.62);
    g.lineBetween(-R * 0.64, R * 0.75, R * 0.64, R * 0.75);

    // 拳套主体
    g.fillStyle(0xb01d1e, 1);
    g.fillEllipse(0, R * 0.02, R * 2.12, R * 2.2);
    g.fillStyle(0xff4b44, 1);
    g.fillEllipse(-R * 0.06, -R * 0.14, R * 1.86, R * 1.92);
    // 拇指（始终朝向画面内侧）
    g.fillStyle(0xff4b44, 1);
    g.fillEllipse(thumb * R * 0.86, -R * 0.02, R * 0.72, R * 1.02);
    g.fillStyle(0xb01d1e, 0.6);
    g.fillEllipse(thumb * R * 0.95, R * 0.2, R * 0.42, R * 0.55);
    // 高光
    g.fillStyle(0xffb6ae, 0.85);
    g.fillEllipse(-R * 0.34, -R * 0.5, R * 0.92, R * 0.5);
    g.fillStyle(0xffffff, 0.22);
    g.fillEllipse(-R * 0.42, -R * 0.56, R * 0.42, R * 0.22);
    // 指节槽
    g.lineStyle(R * 0.075, 0xb01d1e, 0.85);
    g.beginPath();
    g.arc(0, -R * 0.1, R * 0.68, Math.PI * 1.1, Math.PI * 1.9, false);
    g.strokePath();
    // 深度提示：越向前出拳拳套边缘越亮
    if (depth > 0.5) {
      g.lineStyle(R * 0.06, 0xffb6ae, (depth - 0.5) * 0.5);
      g.strokeEllipse(-R * 0.06, -R * 0.14, R * 1.86, R * 1.92);
    }
    g.restore();
  }
}
