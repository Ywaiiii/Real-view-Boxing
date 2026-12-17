import type { GameObjects, Scene } from 'phaser';
import type { GameEvent } from '../../game/core/types';
import type { Vec2 } from './layout';

type EffectAnchors = Record<'player' | 'opponent', Vec2>;

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: number;
}

interface Ring {
  x: number;
  y: number;
  r0: number;
  r1: number;
  life: number;
  delay: number;
  maxLife: number;
  color: number;
  width: number;
  alpha: number;
}

interface FlashStar {
  x: number;
  y: number;
  size: number;
  rot: number;
  life: number;
  maxLife: number;
  color: number;
}

interface FloatText {
  node: GameObjects.Text;
  life: number;
  maxLife: number;
  vy: number;
}

const DISPLAY_FONT = 'Anton, Impact, "Arial Black", sans-serif';
const CONDENSED_FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';
const COMBO_X = 214;
const COMBO_Y = 204;
const COMBO_SUB_Y = 256;
const COMBO_SLAM_SEC = 0.32;
const COMBO_FADE_SEC = 0.22;

function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/** 命中火花、冲击波、连击呼号、飘字与震屏；reduceMotion 时完全静默 */
export class FightEffects {
  private readonly scene: Scene;
  private readonly gfx: GameObjects.Graphics;
  private readonly reduceMotion: boolean;
  private particles: Particle[] = [];
  private rings: Ring[] = [];
  private stars: FlashStar[] = [];
  private texts: FloatText[] = [];

  private readonly comboNode: GameObjects.Text;
  private readonly comboSub: GameObjects.Text;
  private comboHits = 0;
  private comboSlam = 1;
  private comboAlpha = 0;
  private comboFading = false;

  constructor(scene: Scene, reduceMotion: boolean) {
    this.scene = scene;
    this.reduceMotion = reduceMotion;
    this.gfx = scene.add.graphics().setDepth(30);
    this.comboNode = scene.add
      .text(COMBO_X, COMBO_Y, '', {
        fontFamily: DISPLAY_FONT,
        fontSize: '86px',
        color: '#f4f2ed',
        stroke: '#050506',
        strokeThickness: 14,
        align: 'center',
      })
      .setOrigin(0.5)
      .setDepth(50)
      .setAlpha(0);
    this.comboSub = scene.add
      .text(COMBO_X, COMBO_SUB_Y, '', {
        fontFamily: CONDENSED_FONT,
        fontStyle: 'bold',
        fontSize: '30px',
        color: '#d9a441',
        stroke: '#050506',
        strokeThickness: 8,
        align: 'center',
      })
      .setOrigin(0.5)
      .setDepth(50)
      .setAlpha(0);
  }

  /** 连击呼号：命中数变化时重播砸入动画；连击中断后淡出 */
  setCombo(hits: number, mult: number): void {
    if (this.reduceMotion) return;
    const active = hits >= 2;
    if (active) {
      if (hits !== this.comboHits) {
        this.comboHits = hits;
        this.comboSlam = 0;
        this.comboFading = false;
        this.comboAlpha = 1;
        this.comboNode.setText(`COMBO ×${hits}`);
        this.comboNode.setColor(hits >= 5 ? '#ff5a52' : hits >= 3 ? '#ffd166' : '#f4f2ed');
        this.comboSub.setText(`+${Math.round((mult - 1) * 100)}% DMG`);
      }
    } else if (this.comboHits > 0) {
      this.comboHits = 0;
      this.comboFading = true;
    }
  }

