/** 第一人称 3D 拳台布局常量（世界坐标：+Z 朝镜头/玩家，对手在 -Z 方向） */
export const CAMERA_FOV = 58;
export const CAMERA_EYE_Y = 1.58;
/** 相机站在拳台近端（略高于近端围绳内侧） */
export const CAMERA_EYE_Z = 0.62;
export const CAMERA_LOOK_X = 0;
export const CAMERA_LOOK_Y = 1.3;
export const CAMERA_LOOK_Z = -2.3;

/** 对手 / 沙袋 / 拳台物件所在的纵深 */
export const OPPONENT_Z = -2.3;

export const RING_HALF_W = 3.3;
export const RING_FAR_Z = -6.1;
export const RING_NEAR_Z = 0.95;
export const RING_ROPE_HEIGHTS: readonly number[] = [0.58, 0.96, 1.34];

/** 拳套映射到相机空间时的纵向偏移（把守备位从画面中上移到中下） */
export const GLOVE_SCREEN_BIAS_Y = 0.2;

/** 拳套网格在相机空间的整体缩放（让守备位拳套在屏幕上的大小与 2D 第一人称层一致） */
export const GLOVE_WORLD_SCALE = 0.74;
