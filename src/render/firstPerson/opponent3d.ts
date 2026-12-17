import * as THREE from 'three';
import type { FighterSnapshot, Side } from '../../game/core/types';
import {
  clamp01,
  disposeTree,
  easeInOutCubic,
  easeOutCubic,
  lerp,
  placeLimb,
} from './helpers3d';
import { OPPONENT_Z } from './layout3d';
import { createBlobShadowTexture } from './textures3d';

const HIP_Y = 1.05;
const UPPER_ARM = 0.3;
const FORE_ARM = 0.3;
const MAX_REACH = UPPER_ARM + FORE_ARM - 0.008;
const STRIKE_FALLBACK_MS = 100;

interface LimbSet {
  upper: THREE.Mesh;
  fore: THREE.Mesh;
  elbow: THREE.Mesh;
  glove: THREE.Group;
  /** 肩关节（upper 局部坐标） */
  shoulder: THREE.Vector3;
  /** 该侧在世界 +X 方向上的符号：对手左手在画面右侧（+X） */
  sign: number;
}

/**
 * 第一人称视角里的 3D 对手（AMBER CORNER 拳手）：程序化低模拳手。
 * 只读取 FighterSnapshot：守备呼吸、直拳/勾拳朝镜头打出、受击后仰、破防眩晕、被 KO 后向后倒地。
 */
export class OpponentRig {
  readonly root = new THREE.Group();
  readonly shadow: THREE.Mesh;

  private readonly shadowMaterial: THREE.MeshBasicMaterial;
  private readonly upper = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly chestMarker = new THREE.Object3D();
  private readonly headMarker = new THREE.Object3D();
  private readonly limbs: Record<Side, LimbSet>;
  private readonly flashMaterials: THREE.MeshStandardMaterial[] = [];

  private readonly gloveTarget: Record<Side, THREE.Vector3> = {
    left: new THREE.Vector3(),
    right: new THREE.Vector3(),
  };
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpPole = new THREE.Vector3();
  private readonly tmpPerp = new THREE.Vector3();
  private readonly tmpElbow = new THREE.Vector3();
  private readonly tmpGloveEnd = new THREE.Vector3();

  private koT = 0;