  handleEvent(event: GameEvent, anchors: EffectAnchors): void {
    if (this.reduceMotion) return;

    switch (event.type) {
      case 'hit': {
        const pos = anchors[event.target];
        const dir = event.target === 'opponent' ? 1 : -1;
        const counter = event.counter;
        const hook = event.kind === 'hook';
        const color = counter ? 0xffd166 : event.by === 'player' ? 0xfff0d4 : 0xff8f85;
        const hx = pos.x + dir * 16;
        const hy = pos.y + 10;
        this.burst(hx, hy, dir, counter ? 24 : hook ? 20 : 16, color, hook ? 38 : 34);
        this.flashStar(
          hx,
          hy,
          counter ? 84 : hook ? 72 : 62,
          counter ? 0xffd166 : 0xfff6e2,
          counter ? 0.2 : hook ? 0.17 : 0.15,
        );
        this.ring(hx, hy, 16, counter ? 104 : hook ? 94 : 86, 0.28, counter ? 0xd9a441 : 0xf4f2ed, counter ? 6 : 4.5);
        this.ring(
          hx,
          hy,
          10,
          counter ? 128 : 108,
          counter ? 0.36 : 0.32,
          counter ? 0xffd166 : 0xfff6e8,
          2.5,
          0.42,
          0.055,
        );
        const damage = Math.round(event.damage);
        if (event.by === 'player') {
          if (damage > 0) {
            this.floatText(
              pos.x + dir * 4,
              pos.y - 132,
              `${damage}`,
              counter ? '#ffd166' : '#fff3d6',
              counter ? 44 : 36,
            );
          }
          if (event.scoreGain > 0) {
            const bonus = counter
              ? `COUNTER +${event.scoreGain}`
              : event.comboHits >= 2
                ? `COMBO ×${event.comboHits} +${event.scoreGain}`
                : `+${event.scoreGain}`;
            this.floatText(
              pos.x + dir * 4,
              pos.y - 92,
              bonus,
              counter ? '#ffd166' : event.comboHits >= 2 ? '#ffd166' : '#f4f2ed',
              counter ? 28 : 26,
            );
          }
        } else {
          this.floatText(
            pos.x + dir * 4,
            pos.y - 132,
            `-${damage}`,
            '#ff9b91',
            event.lethal ? 44 : 34,
          );
        }
        this.shake(counter || event.lethal ? 0.008 : hook ? 0.006 : 0.004, counter ? 130 : 90);
        break;
      }
      case 'block': {
        const pos = anchors[event.target];
        const dir = event.target === 'opponent' ? 1 : -1;
        const blockedByPlayer = event.by !== 'player';
        const color = blockedByPlayer ? 0x9fe8ff : 0xd8dce2;
        const full = event.guard === 'full';
        const bx = pos.x + dir * 16;
        const by = pos.y + 8;
        this.burst(bx, by, dir, full ? 12 : 8, color, 24);
        this.flashStar(bx, by, full ? 46 : 34, color, 0.13);
        this.ring(bx, by, 14, full ? 76 : 60, 0.24, color, 3.5);
        this.ring(bx, by, 8, full ? 96 : 78, 0.3, color, 2, 0.3, 0.05);
        const blockLabel = blockedByPlayer ? (full ? 'BLOCK' : 'HALF BLOCK') : 'BLOCKED';
        const blockBonus = blockedByPlayer && !event.guardBroken && event.scoreGain > 0 ? ` +${event.scoreGain}` : '';
        this.floatText(
          pos.x + dir * 4,
          pos.y - 126,
          `${blockLabel}${blockBonus}`,
          blockedByPlayer ? '#a8ecff' : '#cfd3d9',
          blockedByPlayer ? 32 : 26,
        );
        this.shake(0.0028, 70);
        break;
      }
      case 'guardBreak': {
        const pos = anchors[event.target];
        const dir = event.target === 'opponent' ? 1 : -1;
        this.burst(pos.x, pos.y, dir, 26, 0xd9a441, 38);
        this.flashStar(pos.x, pos.y + 4, 70, 0xffd166, 0.18);
        this.ring(pos.x, pos.y + 6, 20, 128, 0.36, 0xd9a441, 6);
        this.ring(pos.x, pos.y + 6, 12, 158, 0.44, 0xffd166, 3, 0.5, 0.06);
        this.floatText(pos.x, pos.y - 138, 'GUARD BREAK!', '#ffd166', 40);
        this.shake(0.009, 180);
        break;
      }
      case 'dodge': {
        const pos = anchors[event.by];
        this.ring(pos.x, pos.y + 24, 62, 128, 0.3, 0x86e8ff, 3);
        this.ring(pos.x, pos.y + 24, 54, 104, 0.26, 0x9fe8ff, 1.6, 0.5, 0.05);
        this.burst(pos.x, pos.y + 40, event.by === 'player' ? -1 : 1, 8, 0x86e8ff, 18);
        const dodgeLabel = event.by === 'player' && event.scoreGain > 0 ? `DODGE +${event.scoreGain}` : 'DODGE';
        this.floatText(pos.x, pos.y - 130, dodgeLabel, '#9fe8ff', 32);
        break;
      }
      case 'ko': {
        const pos = event.loser ? anchors[event.loser] : { x: 640, y: 380 };
        const dir = event.loser === 'opponent' ? 1 : -1;
        this.burst(pos.x, pos.y, dir, 36, 0xff6a5c, 46);
        this.burst(pos.x, pos.y, -dir, 20, 0xd9a441, 32);
        this.flashStar(pos.x, pos.y, 118, 0xfff2d8, 0.3);
        this.ring(pos.x, pos.y + 10, 24, 196, 0.5, 0xff6a5c, 8);
        this.ring(pos.x, pos.y + 10, 16, 248, 0.62, 0xffd166, 4, 0.55, 0.08);
        this.floatText(640, 280, 'K.O.', '#ff5145', 108);
        this.shake(0.016, 340);
        break;
      }
      case 'timeUp': {
        this.floatText(640, 268, 'TIME UP', '#f4f2ed', 60);
        break;
      }
      default:
        break;
    }
  }

