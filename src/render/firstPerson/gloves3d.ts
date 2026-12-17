import * as THREE from 'three';
import type { GloveRuntime } from '../../vision/glove/GloveRuntime';
import {
  createGloveDisplayState,
  resetGloveDisplayState,
  stepGloveDisplay,
  type GloveDisplayState,
} from '../../vision/glove/gloveDisplay';
import { GLOVE_SIDES, type GloveSide } from '../../vision/glove/GloveTracker';
import { clamp01, disposeTree, placeLimb, smoothToward } from './helpers3d';
import { GLOVE_SCREEN_BIAS_Y, GLOVE_WORLD_SCALE } from './layout3d';

interface GloveRig {
  root: THREE.Group;
  forearm: THREE.Mesh;
  state: GloveDisplayState;
  sign: number;
  /** 追踪丢失后整体滑出画面底部的程度 0..1 */
  hide: number;
}

/**
 * 第一人称 3D 拳套（挂在相机下，按相机空间摆放）：
 * - 数据源与 2D 第一人称层完全相同：每帧对左右手 sample → stepGloveDisplay → noteRendered，
 *   真实手腕一动，同侧拳套下一渲染帧就动，与识别/判定无关；
 * - 归一化拳套平面 (x, y, depth, rotation, scale) 直接映射到相机空间：
 *   x/y 决定视锥内的屏幕位置（与 2D 归一化坐标一致），depth 决定离眼睛的远近（守备近、出拳远伸向对手），
 *   rotation 绕视线轴旋转，scale 来自深度；未追踪时平滑回到底部守备位并滑出画面；
 * - 外观对齐 2D 第一人称层：红色拳面朝镜头、拇指朝内、白色腕带在下方、前臂向画面下外侧延伸。
 */
export class PlayerGloves3D {
  readonly group = new THREE.Group();

  private readonly runtime: GloveRuntime;
  private readonly rigs: Record<GloveSide, GloveRig>;
  private fovRad: number;
  private aspect: number;
  private visible = false;
  private lastAt = 0;

  private readonly scratchElbow = new THREE.Vector3();
  private readonly scratchCuffEnd = new THREE.Vector3();

  constructor(runtime: GloveRuntime, options: { fov: number; aspect: number }) {
    this.runtime = runtime;
    this.fovRad = THREE.MathUtils.degToRad(options.fov);
    this.aspect = options.aspect;
    this.group.name = 'playerGloves3d';

    const leather = new THREE.MeshStandardMaterial({
      color: 0xff4b44,
      roughness: 0.34,
      metalness: 0.06,
    });
    const leatherDark = new THREE.MeshStandardMaterial({
      color: 0xb01d1e,
      roughness: 0.42,
      metalness: 0.05,
    });
    const wrap = new THREE.MeshStandardMaterial({ color: 0xf4f2ed, roughness: 0.72 });
    const wrapShade = new THREE.MeshStandardMaterial({ color: 0xc9ccd2, roughness: 0.76 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xd99a6c, roughness: 0.66 });

    const mainGeo = new THREE.SphereGeometry(0.105, 24, 18);
    const rimGeo = new THREE.SphereGeometry(0.108, 20, 16);
    const thumbGeo = new THREE.SphereGeometry(0.046, 14, 12);
    const cuffGeo = new THREE.CylinderGeometry(0.086, 0.08, 0.115, 18);
    const bandGeo = new THREE.CylinderGeometry(0.082, 0.082, 0.04, 18);
    const forearmGeo = new THREE.CylinderGeometry(0.088, 0.052, 1, 14);

    const makeRig = (side: GloveSide): GloveRig => {
      const sign = side === 'left' ? 1 : -1;
      const root = new THREE.Group();
      root.name = `glove3d-${side}`;

      // 深色底衬（略大的后层，形成 2D 里那圈深红外缘）
      const rim = new THREE.Mesh(rimGeo, leatherDark);
      rim.scale.set(1.02, 1.05, 0.98);
      rim.position.set(0, 0.004, 0.014);
      root.add(rim);

      // 红色拳面朝镜头
      const main = new THREE.Mesh(mainGeo, leather);
      main.scale.set(1.0, 1.04, 1.06);
      main.position.set(0, 0, 0.004);
      main.castShadow = true;
      root.add(main);

      // 拇指（始终朝向画面内侧 / 中线）
      const thumb = new THREE.Mesh(thumbGeo, leather);
      thumb.scale.set(0.86, 1.16, 1.12);
      thumb.position.set(sign * 0.092, -0.012, 0.012);
      thumb.castShadow = true;
      root.add(thumb);

      // 白色腕带在拳套下方，略微朝下后方倾斜
      const cuff = new THREE.Mesh(cuffGeo, wrap);
      cuff.rotation.x = -0.18;
      cuff.position.set(0, -0.112, 0.006);
      root.add(cuff);

      const band = new THREE.Mesh(bandGeo, wrapShade);
      band.rotation.x = -0.18;
      band.position.set(0, -0.163, 0.016);
      root.add(band);

      this.group.add(root);

      const forearm = new THREE.Mesh(forearmGeo, skin);
      forearm.castShadow = true;
      this.group.add(forearm);

      return {
        root,
        forearm,
        state: createGloveDisplayState(side),
        sign,
        hide: 1,
      };
    };

    this.rigs = { left: makeRig('left'), right: makeRig('right') };
    this.applyRestPose();
  }

