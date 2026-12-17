import type { PosePoint } from '../../src/vision/types';

/** 合成姿态夹具（仅用于单元测试校准识别算法，不参与任何运行时逻辑） */
export const FIXTURE_ASPECT = 4 / 3;

export type Vec3 = [number, number, number];

// 相对肩关节的世界坐标偏移（米）：x 轴正方向为“朝躯干中线内收”，左右手用 inwardSign 翻转
const GUARD_ELBOW: Vec3 = [0.02, 0.24, -0.08];
const GUARD_WRIST: Vec3 = [0.1, -0.07, -0.2];
const PUNCH_ELBOW: Vec3 = [0.01, 0.02, -0.28];
const PUNCH_WRIST: Vec3 = [0.02, -0.01, -0.56];
const DOWN_ELBOW: Vec3 = [0.0, 0.28, 0.0];
const DOWN_WRIST: Vec3 = [0.0, 0.55, -0.02];
// 勾拳击打点：拳头从本侧沿水平弧线摆过中线（屈肘、肘略低于腕、略抬到下巴高度）
const HOOK_WRIST: Vec3 = [0.32, -0.05, -0.16];
const HOOK_ELBOW_NEUTRAL: Vec3 = [0.1, 0.22, -0.08];
const HOOK_ELBOW_FORWARD: Vec3 = [0.16, 0.03, -0.26];

export interface PoseVisibility {
  leftShoulder?: number;
  rightShoulder?: number;
  leftElbow?: number;
  rightElbow?: number;
  leftWrist?: number;
  rightWrist?: number;
  hips?: number;
}