  update(dtSec: number): void {
    this.updateCombo(dtSec);
    if (dtSec <= 0) return;

    this.gfx.clear();

    for (let i = this.stars.length - 1; i >= 0; i -= 1) {
      const s = this.stars[i];
      if (!s) continue;
      s.life += dtSec;
      if (s.life >= s.maxLife) {
        this.stars.splice(i, 1);
        continue;
      }
      const k = s.life / s.maxLife;
      const alpha = 1 - k * k;
      const reach = s.size * (0.55 + 0.55 * easeOutCubic(k));
      const waist = s.size * 0.13 * (1 - k * 0.5);
      for (let n = 0; n < 4; n += 1) {
        const angle = s.rot + (n * Math.PI) / 2;
        const long = n % 2 === 0 ? reach : reach * 0.62;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const px = -sin;
        const py = cos;
        this.gfx.fillStyle(s.color, alpha);
        this.gfx.fillTriangle(
          s.x + cos * long,
          s.y + sin * long,
          s.x + px * waist,
          s.y + py * waist,
          s.x - px * waist,
          s.y - py * waist,
        );
      }
      this.gfx.fillStyle(0xffffff, alpha * 0.9);
      this.gfx.fillCircle(s.x, s.y, s.size * 0.2 * (1 - k * 0.6));
    }

    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      if (!p) continue;
      p.life += dtSec;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      p.vy += 280 * dtSec;
      p.vx *= Math.pow(0.14, dtSec);
      const k = p.life / p.maxLife;
      this.gfx.fillStyle(p.color, 1 - k * k);
      this.gfx.fillCircle(p.x, p.y, p.size * (1 - k * 0.6));
    }

    for (let i = this.rings.length - 1; i >= 0; i -= 1) {
      const r = this.rings[i];
      if (!r) continue;
      if (r.delay > 0) {
        r.delay -= dtSec;
        continue;
      }
      r.life += dtSec;
      if (r.life >= r.maxLife) {
        this.rings.splice(i, 1);
        continue;
      }
      const k = r.life / r.maxLife;
      const eased = 1 - Math.pow(1 - k, 3);
      const fade = Math.pow(1 - k, 1.4);
      this.gfx.lineStyle(r.width * (1 - k * 0.55), r.color, fade * r.alpha);
      this.gfx.strokeCircle(r.x, r.y, lerp(r.r0, r.r1, eased));
    }

