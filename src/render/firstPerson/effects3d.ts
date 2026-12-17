import * as THREE from 'three';
import type { GameEvent } from '../../game/core/types';
import { easeOutCubic, lerp } from './helpers3d';
import { CAMERA_FOV } from './layout3d';
import {
  CONDENSED_FONT,
  createGlowTexture,
  createRingTexture,
  createStarTexture,
  drawTextCanvas,
  toTexture,
} from './textures3d';

const DESIGN_W = 1280;
const DESIGN_H = 720;
const DESIGN_ASPECT = DESIGN_W / DESIGN_H;
const TAN_HALF = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));
/** 设计像素（1280×720 参考画布）在相机空间 z=-1 平面上的世界尺寸 */
const PX_SCALE = (2 * TAN_HALF) / DESIGN_H;

const COMBO_X = 214;
const COMBO_Y = 204;
const COMBO_SUB_Y = 256;
const COMBO_SLAM_SEC = 0.32;
const COMBO_FADE_SEC = 0.22;

/** 命中/格挡等特效的取点：世界坐标（由场景每帧更新） */
export interface EffectAnchors3D {
  player: THREE.Vector3;
  opponent: THREE.Vector3;
}

export interface ShakeSample {
  x: number;
  y: number;
  roll: number;
}

interface Px {
  x: number;
  y: number;
}

interface Particle {
  sprite: THREE.Sprite;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
}

interface RingFx {
  sprite: THREE.Sprite;
  x: number;
  y: number;
  r0: number;
  r1: number;
  life: number;
  delay: number;
  maxLife: number;
  alpha: number;
}

interface StarFx {
  sprite: THREE.Sprite;
  x: number;
  y: number;
  size: number;
  rot: number;
  life: number;
  maxLife: number;
}

interface FloatTextFx {
  sprite: THREE.Sprite;
  x: number;
  y: number;
  vy: number;
  life: number;
  maxLife: number;
  baseW: number;
  baseH: number;
}

/**
 * 第一人称 3D 特效层：与 2D FightEffects 同一套数值（粒子/冲击环/四角星/飘字/连击呼号），
 * 全部挂在相机下按 1280×720 设计像素换算到相机空间 z=-1 平面，depthTest 关闭叠加在场景之上。
 * 锚点来自 3D 场景投影：对手胸口 / 沙袋 / 玩家面前。reduceMotion 时完全静默。
 */
export class Effects3D {
  readonly group = new THREE.Group();

  private readonly camera: THREE.PerspectiveCamera;
  private readonly reduceMotion: boolean;
  private aspect = DESIGN_ASPECT;

  private readonly glowTexture = createGlowTexture();
  private readonly ringTexture = createRingTexture();
  private readonly starTexture = createStarTexture();

  private readonly particlePool: THREE.Sprite[] = [];
  private readonly ringPool: THREE.Sprite[] = [];
  private readonly starPool: THREE.Sprite[] = [];
  private particles: Particle[] = [];
  private rings: RingFx[] = [];
  private stars: StarFx[] = [];
  private texts: FloatTextFx[] = [];

  private readonly comboNode: THREE.Sprite;
  private readonly comboSub: THREE.Sprite;
  private comboHits = 0;
  private comboSlam = 1;
  private comboAlpha = 0;
  private comboFading = false;

  private readonly flashMesh: THREE.Mesh;
  private readonly flashMaterial: THREE.MeshBasicMaterial;
  private flash = 0;

  private shakeAmp = 0;
  private shakeDur = 0;
  private shakeT = 0;

  private readonly tmpWorld = new THREE.Vector3();
  private readonly anchorsPx: Record<'player' | 'opponent', Px> = {
    player: { x: 640, y: 560 },
    opponent: { x: 640, y: 360 },
  };

