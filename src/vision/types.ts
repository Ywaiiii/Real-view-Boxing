/** 统一的动作事件类型：识别模块的唯一输出协议 */
export type ActionEventType =
  | 'PUNCH_LEFT'
  | 'PUNCH_RIGHT'
  | 'HOOK_LEFT'
  | 'HOOK_RIGHT'
  | 'GUARD'
  | 'DODGE_LEFT'
  | 'DODGE_RIGHT';

export const ACTION_EVENT_TYPES: readonly ActionEventType[] = [
  'PUNCH_LEFT',
  'PUNCH_RIGHT',
  'HOOK_LEFT',
  'HOOK_RIGHT',
  'GUARD',
  'DODGE_LEFT',
  'DODGE_RIGHT',
];

export const ACTION_LABELS: Record<ActionEventType, { zh: string; en: string }> = {
  PUNCH_LEFT: { zh: '左直拳', en: 'PUNCH_LEFT' },
  PUNCH_RIGHT: { zh: '右直拳', en: 'PUNCH_RIGHT' },
  HOOK_LEFT: { zh: '左勾拳', en: 'HOOK_LEFT' },
  HOOK_RIGHT: { zh: '右勾拳', en: 'HOOK_RIGHT' },
  GUARD: { zh: '双手格挡', en: 'GUARD' },
  DODGE_LEFT: { zh: '左侧闪避', en: 'DODGE_LEFT' },
  DODGE_RIGHT: { zh: '右侧闪避', en: 'DODGE_RIGHT' },
};

