import type { GameObjects, Scene } from 'phaser';
import type { FighterSnapshot, TrainingModeData } from '../../game/core/types';
import { FLOOR_Y, OPPONENT_X } from './layout';

const PIVOT_Y = 30;
/** 袋体在容器局部坐标中的范围（吊点向下延伸） */
const BAG_TOP = 150;
const BAG_HEIGHT = FLOOR_Y - 34 - (PIVOT_Y + BAG_TOP);
const BAG_HALF_W = 76;

const LEATHER = 0x4a1a16;
const LEATHER_DARK = 0x2a0f0d;
const LEATHER_HI = 0xff8a6a;
const TAPE = 0xd9a441;

/**
 * 重型沙袋：吊在顶部横梁上的程序化沙袋，只读取对手快照与沙袋模式数据。
 * - 干净命中（lastQuality === 'clean'）触发一次带动画的摆动回弹，摆幅随回弹数据衰减；
 * - 擦碰只闪白并轻微晃动，不重置正在进行的摆动。
 */
export class BagRig {
  private readonly container: GameObjects.Container;
  private readonly gfx: GameObjects.Graphics;
  private readonly label: GameObjects.Text;

  private swingElapsed = 0;
  private swingDuration = 0;
  private swingAmplitude = 0;
  private swingDir = 1;
  private flash = 0;
  private prevHitFlash = 0;

  constructor(scene: Scene) {
    this.container = scene.add.container(OPPONENT_X, PIVOT_Y).setDepth(20);
    this.gfx = scene.add.graphics();
    this.container.add(this.gfx);
    this.label = scene.add
      .text(0, BAG_TOP + BAG_HEIGHT * 0.44, 'HEAVY BAG', {
        fontFamily: 'Anton, Impact, "Arial Black", sans-serif',
        fontSize: '26px',
        color: '#f2d9b4',
        stroke: '#1a0908',
        strokeThickness: 5,
      })
      .setOrigin(0.5)
      .setAlpha(0.72);
    this.container.add(this.label);
    this.draw();
  }

  reset(): void {
    this.swingElapsed = 0;
    this.swingDuration = 0;
    this.swingAmplitude = 0;
    this.flash = 0;
    this.prevHitFlash = 0;
    this.container.rotation = 0;
    this.draw();
  }

  update(
    fighter: FighterSnapshot,
    training: TrainingModeData | null,
    dtMs: number,
    _time: number,
    reduceMotion: boolean,
  ): void {
    const dtSec = Math.max(0, dtMs) / 1000;

    // 命中瞬间：hitFlash 上升沿触发闪白；干净命中额外触发摆动
    if (fighter.hitFlash > this.prevHitFlash + 0.001) {
      this.flash = Math.min(1, Math.max(this.flash, fighter.hitFlash));
      if (!reduceMotion) {
        const quality = training?.lastQuality ?? 'clean';
        const reboundMs = training?.bagReboundMs ?? 330;
        if (quality === 'clean') {
          this.swingElapsed = 0;
          this.swingDuration = Math.max(0.55, (reboundMs / 1000) * 2.1);
          this.swingAmplitude = 0.2;
          this.swingDir = this.swingDir === 1 ? -1 : 1;
        } else if (this.swingElapsed >= this.swingDuration) {
          // 擦碰：回摆已结束时只给一次很轻的晃动
          this.swingElapsed = 0;
          this.swingDuration = 0.32;
          this.swingAmplitude = 0.045;
        }
      }
    }
    this.prevHitFlash = fighter.hitFlash;
    this.flash = Math.max(0, this.flash - dtSec * 5.2);

    let angle = 0;
    if (this.swingAmplitude > 0 && this.swingDuration > 0) {
      if (dtSec > 0) this.swingElapsed += dtSec;
      if (this.swingElapsed >= this.swingDuration) {
        this.swingAmplitude = 0;
        this.swingElapsed = 0;
      } else {
        const p = this.swingElapsed / this.swingDuration;
        const env = Math.exp(-3.6 * p) * (1 - p);
        angle = this.swingDir * this.swingAmplitude * Math.sin(p * Math.PI * 3.2) * env * 2.2;
      }
    }
    this.container.rotation = angle;
    this.container.y = PIVOT_Y + Math.sin(this.swingElapsed * 18) * this.swingAmplitude * 10;
    this.draw();
  }