  constructor() {
    this.root.position.set(0, 0, OPPONENT_Z);
    this.root.add(this.upper);
    this.upper.position.set(0, HIP_Y, 0);

    const skin = new THREE.MeshStandardMaterial({
      color: 0xc98a5e,
      roughness: 0.62,
      metalness: 0.02,
      emissive: 0xff3b2f,
      emissiveIntensity: 0,
    });
    const hair = new THREE.MeshStandardMaterial({
      color: 0x1b1512,
      roughness: 0.85,
      emissive: 0xff3b2f,
      emissiveIntensity: 0,
    });
    const trunks = new THREE.MeshStandardMaterial({
      color: 0x1e2028,
      roughness: 0.58,
      emissive: 0x6a3a12,
      emissiveIntensity: 0,
    });
    const trim = new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.5, metalness: 0.15 });
    const boots = new THREE.MeshStandardMaterial({ color: 0x15161b, roughness: 0.6 });
    const glove = new THREE.MeshStandardMaterial({
      color: 0xd9a441,
      roughness: 0.38,
      metalness: 0.08,
      emissive: 0xff3b2f,
      emissiveIntensity: 0,
    });
    const cuff = new THREE.MeshStandardMaterial({ color: 0x1a1b20, roughness: 0.6 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x16100f, roughness: 0.6 });
    this.flashMaterials.push(skin, hair, trunks, glove);

    // ---------- 下半身（root 局部：脚底 y=0） ----------
    const trunksMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.235, 0.2, 0.34, 16).scale(1, 1, 0.72),
      trunks,
    );
    trunksMesh.position.y = 0.99;
    trunksMesh.castShadow = true;
    this.root.add(trunksMesh);

    const waist = new THREE.Mesh(
      new THREE.CylinderGeometry(0.245, 0.245, 0.075, 16).scale(1, 1, 0.74),
      trim,
    );
    waist.position.y = 1.14;
    this.root.add(waist);

    const shinGeo = new THREE.CylinderGeometry(0.072, 0.055, 0.58, 12);
    const bootGeo = new THREE.BoxGeometry(0.16, 0.2, 0.28);
    const bootBandGeo = new THREE.BoxGeometry(0.166, 0.035, 0.286);
    for (const side of [-1, 1]) {
      const shin = new THREE.Mesh(shinGeo, skin);
      shin.position.set(side * 0.135, 0.52, 0);
      shin.castShadow = true;
      this.root.add(shin);
      const boot = new THREE.Mesh(bootGeo, boots);
      boot.position.set(side * 0.14, 0.1, 0.03);
      boot.castShadow = true;
      this.root.add(boot);
      const band = new THREE.Mesh(bootBandGeo, trim);
      band.position.set(side * 0.14, 0.175, 0.03);
      this.root.add(band);
    }

    // ---------- 上半身（upper 局部：髋关节为原点） ----------
    const torso = new THREE.Mesh(
      new THREE.CylinderGeometry(0.3, 0.215, 0.52, 18).scale(1, 1, 0.62),
      skin,
    );
    torso.position.y = 0.34;
    torso.castShadow = true;
    this.upper.add(torso);

    const shoulderGeo = new THREE.SphereGeometry(0.105, 16, 12);
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Mesh(shoulderGeo, skin);
      shoulder.position.set(side * 0.31, 0.55, 0);
      shoulder.castShadow = true;
      this.upper.add(shoulder);
    }

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.12, 12), skin);
    neck.position.set(0, 0.64, 0);
    this.upper.add(neck);

    // 头部
    this.head.position.set(0, 0.78, 0);
    this.upper.add(this.head);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.145, 20, 16), skin);
    skull.scale.set(0.95, 1.06, 0.98);
    skull.castShadow = true;
    this.head.add(skull);

    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.153, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.55),
      hair,
    );
    hairCap.scale.set(0.97, 1.04, 1);
    hairCap.rotation.x = -0.24;
    hairCap.castShadow = true;
    this.head.add(hairCap);

    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 8), skin);
    nose.position.set(0, -0.015, 0.14);
    this.head.add(nose);

    const eyeGeo = new THREE.SphereGeometry(0.022, 10, 8);
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(eyeGeo, dark);
      eye.scale.set(1, 0.62, 0.5);
      eye.position.set(side * 0.052, 0.028, 0.127);
      this.head.add(eye);
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 8), skin);
      ear.position.set(side * 0.14, 0, 0);
      this.head.add(ear);
    }
    const browGeo = new THREE.BoxGeometry(0.062, 0.015, 0.02);
    for (const side of [-1, 1]) {
      const brow = new THREE.Mesh(browGeo, hair);
      brow.position.set(side * 0.055, 0.066, 0.124);
      brow.rotation.z = -side * 0.2;
      this.head.add(brow);
    }
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.013, 0.02), dark);
    mouth.position.set(0, -0.072, 0.131);
    this.head.add(mouth);

    this.headMarker.position.set(0, 0.02, 0.1);
    this.head.add(this.headMarker);
    this.chestMarker.position.set(0, 0.44, 0.24);
    this.upper.add(this.chestMarker);

    // ---------- 手臂与拳套（upper 局部） ----------
    const upperArmGeo = new THREE.CylinderGeometry(0.072, 0.062, 1, 10);
    const foreArmGeo = new THREE.CylinderGeometry(0.058, 0.048, 1, 10);
    const elbowGeo = new THREE.SphereGeometry(0.064, 12, 10);
    const gloveGeo = new THREE.SphereGeometry(0.125, 20, 16);
    const cuffGeo = new THREE.CylinderGeometry(0.085, 0.092, 0.1, 14);
    const thumbGeo = new THREE.SphereGeometry(0.052, 12, 10);

    const makeLimb = (side: Side): LimbSet => {
      const sign = side === 'left' ? 1 : -1;
      const upperArm = new THREE.Mesh(upperArmGeo, skin);
      upperArm.castShadow = true;
      this.upper.add(upperArm);
      const foreArm = new THREE.Mesh(foreArmGeo, skin);
      foreArm.castShadow = true;
      this.upper.add(foreArm);
      const elbow = new THREE.Mesh(elbowGeo, skin);
      elbow.castShadow = true;
      this.upper.add(elbow);

      const gloveGroup = new THREE.Group();
      const main = new THREE.Mesh(gloveGeo, glove);
      main.scale.set(1, 0.96, 1.12);
      main.castShadow = true;
      gloveGroup.add(main);
      const cuffMesh = new THREE.Mesh(cuffGeo, cuff);
      cuffMesh.rotation.x = Math.PI / 2;
      cuffMesh.position.set(0, 0, -0.125);
      gloveGroup.add(cuffMesh);
      const thumb = new THREE.Mesh(thumbGeo, glove);
      thumb.scale.set(0.85, 1.1, 1.3);
      thumb.position.set(-sign * 0.1, -0.02, 0.02);
      gloveGroup.add(thumb);
      this.upper.add(gloveGroup);

      return { upper: upperArm, fore: foreArm, elbow, glove: gloveGroup, shoulder: new THREE.Vector3(sign * 0.31, 0.55, 0), sign };
    };
    this.limbs = { left: makeLimb('left'), right: makeLimb('right') };

    // ---------- 脚下柔和投影（独立于 root，倒地时不跟着翻转） ----------
    this.shadowMaterial = new THREE.MeshBasicMaterial({
      map: createBlobShadowTexture(),
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 1.15), this.shadowMaterial);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.set(0, 0.012, OPPONENT_Z);
  }

  reset(): void {
    this.koT = 0;
    this.root.rotation.set(0, 0, 0);
    this.root.position.set(0, 0, OPPONENT_Z);
  }

  getChestWorld(target: THREE.Vector3): THREE.Vector3 {
    return this.chestMarker.getWorldPosition(target);
  }

  getHeadWorld(target: THREE.Vector3): THREE.Vector3 {
    return this.headMarker.getWorldPosition(target);
  }

  update(
    opp: FighterSnapshot,
    dtSec: number,
    animTime: number,
    reduceMotion: boolean,
    lastPlayerHand: Side | null,
  ): void {
    const gL = this.gloveTarget.left.set(0.22, 0.43, 0.24);
    const gR = this.gloveTarget.right.set(-0.22, 0.43, 0.24);

    const bob = reduceMotion ? 0 : Math.sin(animTime * 2.1) * 0.014;
    const sway = reduceMotion ? 0 : Math.sin(animTime * 1.55) * 0.012;
    gL.x += sway;
    gR.x += sway;
    gL.y += bob * 0.55;
    gR.y += bob * 0.55;

    let twistY = 0;
    let leanX = 0;
    let swayZ = 0;
    let headRX = reduceMotion ? 0 : Math.sin(animTime * 2.1 + 0.5) * 0.03;
    let headRZ = 0;
    let lunge = 0;
    let dazed = 0;
    let attackSide: Side | null = null;
    let attackScale = 1;

    const status = opp.state;

    if (status === 'attack' && opp.attack) {
      const a = opp.attack;
      attackSide = a.hand;
      const s = a.hand === 'left' ? 1 : -1;
      const g = a.hand === 'left' ? gL : gR;
      const guardX = s * 0.22;
      const guardY = 0.43 + bob * 0.55;
      const guardZ = 0.24;
      const windX = a.kind === 'straight' ? s * 0.32 : s * 0.64;
      const windY = a.kind === 'straight' ? 0.42 : 0.44;
      const windZ = a.kind === 'straight' ? 0.02 : 0.16;
      const strikeMs = Math.max(40, (a.totalMs - a.hitAtMs) * 0.5 || STRIKE_FALLBACK_MS);
      const hookHitZ = 0.16 + 0.95 * Math.sin(Math.PI * 0.62);

      if (a.phase === 'windup') {
        const k = easeOutCubic(clamp01(a.elapsedMs / Math.max(1, a.hitAtMs)));
        g.set(lerp(guardX, windX, k), lerp(guardY, windY, k), lerp(guardZ, windZ, k));
        twistY = s * 0.12 * k;
        lunge = -0.07 * k;
        headRX += 0.04 * k;
      } else if (a.phase === 'strike') {
        const sp = easeOutCubic(clamp01((a.elapsedMs - a.hitAtMs) / strikeMs));
        if (a.kind === 'straight') {
          g.set(lerp(windX, s * 0.04, sp), lerp(windY, 0.48, sp), lerp(windZ, 1.45, sp));
        } else {
          const arc = Math.sin(sp * Math.PI * 0.62);
          g.set(lerp(windX, -s * 0.3, sp), lerp(windY, 0.46, sp), 0.16 + 0.95 * arc);
        }
        twistY = lerp(s * 0.12, -s * 0.14, sp);
        leanX = lerp(0, a.kind === 'straight' ? 0.12 : 0.06, sp);
        lunge = lerp(-0.07, 0.34, sp);
        attackScale = 1 + 0.1 * sp;
      } else {
        const recoverSpan = Math.max(1, a.totalMs - a.hitAtMs - strikeMs);
        const rk = easeInOutCubic(
          clamp01((a.elapsedMs - a.hitAtMs - strikeMs) / recoverSpan),
        );
        const hitX = a.kind === 'straight' ? s * 0.04 : -s * 0.3;
        const hitY = a.kind === 'straight' ? 0.48 : 0.46;
        const hitZ = a.kind === 'straight' ? 1.45 : hookHitZ;
        g.set(lerp(hitX, guardX, rk), lerp(hitY, guardY, rk), lerp(hitZ, guardZ, rk));
        twistY = lerp(-s * 0.14, 0, rk);
        leanX = lerp(a.kind === 'straight' ? 0.12 : 0.06, 0, rk);
        lunge = lerp(0.34, 0, rk);
        attackScale = 1 + 0.1 * (1 - rk);
      }
    } else if (status === 'hitstun') {
      const k = clamp01(1 - opp.stateElapsedMs / Math.max(1, opp.stateDurationMs));
      const snap = lastPlayerHand === 'right' ? 1 : -1;
      leanX = -0.22 * k;
      headRX = -0.32 * k;
      headRZ = snap * 0.26 * k;
      twistY = snap * 0.12 * k;
      lunge = -0.1 * k;
      gL.x += 0.07 * k;
      gR.x -= 0.07 * k;
      gL.z -= 0.04 * k;
      gR.z -= 0.04 * k;
    } else if (status === 'guardBroken') {
      const k = clamp01(opp.stateElapsedMs / 130);
      const wob = Math.sin(animTime * 10.5);
      dazed = k;
      swayZ = 0.15 * wob * k;
      leanX = 0.1 * k;
      twistY = 0.09 * wob * k;
      headRZ = 0.22 * wob * k;
      headRX = 0.24 * k;
    } else if (status === 'ko') {
      dazed = 1;
    } else if (opp.guardLevel !== 'none') {
      // 对手摆出防守：双拳抬高护住面门
      const raise = opp.guardLevel === 'full' ? 1 : 0.6;
      gL.y += 0.07 * raise;
      gR.y += 0.07 * raise;
      gL.z += 0.05 * raise;
      gR.z += 0.05 * raise;
      leanX = 0.04 * raise;
    }

    if (dazed > 0) {
      gL.x = lerp(gL.x, 0.36, dazed);
      gL.y = lerp(gL.y, -0.06, dazed);
      gL.z = lerp(gL.z, 0.16, dazed);
      gR.x = lerp(gR.x, -0.36, dazed);
      gR.y = lerp(gR.y, -0.06, dazed);
      gR.z = lerp(gR.z, 0.16, dazed);
    }

    // ---------- KO 倒地（绕脚跟向后仰倒） ----------
    if (status === 'ko') {
      this.koT = Math.min(1, this.koT + dtSec * 2.2);
    } else if (this.koT > 0) {
      this.koT = Math.max(0, this.koT - dtSec * 6);
    }
    const koE = easeInOutCubic(this.koT);
    this.root.rotation.x = -koE * 1.46;
    this.root.position.set(0, 0.02 * koE, OPPONENT_Z - 0.32 * koE + lunge);

    this.upper.position.y = HIP_Y + bob;
    this.upper.rotation.set(leanX, twistY, swayZ);
    this.head.rotation.set(headRX, 0, headRZ);

    // ---------- 手臂两段 IK + 拳套定位 ----------
    for (const side of ['left', 'right'] as const) {
      const limb = this.limbs[side];
      const g = side === 'left' ? gL : gR;
      const dir = this.tmpDir.subVectors(g, limb.shoulder);
      let d = dir.length();
      if (d < 1e-4) {
        dir.set(0, -0.01, 0.05);
        d = dir.length();
      }
      dir.multiplyScalar(1 / d);
      const dClamped = Math.min(d, MAX_REACH);
      const glove = limb.glove;
      glove.position.copy(limb.shoulder).addScaledVector(dir, dClamped);
      glove.scale.setScalar(side === attackSide ? attackScale : 1);

      const x = (UPPER_ARM * UPPER_ARM - FORE_ARM * FORE_ARM + dClamped * dClamped) / (2 * dClamped);
      const h = Math.sqrt(Math.max(0, UPPER_ARM * UPPER_ARM - x * x));
      this.tmpPole.set(limb.sign * 0.45, -1, -0.22);
      this.tmpPerp.copy(this.tmpPole).addScaledVector(dir, -this.tmpPole.dot(dir));
      if (this.tmpPerp.lengthSq() < 1e-6) this.tmpPerp.set(limb.sign, -0.4, 0);
      this.tmpPerp.normalize();
      const elbow = this.tmpElbow
        .copy(limb.shoulder)
        .addScaledVector(dir, x)
        .addScaledVector(this.tmpPerp, h);

      placeLimb(limb.upper, limb.shoulder, elbow);
      placeLimb(limb.fore, elbow, this.tmpGloveEnd.copy(glove.position).addScaledVector(dir, -0.07));
      limb.elbow.position.copy(elbow);
    }

    // ---------- 受击闪红 ----------
    const emissive = clamp01(opp.hitFlash) * 0.85;
    for (const material of this.flashMaterials) material.emissiveIntensity = emissive;

    // ---------- 脚下投影 ----------
    this.shadow.position.set(0, 0.012, OPPONENT_Z - 0.32 * koE - 0.72 * koE + lunge * 0.8);
    this.shadow.scale.set(1 - 0.18 * koE, 1 + 1.25 * koE, 1);
    this.shadowMaterial.opacity = 0.95 - 0.22 * koE;
  }

  dispose(): void {
    disposeTree(this.root);
    disposeTree(this.shadow);
  }
}
