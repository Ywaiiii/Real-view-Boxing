import * as THREE from 'three';

export const UP_AXIS = new THREE.Vector3(0, 1, 0);

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

export function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function cssColor(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

export function smoothToward(current: number, target: number, dtSec: number, tauSec: number): number {
  if (tauSec <= 0) return target;
  const k = 1 - Math.exp(-Math.max(0, dtSec) / tauSec);
  return current + (target - current) * k;
}

const _limbDir = new THREE.Vector3();

/** 把单位高度（height=1）的肢体圆柱从 from 摆到 to，半径由几何体自带 */
export function placeLimb(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3): void {
  _limbDir.subVectors(to, from);
  const len = _limbDir.length();
  if (len < 1e-5) {
    mesh.visible = false;
    return;
  }
  mesh.visible = true;
  mesh.position.copy(from).addScaledVector(_limbDir, 0.5);
  _limbDir.multiplyScalar(1 / len);
  mesh.quaternion.setFromUnitVectors(UP_AXIS, _limbDir);
  mesh.scale.set(1, len, 1);
}

/** 释放一棵子树上的几何体、材质与贴图 */
export function disposeTree(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as Partial<THREE.Mesh> & Partial<THREE.Sprite>;
    if (mesh.isSprite && mesh.material) {
      disposeMaterial(mesh.material);
      return;
    }
    if (mesh.geometry) mesh.geometry.dispose();
    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        for (const material of mesh.material) disposeMaterial(material);
      } else {
        disposeMaterial(mesh.material);
      }
    }
  });
}

function disposeMaterial(material: THREE.Material): void {
  const map = (material as THREE.MeshStandardMaterial).map;
  if (map) map.dispose();
  material.dispose();
}