  private draw(): void {
    const g = this.gfx;
    const flash = this.flash;
    g.clear();

    // 顶部横梁与挂钩
    g.fillStyle(0x16171c, 1);
    g.fillRoundedRect(-150, 0, 300, 14, 6);
    g.fillStyle(0x2c2e36, 1);
    g.fillRoundedRect(-22, 8, 44, 18, 6);
    g.fillStyle(0xd9a441, 0.9);
    g.fillCircle(0, 24, 6);
    g.lineStyle(2, 0x1a1b20, 0.9);
    g.strokeCircle(0, 24, 6);

    // 吊链：环形链节 + 高光
    for (let y = 32; y < BAG_TOP - 6; y += 13) {
      g.lineStyle(3.5, 0x1c1d22, 1);
      g.strokeEllipse(0, y, 11, 15);
      g.lineStyle(1.4, 0x9aa0ab, 0.75);
      g.strokeEllipse(-1, y - 1, 7, 10);
    }

    // 顶部提环与上盖
    g.fillStyle(LEATHER_DARK, 1);
    g.fillRoundedRect(-58, BAG_TOP - 10, 116, 26, 11);
    g.fillStyle(0x000000, 0.25);
    g.fillRect(-58, BAG_TOP + 12, 116, 4);

    // 袋体
    g.fillStyle(LEATHER, 1);
    g.fillRoundedRect(-BAG_HALF_W, BAG_TOP, BAG_HALF_W * 2, BAG_HEIGHT, 26);
    // 右侧暗部
    g.fillStyle(0x000000, 0.26);
    g.fillRoundedRect(22, BAG_TOP + 6, BAG_HALF_W - 30, BAG_HEIGHT - 12, 22);
    // 左侧皮革高光
    g.fillStyle(LEATHER_HI, 0.15);
    g.fillRoundedRect(-BAG_HALF_W + 10, BAG_TOP + 12, 22, BAG_HEIGHT - 24, 11);
    // 竖向接缝
    g.lineStyle(2, 0x000000, 0.28);
    g.lineBetween(-26, BAG_TOP + 10, -26, BAG_TOP + BAG_HEIGHT - 10);
    g.lineBetween(30, BAG_TOP + 10, 30, BAG_TOP + BAG_HEIGHT - 10);

    // 上下胶带与加强带
    g.fillStyle(TAPE, 0.82);
    g.fillRect(-BAG_HALF_W, BAG_TOP + 46, BAG_HALF_W * 2, 18);
    g.fillRect(-BAG_HALF_W, BAG_TOP + BAG_HEIGHT - 74, BAG_HALF_W * 2, 18);
    g.fillStyle(0x000000, 0.22);
    g.fillRect(-BAG_HALF_W, BAG_TOP + 60, BAG_HALF_W * 2, 4);
    g.fillRect(-BAG_HALF_W, BAG_TOP + BAG_HEIGHT - 60, BAG_HALF_W * 2, 4);
    g.fillStyle(0xffe6b0, 0.35);
    g.fillRect(-BAG_HALF_W, BAG_TOP + 46, BAG_HALF_W * 2, 3);
    g.fillRect(-BAG_HALF_W, BAG_TOP + BAG_HEIGHT - 74, BAG_HALF_W * 2, 3);

    // 底部收口
    g.fillStyle(LEATHER_DARK, 1);
    g.fillRoundedRect(-58, BAG_TOP + BAG_HEIGHT - 16, 116, 24, 10);

    // 受击闪白
    if (flash > 0.01) {
      g.fillStyle(0xfff2d8, flash * 0.52);
      g.fillRoundedRect(-BAG_HALF_W, BAG_TOP, BAG_HALF_W * 2, BAG_HEIGHT, 26);
      g.fillStyle(0xfff2d8, flash * 0.3);
      g.fillRoundedRect(-150, 0, 300, 14, 6);
    }
  }
}
