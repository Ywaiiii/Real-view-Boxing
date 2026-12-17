import * as THREE from 'three';
import { RING_FAR_Z, RING_HALF_W, RING_NEAR_Z, RING_ROPE_HEIGHTS } from './layout3d';
import { createBannerTexture, createCrowdTexture, createMatTexture } from './textures3d';

export interface Arena3D {
  dispose: () => void;
}

const ROPE_COLORS: readonly number[] = [0xa52a26, 0xcfc7b8, 0xb9322c];

/**
 * 3D 拳台：地垫、四角立柱与角垫、三面围绳、观众席远景与横幅、顶部聚光灯与红/琥珀轮廓光。
 * 与游戏逻辑完全无关，只负责空间与氛围。
 */
export function buildArena(scene: THREE.Scene): Arena3D {
  const group = new THREE.Group();
  group.name = 'arena3d';
  scene.add(group);

  // ---------- 地面 ----------
  const matTexture = createMatTexture();
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(7.2, 8.2),
    new THREE.MeshStandardMaterial({ map: matTexture, roughness: 0.84, metalness: 0.05 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, -2.6);
  floor.receiveShadow = true;
  group.add(floor);

  const outerFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(48, 48),
    new THREE.MeshStandardMaterial({ color: 0x06070a, roughness: 1 }),
  );
  outerFloor.rotation.x = -Math.PI / 2;
  outerFloor.position.set(0, -0.04, -6);
  group.add(outerFloor);

  // ---------- 立柱 / 角垫 / 围绳 ----------
  const metal = new THREE.MeshStandardMaterial({ color: 0x2a2d36, roughness: 0.42, metalness: 0.65 });
  const redPad = new THREE.MeshStandardMaterial({ color: 0x9c1f1c, roughness: 0.6, metalness: 0.05 });
  const amberPad = new THREE.MeshStandardMaterial({ color: 0xc08a2a, roughness: 0.6, metalness: 0.05 });
  const bone = new THREE.MeshStandardMaterial({ color: 0xb9bec8, roughness: 0.35, metalness: 0.6 });

  const postGeo = new THREE.CylinderGeometry(0.07, 0.085, 1.6, 12);
  const padGeo = new THREE.BoxGeometry(0.26, 0.84, 0.26);
  const knobGeo = new THREE.SphereGeometry(0.085, 12, 10);

  const corners: Array<{ x: number; z: number; pad: THREE.Material }> = [
    { x: -RING_HALF_W, z: RING_FAR_Z, pad: redPad },
    { x: RING_HALF_W, z: RING_FAR_Z, pad: amberPad },
    { x: -RING_HALF_W, z: RING_NEAR_Z, pad: redPad },
    { x: RING_HALF_W, z: RING_NEAR_Z, pad: amberPad },
  ];
  for (const corner of corners) {
    const post = new THREE.Mesh(postGeo, metal);
    post.position.set(corner.x, 0.8, corner.z);
    post.castShadow = true;
    group.add(post);
    const pad = new THREE.Mesh(padGeo, corner.pad);
    pad.position.set(corner.x, 0.9, corner.z);
    pad.castShadow = true;
    group.add(pad);
    for (const y of RING_ROPE_HEIGHTS) {
      const knob = new THREE.Mesh(knobGeo, bone);
      knob.position.set(corner.x, y, corner.z);
      group.add(knob);
    }
  }

  const ropeGeo = new THREE.CylinderGeometry(0.024, 0.024, 1, 8);
  const spanX = RING_HALF_W * 2;
  const spanZ = RING_NEAR_Z - RING_FAR_Z;
  const midZ = (RING_NEAR_Z + RING_FAR_Z) / 2;
  RING_ROPE_HEIGHTS.forEach((y, index) => {
    const material = new THREE.MeshStandardMaterial({
      color: ROPE_COLORS[index] ?? 0xcfc7b8,
      roughness: 0.5,
      metalness: 0.12,
    });
    // 远端围绳（对手身后）
    const far = new THREE.Mesh(ropeGeo, material);
    far.position.set(0, y, RING_FAR_Z);
    far.rotation.z = Math.PI / 2;
    far.scale.y = spanX;
    group.add(far);
    // 左右两侧围绳
    for (const side of [-1, 1]) {
      const rope = new THREE.Mesh(ropeGeo, material);
      rope.position.set(side * RING_HALF_W, y, midZ);
      rope.rotation.x = Math.PI / 2;
      rope.scale.y = spanZ;
      group.add(rope);
    }
  });

  // ---------- 远景：观众席与横幅 ----------
  const crowd = new THREE.Mesh(
    new THREE.PlaneGeometry(34, 12),
    new THREE.MeshBasicMaterial({ map: createCrowdTexture() }),
  );
  crowd.position.set(0, 4.2, -13.5);
  group.add(crowd);

  const banner = new THREE.Mesh(
    new THREE.PlaneGeometry(6.4, 1.6),
    new THREE.MeshBasicMaterial({
      map: createBannerTexture(),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  banner.position.set(0, 3.6, -9.8);
  group.add(banner);

  // ---------- 灯光（物理量纲：强度按距离衰减标定，避免过曝） ----------
  const hemi = new THREE.HemisphereLight(0x93a7cc, 0x241a12, 0.55);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0x3a4252, 0.22);
  scene.add(ambient);

  const key = new THREE.SpotLight(0xfff0dc, 70, 24, 0.58, 0.55, 1.75);
  key.position.set(0.9, 5.0, 1.8);
  key.target.position.set(0, 1.15, -2.3);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  key.shadow.camera.near = 0.8;
  key.shadow.camera.far = 16;
  scene.add(key);
  scene.add(key.target);

  const rimRed = new THREE.SpotLight(0xff5a4c, 30, 20, 0.64, 0.7, 1.7);
  rimRed.position.set(-3.5, 3.6, -1.0);
  rimRed.target.position.set(0, 1.35, -2.3);
  scene.add(rimRed);
  scene.add(rimRed.target);

  const rimAmber = new THREE.SpotLight(0xffb14a, 28, 20, 0.64, 0.7, 1.7);
  rimAmber.position.set(3.5, 3.6, -1.2);
  rimAmber.target.position.set(0, 1.35, -2.3);
  scene.add(rimAmber);
  scene.add(rimAmber.target);

  const frontFill = new THREE.PointLight(0xffe2c4, 4.5, 9, 1.9);
  frontFill.position.set(0, 2.3, 1.1);
  scene.add(frontFill);

  return {
    dispose: () => {
      scene.remove(group);
      scene.remove(hemi, ambient, key, key.target, rimRed, rimRed.target, rimAmber, rimAmber.target, frontFill);
      group.traverse((object) => {
        const mesh = object as Partial<THREE.Mesh>;
        if (mesh.geometry) mesh.geometry.dispose();
        const material = mesh.material;
        if (Array.isArray(material)) {
          for (const m of material) {
            (m as THREE.MeshStandardMaterial).map?.dispose();
            m.dispose();
          }
        } else if (material) {
          (material as THREE.MeshStandardMaterial).map?.dispose();
          material.dispose();
        }
      });
      key.shadow.map?.dispose();
    },
  };
}