/** MediaPipe 关键点的结构子集（图像归一化坐标或世界坐标均可） */
export interface PosePoint {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export type ActionSide = 'left' | 'right';

/** 触发瞬间的证据数值，用于调试面板与事件日志 */
export interface ActionMetrics {
  /** 出拳/勾拳：3D 腕速（躯干长度/秒）；闪避：峰值横移速度（肩宽/秒）；格挡：0 */
  speed: number;
  /** 出拳/勾拳：肘伸展比 0..1；格挡：双手平均伸展比；闪避：0 */
  extension: number;
  /** 直拳：时间窗内伸展增幅；勾拳：时间窗内横摆幅度（肩宽）；格挡：最小抬高幅度（躯干）；闪避：横移幅度（肩宽） */
  amplitude: number;
  /** 直拳：手腕领先肩部的前向距离（躯干）；勾拳：击打点向内坐标（肩宽，正 = 越过中线）；闪避：相对基线偏移（肩宽，左负右正） */
  displacement: number;
  /** 参与判定的关键点最低可见度 0..1 */
  visibility: number;
}

export interface ActionEvent {
  /** 每次出拳/动作事件的唯一 ID（由识别器实例标签 + 实例内递增序号组成，reset 后也不复用） */
  id: string;
  type: ActionEventType;
  /** 与识别循环同一个时钟（performance.now 毫秒） */
  timestamp: number;
  /** 0..1，越接近 1 说明动作越充分 */
  confidence: number;
  side: ActionSide | null;
  metrics: ActionMetrics;
}

export interface ActionCounts {
  PUNCH_LEFT: number;
  PUNCH_RIGHT: number;
  HOOK_LEFT: number;
  HOOK_RIGHT: number;
  GUARD: number;
  DODGE_LEFT: number;
  DODGE_RIGHT: number;
}

export type HandPhase = 'inactive' | 'cooldown' | 'extended' | 'ready';

export interface HandDebugState {
  valid: boolean;
  /** 镜像画面归一化坐标（左上角原点，0..1） */
  wristX: number;
  wristY: number;
  wristZ: number;
  /** 肩/肘/腕最小可见度 */
  visibility: number;
  /** 3D 手腕速度，躯干长度/秒 */
  speed: number;
  /** 朝向摄像头的前向速度，躯干长度/秒 */
  forwardSpeed: number;
  /** 画面内手腕速度，肩宽/秒 */
  imgSpeed: number;
  /** 肘伸展比 0..1（1 = 手臂完全伸直） */
  extension: number;
  /** 相对时间窗内最小伸展值的增幅 */
  extensionAmp: number;
  /** 肩到腕 3D 距离 / 躯干长度 */
  reach: number;
  /** 手腕领先肩部的前向距离 / 躯干长度 */
  forward: number;
  /** 手腕高出肩线的幅度 / 躯干长度（负值表示低于肩线） */
  rise: number;
  /** 肘关节角度（度），180 = 完全伸直 */
  elbowAngle: number;
  guardHigh: boolean;
  punchArmed: boolean;
  punchPhase: HandPhase;
  cooldownLeftMs: number;
  /** 手腕相对肩中线的向内坐标（肩宽；正 = 越过中线，左拳向右 / 右拳向左） */
  inward: number;
  /** 向内横摆速度（肩宽/秒，正 = 朝中线摆动） */
  lateralSpeed: number;
  /** 时间窗内向内横移幅度（肩宽） */
  inwardAmp: number;
  /** 肘关节前摆幅度：时间窗内肘部向前顶出的增量（躯干长度） */
  elbowDrive: number;
  /** 肩部转动：出拳侧肩相对另一侧肩的前伸 / 躯干长度 */
  shoulderTwist: number;
  hookArmed: boolean;
  hookPhase: HandPhase;
  hookCooldownLeftMs: number;
}

export interface VisionDebugState {
  timestamp: number;
  /** 当前帧是否检测到人体关键点 */
  poseVisible: boolean;
  /** 肩部可见度与骨架尺度是否足以做识别 */
  bodyValid: boolean;
  bodyConfidence: number;
  /** 肩宽（按画面高度归一的各向同性单位） */
  shoulderWidth: number;
  guardLevel: 'none' | 'half' | 'full';
  guardRawLevel: 'none' | 'half' | 'full';
  guardConfidence: number;
  guardHoldProgress: number;
  /** 躯干相对站姿基线的偏移，肩宽倍数（镜像画面：左负右正） */
  torsoOffset: number;
  /** 躯干横移速度，肩宽/秒（左负右正） */
  torsoSpeed: number;
  dodgeArmed: boolean;
  dodgeCooldownLeftMs: number;
  currentAction: ActionEventType | null;
  currentActionAgeMs: number;
  lastConfidence: number;
  counts: ActionCounts;
  left: HandDebugState;
  right: HandDebugState;
}

export type RecognitionStatus =
  | 'idle'
  | 'model-loading'
  | 'ready'
  | 'no-person'
  | 'tracking'
  | 'low-confidence'
  | 'error';

export const RECOGNITION_STATUS_LABELS: Record<RecognitionStatus, string> = {
  idle: '待机 · 摄像头未开启',
  'model-loading': '模型加载中…',
  ready: '就绪 · 等待首帧识别',
  'no-person': '未检测到人体',
  tracking: '正在追踪人体',
  'low-confidence': '人体关键点置信度过低',
  error: '识别出错',
};

/** 对局 HUD 用的短标签 */
export const RECOGNITION_STATUS_SHORT: Record<RecognitionStatus, string> = {
  idle: '待机',
  'model-loading': '模型加载中',
  ready: '等待首帧',
  'no-person': '未检测到人体',
  tracking: '正在追踪',
  'low-confidence': '置信度低',
  error: '识别出错',
};

export type ModelStatus = 'idle' | 'loading' | 'ready' | 'error';
export type PoseDelegate = 'GPU' | 'CPU';

export function createEmptyCounts(): ActionCounts {
  return {
    PUNCH_LEFT: 0,
    PUNCH_RIGHT: 0,
    HOOK_LEFT: 0,
    HOOK_RIGHT: 0,
    GUARD: 0,
    DODGE_LEFT: 0,
    DODGE_RIGHT: 0,
  };
}

export function cloneHandDebug(src: HandDebugState): HandDebugState {
  return { ...src };
}

export function cloneVisionDebug(src: VisionDebugState): VisionDebugState {
  return {
    ...src,
    counts: { ...src.counts },
    left: { ...src.left },
    right: { ...src.right },
  };
}