  constructor(camera: THREE.PerspectiveCamera, reduceMotion: boolean) {
    this.camera = camera;
    this.reduceMotion = reduceMotion;
    this.group.name = 'effects3d';
    camera.add(this.group);

    // 受击 / 格挡屏幕闪光
    this.flashMaterial = new THREE.MeshBasicMaterial({
      color: 0xff2d26,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    this.flashMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.flashMaterial);
    this.flashMesh.position.set(0, 0, -0.4);
    this.flashMesh.renderOrder = 45;
    this.flashMesh.visible = false;
    this.group.add(this.flashMesh);

    this.comboNode = this.createSprite(null, -1);
    this.comboNode.visible = false;
    this.comboSub = this.createSprite(null, -1);
    this.comboSub.visible = false;
    this.group.add(this.comboNode, this.comboSub);
    this.setAspect(DESIGN_ASPECT);
  }

  setAspect(aspect: number): void {
    this.aspect = aspect > 0 ? aspect : DESIGN_ASPECT;
    const dist = 0.4;
    const h = 2 * TAN_HALF * dist * 1.22;
    this.flashMesh.scale.set(h * this.aspect * 1.22, h, 1);
  }

  /** 连击呼号：命中数变化时重播砸入动画；连击中断后淡出（与 FightEffects 一致） */
  setCombo(hits: number, mult: number): void {
    if (this.reduceMotion) return;
    const active = hits >= 2;
    if (active) {
      if (hits !== this.comboHits) {
        this.comboHits = hits;
        this.comboSlam = 0;
        this.comboFading = false;
        this.comboAlpha = 1;
        this.applySpriteText(
          this.comboNode,
          drawTextCanvas(`COMBO ×${hits}`, {
            color: hits >= 5 ? '#ff5a52' : hits >= 3 ? '#ffd166' : '#f4f2ed',
            fontPx: 86,
            strokePx: 14,
          }),
        );
        this.applySpriteText(
          this.comboSub,
          drawTextCanvas(`+${Math.round((mult - 1) * 100)}% DMG`, {
            color: '#d9a441',
            fontPx: 30,
            fontFamily: CONDENSED_FONT,
            fontWeight: 700,
            strokePx: 8,
          }),
        );
      }
    } else if (this.comboHits > 0) {
      this.comboHits = 0;
      this.comboFading = true;
    }
  }

  handleEvent(event: GameEvent, anchors: EffectAnchors3D): void {
    if (this.reduceMotion) return;
    this.pxFromWorld(anchors.player, this.anchorsPx.player);
    this.pxFromWorld(anchors.opponent, this.anchorsPx.opponent);

    switch (event.type) {
      case 'hit': {
        const pos = this.anchorsPx[event.target];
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
        this.ring(hx, hy, 16, counter ? 104 : hook ? 94 : 86, 0.28, counter ? 0xd9a441 : 0xf4f2ed);
        this.ring(
          hx,
          hy,
          10,
          counter ? 128 : 108,
          counter ? 0.36 : 0.32,
          counter ? 0xffd166 : 0xfff6e8,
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
          if (event.damage > 0) this.triggerFlash(0xff2d26, event.lethal ? 0.95 : 0.62);
        }
        this.addShake(counter || event.lethal ? 0.008 : hook ? 0.006 : 0.004, counter ? 130 : 90);
        break;
      }
      case 'block': {
        const pos = this.anchorsPx[event.target];
        const dir = event.target === 'opponent' ? 1 : -1;
        const blockedByPlayer = event.by !== 'player';
        const color = blockedByPlayer ? 0x9fe8ff : 0xd8dce2;
        const full = event.guard === 'full';
        const bx = pos.x + dir * 16;
        const by = pos.y + 8;
        this.burst(bx, by, dir, full ? 12 : 8, color, 24);
        this.flashStar(bx, by, full ? 46 : 34, color, 0.13);
        this.ring(bx, by, 14, full ? 76 : 60, 0.24, color);
        this.ring(bx, by, 8, full ? 96 : 78, 0.3, color, 0.3, 0.05);
        const blockLabel = blockedByPlayer ? (full ? 'BLOCK' : 'HALF BLOCK') : 'BLOCKED';
        const blockBonus = blockedByPlayer && !event.guardBroken && event.scoreGain > 0 ? ` +${event.scoreGain}` : '';
        this.floatText(
          pos.x + dir * 4,
          pos.y - 126,
          `${blockLabel}${blockBonus}`,
          blockedByPlayer ? '#a8ecff' : '#cfd3d9',
          blockedByPlayer ? 32 : 26,
        );
        if (blockedByPlayer) this.triggerFlash(0x9fe8ff, full ? 0.46 : 0.3);
        this.addShake(0.0028, 70);
        break;
      }
      case 'guardBreak': {
        const pos = this.anchorsPx[event.target];
        const dir = event.target === 'opponent' ? 1 : -1;
        this.burst(pos.x, pos.y, dir, 26, 0xd9a441, 38);
        this.flashStar(pos.x, pos.y + 4, 70, 0xffd166, 0.18);
        this.ring(pos.x, pos.y + 6, 20, 128, 0.36, 0xd9a441);
        this.ring(pos.x, pos.y + 6, 12, 158, 0.44, 0xffd166, 0.5, 0.06);
        this.floatText(pos.x, pos.y - 138, 'GUARD BREAK!', '#ffd166', 40);
        if (event.target === 'player') this.triggerFlash(0xffd166, 0.6);
        this.addShake(0.009, 180);
        break;
      }
      case 'dodge': {
        const pos = this.anchorsPx[event.by];
        this.ring(pos.x, pos.y + 24, 62, 128, 0.3, 0x86e8ff);
        this.ring(pos.x, pos.y + 24, 54, 104, 0.26, 0x9fe8ff, 0.5, 0.05);
        this.burst(pos.x, pos.y + 40, event.by === 'player' ? -1 : 1, 8, 0x86e8ff, 18);
        const dodgeLabel = event.by === 'player' && event.scoreGain > 0 ? `DODGE +${event.scoreGain}` : 'DODGE';
        this.floatText(pos.x, pos.y - 130, dodgeLabel, '#9fe8ff', 32);
        break;
      }
      case 'ko': {
        const pos = event.loser ? this.anchorsPx[event.loser] : { x: 640, y: 380 };
        const dir = event.loser === 'opponent' ? 1 : -1;
        this.burst(pos.x, pos.y, dir, 36, 0xff6a5c, 46);
        this.burst(pos.x, pos.y, -dir, 20, 0xd9a441, 32);
        this.flashStar(pos.x, pos.y, 118, 0xfff2d8, 0.3);
        this.ring(pos.x, pos.y + 10, 24, 196, 0.5, 0xff6a5c);
        this.ring(pos.x, pos.y + 10, 16, 248, 0.62, 0xffd166, 0.55, 0.08);
        this.floatText(640, 280, 'K.O.', '#ff5145', 108);
        this.addShake(0.016, 340);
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
    this.updateFlash(dtSec);
    if (dtSec <= 0) return;

    for (let i = this.stars.length - 1; i >= 0; i -= 1) {
      const s = this.stars[i];
      if (!s) continue;
      s.life += dtSec;
      if (s.life >= s.maxLife) {
        s.sprite.visible = false;
        this.starPool.push(s.sprite);
        this.stars.splice(i, 1);
        continue;
      }
      const k = s.life / s.maxLife;
      const reach = s.size * (0.55 + 0.55 * easeOutCubic(k));
      const material = s.sprite.material as THREE.SpriteMaterial;
      material.opacity = 1 - k * k;
      material.rotation = -s.rot;
      this.placeSprite(s.sprite, s.x, s.y, (reach / 0.47) * PX_SCALE, (reach / 0.47) * PX_SCALE);
    }

    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      if (!p) continue;
      p.life += dtSec;
      if (p.life >= p.maxLife) {
        p.sprite.visible = false;
        this.particlePool.push(p.sprite);
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      p.vy += 280 * dtSec;
      p.vx *= Math.pow(0.14, dtSec);
      const k = p.life / p.maxLife;
      const material = p.sprite.material as THREE.SpriteMaterial;
      material.opacity = 1 - k * k;
      const radius = p.size * (1 - k * 0.6);
      const world = radius * 2 * PX_SCALE;
      this.placeSprite(p.sprite, p.x, p.y, world, world);
    }

    for (let i = this.rings.length - 1; i >= 0; i -= 1) {
      const r = this.rings[i];
      if (!r) continue;
      if (r.delay > 0) {
        r.delay -= dtSec;
        continue;
      }
      if (!r.sprite.visible) r.sprite.visible = true;
      r.life += dtSec;
      if (r.life >= r.maxLife) {
        r.sprite.visible = false;
        this.ringPool.push(r.sprite);
        this.rings.splice(i, 1);
        continue;
      }
      const k = r.life / r.maxLife;
      const eased = 1 - Math.pow(1 - k, 3);
      const fade = Math.pow(1 - k, 1.4);
      const material = r.sprite.material as THREE.SpriteMaterial;
      material.opacity = fade * r.alpha;
      const radius = lerp(r.r0, r.r1, eased);
      const world = (radius / 0.41) * PX_SCALE;
      this.placeSprite(r.sprite, r.x, r.y, world, world);
    }

    for (let i = this.texts.length - 1; i >= 0; i -= 1) {
      const t = this.texts[i];
      if (!t) continue;
      t.life += dtSec;
      if (t.life >= t.maxLife) {
        this.destroyTextSprite(t.sprite);
        this.texts.splice(i, 1);
        continue;
      }
      const k = t.life / t.maxLife;
      t.y += t.vy * dtSec;
      const material = t.sprite.material as THREE.SpriteMaterial;
      material.opacity = 1 - k * k;
      const pop = Math.min(1, k * 7);
      const scale = 0.72 + 0.28 * pop + 0.06 * Math.sin(k * Math.PI);
      this.placeSprite(t.sprite, t.x, t.y, t.baseW * scale, t.baseH * scale);
    }
  }

  /** 采样当前帧的相机震屏偏移（相机空间，米/弧度） */
  sampleShake(dtSec: number, out: ShakeSample): void {
    out.x = 0;
    out.y = 0;
    out.roll = 0;
    if (this.reduceMotion || this.shakeAmp <= 0) return;
    this.shakeT += dtSec;
    if (this.shakeT >= this.shakeDur) {
      this.shakeAmp = 0;
      return;
    }
    const k = 1 - this.shakeT / this.shakeDur;
    const amp = this.shakeAmp * k * 2.4;
    const t = this.shakeT;
    out.x = Math.sin(t * 97) * amp;
    out.y = Math.cos(t * 73) * amp * 0.85;
    out.roll = Math.sin(t * 61 + 1.2) * amp * 0.55;
  }

  clear(): void {
    for (const p of this.particles) {
      p.sprite.visible = false;
      this.particlePool.push(p.sprite);
    }
    this.particles = [];
    for (const r of this.rings) {
      r.sprite.visible = false;
      this.ringPool.push(r.sprite);
    }
    this.rings = [];
    for (const s of this.stars) {
      s.sprite.visible = false;
      this.starPool.push(s.sprite);
    }
    this.stars = [];
    for (const t of this.texts) this.destroyTextSprite(t.sprite);
    this.texts = [];
    this.comboHits = 0;
    this.comboSlam = 1;
    this.comboAlpha = 0;
    this.comboFading = false;
    this.comboNode.visible = false;
    this.comboSub.visible = false;
    this.flash = 0;
    this.flashMesh.visible = false;
    this.flashMaterial.opacity = 0;
    this.shakeAmp = 0;
    this.shakeT = 0;
    this.shakeDur = 0;
  }

  dispose(): void {
    this.clear();
    this.group.traverse((object) => {
      const sprite = object as THREE.Sprite;
      if (sprite.isSprite) {
        const material = sprite.material as THREE.SpriteMaterial;
        if (material.map && material.map !== this.glowTexture && material.map !== this.ringTexture && material.map !== this.starTexture) {
          material.map.dispose();
        }
        material.dispose();
      }
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry.dispose();
        const material = mesh.material as THREE.Material | THREE.Material[];
        if (Array.isArray(material)) material.forEach((m) => m.dispose());
        else material.dispose();
      }
    });
    this.glowTexture.dispose();
    this.ringTexture.dispose();
    this.starTexture.dispose();
    this.group.removeFromParent();
  }

  // ---------- 内部 ----------

  private pxFromWorld(world: THREE.Vector3, out: Px): void {
    this.tmpWorld.copy(world).project(this.camera);
    out.x = DESIGN_W / 2 + this.tmpWorld.x * (DESIGN_W / 2);
    out.y = DESIGN_H / 2 - this.tmpWorld.y * (DESIGN_H / 2);
  }

  private get xStretch(): number {
    return this.aspect / DESIGN_ASPECT;
  }

  /** 把设计像素坐标 (x, y) 摆到相机空间 z=-1 平面上并设置尺寸 */
  private placeSprite(sprite: THREE.Sprite, px: number, py: number, width: number, height: number): void {
    sprite.position.set((px - DESIGN_W / 2) * PX_SCALE * this.xStretch, (DESIGN_H / 2 - py) * PX_SCALE, -1);
    sprite.scale.set(width, height, 1);
  }

  private createSprite(map: THREE.Texture | null, renderOrder: number): THREE.Sprite {
    const material = new THREE.SpriteMaterial({
      map,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.renderOrder = renderOrder;
    return sprite;
  }

  private acquireFxSprite(pool: THREE.Sprite[], texture: THREE.Texture, renderOrder: number): THREE.Sprite {
    const pooled = pool.pop();
    if (pooled) {
      pooled.visible = true;
      pooled.material.map = texture;
      return pooled;
    }
    const sprite = this.createSprite(texture, renderOrder);
    (sprite.material as THREE.SpriteMaterial).blending = THREE.AdditiveBlending;
    this.group.add(sprite);
    return sprite;
  }

  private applySpriteText(sprite: THREE.Sprite, canvas: HTMLCanvasElement): void {
    const material = sprite.material as THREE.SpriteMaterial;
    const previous = material.map;
    material.map = toTexture(canvas);
    material.needsUpdate = true;
    previous?.dispose();
    sprite.userData.baseW = canvas.width * PX_SCALE;
    sprite.userData.baseH = canvas.height * PX_SCALE;
  }

  private floatText(px: number, py: number, text: string, color: string, sizePx: number): void {
    const canvas = drawTextCanvas(text, { color, fontPx: sizePx });
    const sprite = this.createSprite(toTexture(canvas), 52);
    this.group.add(sprite);
    const baseW = canvas.width * PX_SCALE;
    const baseH = canvas.height * PX_SCALE;
    this.placeSprite(sprite, px, py, baseW, baseH);
    this.texts.push({ sprite, x: px, y: py, vy: -56, life: 0, maxLife: 0.9, baseW, baseH });
  }

  private destroyTextSprite(sprite: THREE.Sprite): void {
    this.group.remove(sprite);
    const material = sprite.material as THREE.SpriteMaterial;
    material.map?.dispose();
    material.dispose();
  }

  private burst(px: number, py: number, dir: number, count: number, color: number, speed: number): void {
    if (this.particles.length > 240) return;
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.random() - 0.5) * Math.PI * 1.2;
      const v = speed * (0.35 + Math.random() * 0.85);
      const sprite = this.acquireFxSprite(this.particlePool, this.glowTexture, 40);
      const tint = Math.random() < 0.3 ? 0xfff6e8 : color;
      const material = sprite.material as THREE.SpriteMaterial;
      material.color.setHex(tint);
      material.opacity = 1;
      const size = 2.5 + Math.random() * 4.5;
      this.placeSprite(sprite, px, py, size * 2 * PX_SCALE, size * 2 * PX_SCALE);
      this.particles.push({
        sprite,
        x: px,
        y: py,
        vx: Math.cos(angle) * v + dir * speed * 0.55,
        vy: Math.sin(angle) * v - speed * 0.22,
        life: 0,
        maxLife: 0.28 + Math.random() * 0.32,
        size,
      });
    }
  }

  private flashStar(px: number, py: number, size: number, color: number, maxLife: number): void {
    const sprite = this.acquireFxSprite(this.starPool, this.starTexture, 42);
    const material = sprite.material as THREE.SpriteMaterial;
    material.color.setHex(color);
    material.opacity = 1;
    const rot = (Math.random() - 0.5) * 0.5;
    const world = (size / 0.47) * PX_SCALE;
    this.placeSprite(sprite, px, py, world, world);
    this.stars.push({ sprite, x: px, y: py, size, rot, life: 0, maxLife });
  }

  private ring(
    px: number,
    py: number,
    r0: number,
    r1: number,
    maxLife: number,
    color: number,
    alpha = 1,
    delay = 0,
  ): void {
    const sprite = this.acquireFxSprite(this.ringPool, this.ringTexture, 41);
    const material = sprite.material as THREE.SpriteMaterial;
    material.color.setHex(color);
    material.opacity = 0;
    sprite.visible = delay <= 0;
    this.rings.push({ sprite, x: px, y: py, r0, r1, life: 0, delay, maxLife, alpha });
  }

  private triggerFlash(color: number, amount: number): void {
    this.flash = Math.min(1, Math.max(this.flash, amount));
    this.flashMaterial.color.setHex(color);
    this.flashMesh.visible = true;
  }

  private updateFlash(dtSec: number): void {
    if (this.flash <= 0) {
      if (this.flashMesh.visible) this.flashMesh.visible = false;
      return;
    }
    this.flash = Math.max(0, this.flash - dtSec * 4.2);
    this.flashMaterial.opacity = Math.min(1, this.flash) * 0.3;
    if (this.flash <= 0) this.flashMesh.visible = false;
  }

  private addShake(intensity: number, durationMs: number): void {
    const dur = durationMs / 1000;
    const remaining = this.shakeDur > 0 && this.shakeT < this.shakeDur
      ? this.shakeAmp * (1 - this.shakeT / this.shakeDur)
      : 0;
    if (intensity >= remaining) {
      this.shakeAmp = intensity;
      this.shakeDur = dur;
      this.shakeT = 0;
    }
  }

  private updateCombo(dtSec: number): void {
    if (this.comboAlpha <= 0) {
      if (this.comboNode.visible) {
        this.comboNode.visible = false;
        this.comboSub.visible = false;
      }
      return;
    }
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

    const nodeMaterial = this.comboNode.material as THREE.SpriteMaterial;
    const subMaterial = this.comboSub.material as THREE.SpriteMaterial;
    this.comboNode.visible = true;
    this.comboSub.visible = true;
    nodeMaterial.opacity = this.comboAlpha;
    nodeMaterial.rotation = -rotation;
    const nodeW = (this.comboNode.userData.baseW as number) * scale;
    const nodeH = (this.comboNode.userData.baseH as number) * scale;
    this.placeSprite(this.comboNode, COMBO_X, COMBO_Y, nodeW, nodeH);

    const subScale = Math.min(1, 0.85 + scale * 0.15);
    subMaterial.opacity = this.comboAlpha * 0.95;
    subMaterial.rotation = -rotation * 0.5;
    const subW = (this.comboSub.userData.baseW as number) * subScale;
    const subH = (this.comboSub.userData.baseH as number) * subScale;
    this.placeSprite(this.comboSub, COMBO_X, COMBO_SUB_Y, subW, subH);
  }
}