export interface PoseOptions {
  /** 0 = 格挡预备（屈肘收拳），1 = 直拳完全前伸 */
  leftPunch?: number;
  rightPunch?: number;
  /** 0 = 格挡，1 = 手臂自然下垂（与 punch 同时使用时先下垂再前伸） */
  leftDown?: number;
  rightDown?: number;
  /** 0 = 格挡预备，1 = 勾拳横摆到击打点（屈肘掠过中线） */
  leftHook?: number;
  rightHook?: number;
  /** 勾拳时肘部前顶程度：0 = 不前顶（仅横摆），1 = 充分前顶；默认 1 */
  leftHookElbow?: number;
  rightHookElbow?: number;
  /**
   * 自定义直拳终点（相对肩关节，局部坐标：x 朝躯干中线为正）。
   * 用于模拟真实相机下“朝镜头出拳”被 MediaPipe 低估伸展/深度时的姿态。
   */
  punchElbow?: Vec3;
  punchWrist?: Vec3;
  /** 世界系肩关节 z 偏移（米；负 = 更靠近摄像头），用于模拟肩部转动自由度 */
  leftShoulderZ?: number;
  rightShoulderZ?: number;
  /** 躯干整体横向位移（米；镜像画面：正 = 画面右侧，负 = 画面左侧） */
  shiftX?: number;
  visibility?: PoseVisibility;
  /** 世界坐标抖动幅度（米） */
  noise?: number;
  seed?: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lerp3(a: Vec3, b: Vec3, k: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

function armPose(
  punch: number,
  down: number,
  hook: number,
  hookElbow: number,
  inward: number,
  punchTarget: { elbow: Vec3; wrist: Vec3 } = { elbow: PUNCH_ELBOW, wrist: PUNCH_WRIST },
): { elbow: Vec3; wrist: Vec3 } {
  let elbow = lerp3(GUARD_ELBOW, DOWN_ELBOW, down);
  let wrist = lerp3(GUARD_WRIST, DOWN_WRIST, down);
  if (punch > 0) {
    elbow = lerp3(elbow, punchTarget.elbow, punch);
    wrist = lerp3(wrist, punchTarget.wrist, punch);
  }
  if (hook > 0) {
    const elbowTarget = lerp3(HOOK_ELBOW_NEUTRAL, HOOK_ELBOW_FORWARD, hookElbow);
    elbow = lerp3(elbow, elbowTarget, hook);
    wrist = lerp3(wrist, HOOK_WRIST, hook);
  }
  elbow = [elbow[0] * inward, elbow[1], elbow[2]];
  wrist = [wrist[0] * inward, wrist[1], wrist[2]];
  return { elbow, wrist };
}

export interface PoseFrame {
  landmarks: PosePoint[];
  worldLandmarks: PosePoint[];
}

/**
 * 生成一帧与 MediaPipe Pose 33 点布局一致的合成姿态。
 * 世界坐标：肩关节 y=0，髋 y=+0.45（躯干 0.45m），z 负方向朝向摄像头；
 * 图像坐标：镜像后 x=0.5 居中，肩宽在 4:3 画面中约 0.22。
 */
export function buildPose(options: PoseOptions = {}): PoseFrame {
  const shiftX = options.shiftX ?? 0;
  const rnd = mulberry32(options.seed ?? 12345);
  const noiseAt = (axis: number): number => {
    const amp = options.noise ?? 0;
    if (amp <= 0) return 0;
    return (rnd() * 2 - 1) * amp + (rnd() - 0.5) * amp * (axis === 2 ? 0.6 : 0);
  };
  const vis = options.visibility ?? {};
  const landmarks: PosePoint[] = [];
  const worldLandmarks: PosePoint[] = [];
  for (let i = 0; i < 33; i += 1) {
    landmarks.push({ x: 0.5, y: 0.5, z: 0, visibility: 0 });
    worldLandmarks.push({ x: 0, y: 0, z: 0, visibility: 0 });
  }

  const imgX = (worldX: number): number => 1 - (0.5 + worldX * 0.6);
  const imgY = (worldY: number): number => 0.4 + worldY * 0.8;
  const put = (
    index: number,
    [wx, wy, wz]: Vec3,
    visibility: number,
  ): void => {
    const nx = noiseAt(0);
    const ny = noiseAt(1);
    const nz = noiseAt(2);
    const x = wx + nx;
    const y = wy + ny;
    const z = wz + nz;
    // 图像噪声按世界噪声同比例映射到画面
    landmarks[index] = {
      x: imgX(wx + nx),
      y: imgY(wy + ny),
      z: -z * 0.6,
      visibility,
    };
    worldLandmarks[index] = { x, y, z, visibility };
  };

  const shoulderY = 0;
  const hipY = 0.45;
  const leftShZ = options.leftShoulderZ ?? 0;
  const rightShZ = options.rightShoulderZ ?? 0;
  put(11, [-0.18 + shiftX, shoulderY, leftShZ], vis.leftShoulder ?? 1);
  put(12, [0.18 + shiftX, shoulderY, rightShZ], vis.rightShoulder ?? 1);
  put(23, [-0.1 + shiftX, hipY, 0], vis.hips ?? 1);
  put(24, [0.1 + shiftX, hipY, 0], vis.hips ?? 1);

  const punchTarget =
    options.punchElbow && options.punchWrist
      ? { elbow: options.punchElbow, wrist: options.punchWrist }
      : undefined;
  const left = armPose(
    options.leftPunch ?? 0,
    options.leftDown ?? 0,
    options.leftHook ?? 0,
    options.leftHookElbow ?? 1,
    1,
    punchTarget,
  );
  const right = armPose(
    options.rightPunch ?? 0,
    options.rightDown ?? 0,
    options.rightHook ?? 0,
    options.rightHookElbow ?? 1,
    -1,
    punchTarget,
  );

  const lSh: Vec3 = [-0.18 + shiftX, shoulderY, leftShZ];
  const rSh: Vec3 = [0.18 + shiftX, shoulderY, rightShZ];
  put(13, [lSh[0] + left.elbow[0], lSh[1] + left.elbow[1], lSh[2] + left.elbow[2]], vis.leftElbow ?? 1);
  put(15, [lSh[0] + left.wrist[0], lSh[1] + left.wrist[1], lSh[2] + left.wrist[2]], vis.leftWrist ?? 1);
  put(14, [rSh[0] + right.elbow[0], rSh[1] + right.elbow[1], rSh[2] + right.elbow[2]], vis.rightElbow ?? 1);
  put(16, [rSh[0] + right.wrist[0], rSh[1] + right.wrist[1], rSh[2] + right.wrist[2]], vis.rightWrist ?? 1);

  // 头部关键点（鼻子 0），供画面/调试完整
  put(0, [0 + shiftX, -0.22, -0.05], 1);

  return { landmarks, worldLandmarks };
}