    for (let i = this.texts.length - 1; i >= 0; i -= 1) {
      const t = this.texts[i];
      if (!t) continue;
      t.life += dtSec;
      if (t.life >= t.maxLife) {
        t.node.destroy();
        this.texts.splice(i, 1);
        continue;
      }
      const k = t.life / t.maxLife;
      t.node.y += t.vy * dtSec;
      t.node.setAlpha(1 - k * k);
      const pop = Math.min(1, k * 7);
      t.node.setScale(0.72 + 0.28 * pop + 0.06 * Math.sin(k * Math.PI));
    }
  }

  clear(): void {
    this.particles = [];
    this.rings = [];
    this.stars = [];
    for (const t of this.texts) t.node.destroy();
    this.texts = [];
    this.gfx.clear();
    this.comboHits = 0;
    this.comboSlam = 1;
    this.comboAlpha = 0;
    this.comboFading = false;
    this.comboNode.setAlpha(0).setScale(1).setRotation(0);
    this.comboSub.setAlpha(0).setScale(1).setRotation(0);
  }

  destroy(): void {
    this.clear();
    this.gfx.destroy();
    this.comboNode.destroy();
    this.comboSub.destroy();
  }

  private updateCombo(dtSec: number): void {
    if (this.comboAlpha <= 0) return;
    if (dtSec > 0) {
      if (this.comboSlam < 1) this.comboSlam = Math.min(1, this.comboSlam + dtSec / COMBO_SLAM_SEC);
      if (this.comboFading) {
        this.comboAlpha = Math.max(0, this.comboAlpha - dtSec / COMBO_FADE_SEC);
      }
    }

    let scale: number;
    let rotation: number;
    const p = this.comboSlam;
    if (p < 0.45) {
      const k = easeOutCubic(p / 0.45);
      scale = lerp(2.35, 0.9, k);
      rotation = lerp(-0.16, 0.03, k);
    } else if (p < 0.72) {
      const k = (p - 0.45) / 0.27;
      scale = lerp(0.9, 1.07, k);
      rotation = lerp(0.03, -0.015, k);
    } else {
      const k = (p - 0.72) / 0.28;
      scale = lerp(1.07, 1, k);
      rotation = lerp(-0.015, 0, k);
    }

    this.comboNode.setAlpha(this.comboAlpha).setScale(scale).setRotation(rotation);
    this.comboSub
      .setAlpha(this.comboAlpha * 0.95)
      .setScale(Math.min(1, 0.85 + scale * 0.15))
      .setRotation(rotation * 0.5);
  }

  private burst(x: number, y: number, dir: number, count: number, color: number, speed: number): void {
    if (this.particles.length > 240) return;
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.random() - 0.5) * Math.PI * 1.2;
      const v = speed * (0.35 + Math.random() * 0.85);
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * v + dir * speed * 0.55,
        vy: Math.sin(angle) * v - speed * 0.22,
        life: 0,
        maxLife: 0.28 + Math.random() * 0.32,
        size: 2.5 + Math.random() * 4.5,
        color: Math.random() < 0.3 ? 0xfff6e8 : color,
      });
    }
  }

  private flashStar(x: number, y: number, size: number, color: number, maxLife: number): void {
    this.stars.push({
      x,
      y,
      size,
      rot: (Math.random() - 0.5) * 0.5,
      life: 0,
      maxLife,
      color,
    });
  }

  private ring(
    x: number,
    y: number,
    r0: number,
    r1: number,
    maxLife: number,
    color: number,
    width: number,
    alpha = 1,
    delay = 0,
  ): void {
    this.rings.push({ x, y, r0, r1, life: 0, delay, maxLife, color, width, alpha });
  }

  private floatText(x: number, y: number, text: string, color: string, size: number): void {
    const node = this.scene.add
      .text(x, y, text, {
        fontFamily: DISPLAY_FONT,
        fontSize: `${size}px`,
        color,
        stroke: '#050506',
        strokeThickness: Math.max(4, Math.round(size * 0.16)),
      })
      .setOrigin(0.5)
      .setDepth(52);
    this.texts.push({ node, life: 0, maxLife: 0.9, vy: -56 });
  }

  private shake(intensity: number, durationMs: number): void {
    this.scene.cameras.main.shake(durationMs, intensity);
  }
}
