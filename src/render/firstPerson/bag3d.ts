import * as THREE from 'three';
import type { FighterSnapshot, TrainingModeData } from '../../game/core/types';
import { clamp01, disposeTree } from './helpers3d';
import { OPPONENT_Z } from './layout3d';
import { createBagLabelTexture, createBlobShadowTexture } from './textures3d';

const PIVOT_Y = 2.55;
const CHAIN_LEN = 0.5;
const BAG_H = 1.15;
const BAG_R = 0.27;

/**
 * 第一人称 3D 沙袋（TRAINING 模式）：吊在头顶挂点上的重型沙袋。
 * 摆动/回弹曲线与 2D BagRig 一致：干净命中触发衰减摆动，擦碰只轻晃；受击有闪白。
 */
export class BagRig3D {
  readonly root = new THREE.Group();
  readonly shadow: THREE.Mesh;

  private readonly pivot = new THREE.Group();
  private readonly flashMaterial: THREE.MeshBasicMaterial;
  private readonly shadowMaterial: THREE.MeshBasicMaterial;
  private readonly anchorMarker = new THREE.Object3D();

  private swingElapsed = 0;
  private swingDuration = 0;
  private swingAmplitude = 0;
  private swingDir = 1;
  private flash = 0;
  private prevHitFlash = 0;

  constructor() {
    this.root.position.set(0, 0, OPPONENT_Z);
    this.pivot.position.set(0, PIVOT_Y, 0);
    this.root.add(this.pivot);

    const steel = new THREE.MeshStandardMaterial({ color: 0x21232a, roughness: 0.42, metalness: 0.7 });
    const leather = new THREE.MeshStandardMaterial({ color: 0x4a1a16, roughness: 0.62, metalness: 0.04 });
    const leatherDark = new THREE.MeshStandardMaterial({ color: 0x2a0f0d, roughness: 0.7 });
    const tape = new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.55, metalness: 0.1 });

    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, CHAIN_LEN, 8), steel);
    chain.position.y = -CHAIN_LEN / 2;
    this.pivot.add(chain);

    const topCap = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.25, 0.1, 18), leatherDark);
    topCap.position.y = -CHAIN_LEN - 0.01;
    this.pivot.add(topCap);

    const bag = new THREE.Mesh(new THREE.CylinderGeometry(BAG_R, BAG_R, BAG_H, 22), leather);
    bag.position.y = -CHAIN_LEN - BAG_H / 2;
    bag.castShadow = true;
    this.pivot.add(bag);

    const bandGeo = new THREE.CylinderGeometry(BAG_R + 0.006, BAG_R + 0.006, 0.1, 22);
    for (const offset of [-0.22, -0.93]) {
      const band = new THREE.Mesh(bandGeo, tape);
      band.position.y = -CHAIN_LEN - BAG_H / 2 + offset;
      this.pivot.add(band);
    }

    const bottomCap = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.19, 0.1, 18), leatherDark);
    bottomCap.position.y = -CHAIN_LEN - BAG_H - 0.02;
    this.pivot.add(bottomCap);

    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.4, 0.125),
      new THREE.MeshBasicMaterial({
        map: createBagLabelTexture(),
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    label.position.set(0, -CHAIN_LEN - BAG_H * 0.44, BAG_R + 0.006);
    this.pivot.add(label);

    this.flashMaterial = new THREE.MeshBasicMaterial({
      color: 0xfff2d8,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const flashOverlay = new THREE.Mesh(
      new THREE.CylinderGeometry(BAG_R + 0.004, BAG_R + 0.004, BAG_H, 22),
      this.flashMaterial,
    );
    flashOverlay.position.y = -CHAIN_LEN - BAG_H / 2;
    this.pivot.add(flashOverlay);

    this.anchorMarker.position.set(0, -CHAIN_LEN - BAG_H * 0.45, 0.12);
    this.pivot.add(this.anchorMarker);

    this.shadowMaterial = new THREE.MeshBasicMaterial({
      map: createBlobShadowTexture(),
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.95), this.shadowMaterial);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.set(0, 0.012, OPPONENT_Z);
  }

  reset(): void {
    this.swingElapsed = 0;
    this.swingDuration = 0;
    this.swingAmplitude = 0;
    this.flash = 0;
    this.prevHitFlash = 0;
    this.pivot.rotation.set(0, 0, 0);
    this.flashMaterial.opacity = 0;
  }

  getAnchorWorld(target: THREE.Vector3): THREE.Vector3 {
    return this.anchorMarker.getWorldPosition(target);
  }

  update(
    fighter: FighterSnapshot,
    training: TrainingModeData | null,
    dtMs: number,
    animTime: number,
    reduceMotion: boolean,
  ): void {
    const dtSec = Math.max(0, dtMs) / 1000;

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
    const idleSway = reduceMotion ? 0 : Math.sin(animTime * 1.1) * 0.006;
    // 绕挂点旋转：正角把袋底推向远端，回摆时朝镜头扫回
    this.pivot.rotation.x = angle;
    this.pivot.rotation.z = angle * 0.28 + idleSway;
    this.flashMaterial.opacity = clamp01(this.flash) * 0.5;
    const swingShift = Math.abs(angle) * 0.4;
    this.shadow.scale.set(1 - swingShift * 0.4, 1 - swingShift * 0.5, 1);
  }

  dispose(): void {
    disposeTree(this.root);
    disposeTree(this.shadow);
  }
}