  setViewport(fovRad: number, aspect: number): void {
    this.fovRad = fovRad;
    this.aspect = aspect;
  }

  reset(): void {
    for (const side of GLOVE_SIDES) {
      resetGloveDisplayState(this.rigs[side].state, side);
      this.rigs[side].hide = 1;
    }
    this.lastAt = 0;
    this.visible = false;
    this.applyRestPose();
  }

  /** 每个渲染帧调用；nowMs 必须与 VisionLoop / GloveRuntime 同一时钟（performance.now） */
  update(nowMs: number, active: boolean): void {
    if (!active) {
      if (this.visible) this.reset();
      return;
    }
    const dt = this.lastAt > 0 ? Math.min(Math.max(nowMs - this.lastAt, 0), 100) : 16;
    this.lastAt = nowMs;
    this.visible = true;
    const dtSec = dt / 1000;

    for (const side of GLOVE_SIDES) {
      const rig = this.rigs[side];
      // sample 返回内部复用对象：只在本轮同步读取
      const sample = this.runtime.sample(side, nowMs);
      stepGloveDisplay(rig.state, side, sample, dt);
      rig.hide = smoothToward(rig.hide, rig.state.tracking ? 0 : 1, dtSec, rig.state.tracking ? 0.07 : 0.12);
    }
    this.runtime.noteRendered(nowMs);
    this.applyTransforms();
  }

  dispose(): void {
    disposeTree(this.group);
    this.group.removeFromParent();
  }

  private applyRestPose(): void {
    for (const side of GLOVE_SIDES) {
      const rig = this.rigs[side];
      rig.root.visible = false;
      rig.forearm.visible = false;
    }
  }

  private applyTransforms(): void {
    const tanHalf = Math.tan(this.fovRad / 2);
    for (const side of GLOVE_SIDES) {
      const rig = this.rigs[side];
      const state = rig.state;
      // 2D 拳套平面坐标 → 第一人称相机空间：
      // - 守备位直接按归一化 (x, y) 落在视锥内（与 2D 第一人称层同位置）；
      // - 直拳：depth 升高（拳套伸向对手）；勾拳：拳头横摆越过中线（|x-0.5| 明显变大）时也前伸一段；
      // - 拳套越前伸，横向越向画面中线汇聚（伸向对手面门/胸口的透视汇聚），避免在己方外侧凭空挥空。
      const depthRaw = clamp01(state.depth);
      const depthK = clamp01((depthRaw - 0.3) / 0.42);
      const sweepK = clamp01((Math.abs(state.x - 0.5) - 0.16) / 0.08);
      const hookK = sweepK * (1 - depthK);
      const effDepth = clamp01(depthRaw + hookK * 0.44);
      const projectK = clamp01((effDepth - 0.26) / 0.24);
      const sx = 0.5 + (state.x - 0.5) * (1 - 0.86 * projectK);
      const sy = state.y + GLOVE_SCREEN_BIAS_Y + rig.hide * 1.05;
      const dist = 0.72 + effDepth * 1.28;
      const halfH = tanHalf * dist;
      const halfW = halfH * this.aspect;
      const cx = (sx - 0.5) * 2 * halfW;
      const cy = (0.5 - sy) * 2 * halfH;
      const cz = -dist;
      const sc = state.scale * GLOVE_WORLD_SCALE;

      rig.root.position.set(cx, cy, cz);
      rig.root.rotation.set(0.3, 0, -state.rotation);
      rig.root.scale.setScalar(sc);
      rig.root.visible = rig.hide < 0.995;

      // 前臂：从腕带向下外侧延伸，保持与拳套相近的纵深（避免近大远小把前臂放大成巨柱）
      const reach = 0.72 + 0.25 * effDepth;
      this.scratchElbow.set(
        cx + rig.sign * 0.36 * reach,
        cy - 1.15 * reach,
        cz + 0.05 * reach,
      );
      this.scratchCuffEnd.set(cx, cy - 0.13 * sc, cz + 0.03 * sc);
      placeLimb(rig.forearm, this.scratchCuffEnd, this.scratchElbow);
      rig.forearm.visible = rig.root.visible;
    }
  }
}
