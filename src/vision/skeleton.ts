/** MediaPipe Pose 33 点模型的骨骼连线与关键点索引（独立于 tasks-vision，便于叠加层零依赖绘制） */

export const LM = {
  NOSE: 0,
  L_SHOULDER: 11,
  R_SHOULDER: 12,
  L_ELBOW: 13,
  R_ELBOW: 14,
  L_WRIST: 15,
  R_WRIST: 16,
  L_HIP: 23,
  R_HIP: 24,
} as const;

export const SKELETON_POINTS = 33;

export type BoneGroup = 'face' | 'torso' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg';

export interface Bone {
  from: number;
  to: number;
  group: BoneGroup;
}

export const SKELETON_BONES: readonly Bone[] = [
  { from: 0, to: 1, group: 'face' },
  { from: 1, to: 2, group: 'face' },
  { from: 2, to: 3, group: 'face' },
  { from: 3, to: 7, group: 'face' },
  { from: 0, to: 4, group: 'face' },
  { from: 4, to: 5, group: 'face' },
  { from: 5, to: 6, group: 'face' },
  { from: 6, to: 8, group: 'face' },
  { from: 9, to: 10, group: 'face' },

  { from: 11, to: 12, group: 'torso' },
  { from: 11, to: 23, group: 'torso' },
  { from: 12, to: 24, group: 'torso' },
  { from: 23, to: 24, group: 'torso' },

  { from: 11, to: 13, group: 'leftArm' },
  { from: 13, to: 15, group: 'leftArm' },
  { from: 15, to: 17, group: 'leftArm' },
  { from: 15, to: 19, group: 'leftArm' },
  { from: 15, to: 21, group: 'leftArm' },
  { from: 17, to: 19, group: 'leftArm' },

  { from: 12, to: 14, group: 'rightArm' },
  { from: 14, to: 16, group: 'rightArm' },
  { from: 16, to: 18, group: 'rightArm' },
  { from: 16, to: 20, group: 'rightArm' },
  { from: 16, to: 22, group: 'rightArm' },
  { from: 18, to: 20, group: 'rightArm' },

  { from: 23, to: 25, group: 'leftLeg' },
  { from: 25, to: 27, group: 'leftLeg' },
  { from: 27, to: 29, group: 'leftLeg' },
  { from: 29, to: 31, group: 'leftLeg' },
  { from: 27, to: 31, group: 'leftLeg' },

  { from: 24, to: 26, group: 'rightLeg' },
  { from: 26, to: 28, group: 'rightLeg' },
  { from: 28, to: 30, group: 'rightLeg' },
  { from: 30, to: 32, group: 'rightLeg' },
  { from: 28, to: 32, group: 'rightLeg' },
];
