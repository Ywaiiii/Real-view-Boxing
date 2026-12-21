/** 识别阈值与平滑参数（全部可配置，测试页可实时调整） */
export interface ActionRecognizerConfig {
  // 通用
  /** 肩/肘/腕最低可见度 */
  minVisibility: number;
  /** 双肩最低可见度（低于则视为躯干不可用） */
  minBodyVisibility: number;
  minShoulderWidth: number;
  maxShoulderWidth: number;
  /** 速度计算的回看时间窗（毫秒） */
  speedWindowMs: number;
  /** 动作前后变化（伸展/横移）的时间窗（毫秒） */
  preWindowMs: number;

  // 出拳（阈值按真实摄像头下 MediaPipe 对“朝镜头出拳”的深度/伸展估计校准，
  // 并保留关节自由度辅助通道：伸展比略低但肘部前摆或肩部内转达标时同样判为直拳）
  /** 肘伸展比阈值 */
  punchExtMin: number;
  /**
   * 直拳辅助通道的最低伸展比：伸展比落在 [punchAssistExtMin, punchExtMin) 时，
   * 需同时满足肘部前摆或肩部内转（关节自由度）才判为直拳
   */
  punchAssistExtMin: number;
  /** 时间窗内伸展增幅阈值 */
  punchExtDeltaMin: number;
  /** 收拳低于该伸展比后可再次触发 */
  punchRearmExt: number;
  /** 肩到腕 3D 距离 / 躯干长度 */
  punchReachMin: number;
  /** 手腕领先肩部的前向距离 / 躯干长度 */
  punchForwardMin: number;
  /** 出拳时手腕相对肩线的最低高度（躯干，负值允许略低于肩） */
  punchWristMinRise: number;
  /** 3D 腕速阈值（躯干长度/秒） */
  punchSpeedMin: number;
  /** 朝向摄像头的前向速度阈值（躯干长度/秒） */
  punchForwardSpeedMin: number;
  /** 画面内速度备选阈值（肩宽/秒），斜向出拳时生效 */
  punchImgSpeedMin: number;
  /**
   * 腕速达标的短暂记忆窗口（毫秒）：低帧率下速度峰值可能比位置确认（reach/前伸/伸展）
   * 早一帧到达；窗口内几何条件补齐时仍按出拳判定，避免“拳头已到位但速度已回落”漏判
   */
  punchSpeedMemoryMs: number;
  punchCooldownMs: number;

  // 勾拳（屈肘 + 向内横摆弧线 + 肩/肘关节驱动）
  /** 勾拳允许的最小肘伸展比 */
  hookMinExt: number;
  /** 勾拳允许的最大肘伸展比（超过视为直拳，须低于 punchExtMin 避免重叠） */
  hookMaxExt: number;
  /** 勾拳手腕相对肩线的最低高度（躯干，负值允许略低于肩） */
  hookMinRise: number;
  /** 勾拳手腕相对肩线的最高高度（躯干） */
  hookMaxRise: number;
  /** 勾拳手腕领先肩部的最小前向距离（躯干） */
  hookMinForward: number;
  /**
   * 勾拳允许的最大前向速度（躯干长度/秒）：勾拳是横向弧线，拳头不向前急刺；
   * 朝镜头出拳（直拳）前向速度远高于此上限，避免直拳被抢先误判为勾拳
   */
  hookMaxForwardSpeed: number;
  /** 勾拳 3D 腕速阈值（躯干长度/秒） */
  hookSpeedMin: number;
  /** 向内横摆速度阈值（肩宽/秒） */
  hookLateralSpeedMin: number;
  /** 时间窗内向内横移幅度阈值（肩宽） */
  hookLateralAmpMin: number;
  /** 预备窗内拳头必须停留在本侧的向内坐标上限（负值 = 未过中线） */
  hookChamberInwardMax: number;
  /** 击打瞬间向内坐标下限（正 = 越过中线，负值允许略未过线） */
  hookImpactInwardMin: number;
  /** 收拳回到本侧且屈肘低于此坐标后重新武装 */
  hookRearmInward: number;
  /** 肩部转动自由度：出拳侧肩前伸 / 躯干长度 */
  hookMinShoulderTwist: number;
  /** 肘前摆自由度：肘部向前顶出增量 / 躯干长度 */
  hookMinElbowDrive: number;
  hookCooldownMs: number;

  // 格挡
  guardHoldMs: number;
  guardReleaseMs: number;
  guardCooldownMs: number;
  guardMinRise: number;
  guardMaxRise: number;
  /** 手腕离躯干中线的最大水平距离（肩宽倍数） */
  guardMaxCenterOffset: number;
  /** 高位格挡允许的最大肘伸展比 */
  guardMaxExt: number;
  /** 手腕领先肩部的最小前向距离 / 躯干长度 */
  guardMinForward: number;
  /** 手肘低于手腕的最小幅度 / 躯干图像高度 */
  guardMinElbowDrop: number;

  // 闪避
  dodgeMinOffset: number;
  dodgeMinSpeed: number;
  dodgeMinAmplitude: number;
  dodgeRearmOffset: number;
  dodgeCooldownMs: number;
  dodgeWindowMs: number;
  dodgeBaselineTauMs: number;

  // 平滑滤波
  filterMinCutoff: number;
  filterBeta: number;
  filterDerivativeCutoff: number;
}

export const DEFAULT_RECOGNIZER_CONFIG: ActionRecognizerConfig = {
  minVisibility: 0.55,
  minBodyVisibility: 0.55,
  minShoulderWidth: 0.06,
  maxShoulderWidth: 0.9,
  speedWindowMs: 90,
  preWindowMs: 420,

  punchExtMin: 0.86,
  punchAssistExtMin: 0.76,
  punchExtDeltaMin: 0.08,
  punchRearmExt: 0.82,
  punchReachMin: 0.75,
  punchForwardMin: 0.42,
  punchWristMinRise: -0.45,
  punchSpeedMin: 1.2,
  punchForwardSpeedMin: 0.35,
  punchImgSpeedMin: 1.5,
  punchSpeedMemoryMs: 160,
  punchCooldownMs: 320,

  hookMinExt: 0.25,
  hookMaxExt: 0.82,
  hookMinRise: -0.3,
  hookMaxRise: 0.75,
  hookMinForward: 0.06,
  hookMaxForwardSpeed: 0.3,
  hookSpeedMin: 0.85,
  hookLateralSpeedMin: 0.9,
  hookLateralAmpMin: 0.22,
  hookChamberInwardMax: -0.06,
  hookImpactInwardMin: -0.08,
  hookRearmInward: -0.08,
  hookMinShoulderTwist: 0.06,
  hookMinElbowDrive: 0.05,
  hookCooldownMs: 360,

  guardHoldMs: 160,
  guardReleaseMs: 200,
  guardCooldownMs: 300,
  guardMinRise: -0.08,
  guardMaxRise: 0.85,
  guardMaxCenterOffset: 0.85,
  guardMaxExt: 0.82,
  guardMinForward: 0.1,
  guardMinElbowDrop: 0.12,

  dodgeMinOffset: 0.4,
  dodgeMinSpeed: 1.0,
  dodgeMinAmplitude: 0.28,
  dodgeRearmOffset: 0.18,
  dodgeCooldownMs: 450,
  dodgeWindowMs: 320,
  dodgeBaselineTauMs: 1400,

  filterMinCutoff: 1.4,
  filterBeta: 1.8,
  filterDerivativeCutoff: 1.0,
};

export type RecognizerPresetId = 'sensitive' | 'standard' | 'strict';

export interface RecognizerPreset {
  id: RecognizerPresetId;
  label: string;
  hint: string;
  overrides: Partial<ActionRecognizerConfig>;
}

export const RECOGNIZER_PRESETS: readonly RecognizerPreset[] = [
  {
    id: 'sensitive',
    label: '灵敏',
    hint: '更容易触发，适合光线一般或动作幅度较小',
    overrides: {
      minVisibility: 0.45,
      punchExtMin: 0.82,
      punchAssistExtMin: 0.72,
      punchExtDeltaMin: 0.06,
      punchRearmExt: 0.78,
      punchReachMin: 0.68,
      punchForwardMin: 0.38,
      punchSpeedMin: 0.9,
      punchForwardSpeedMin: 0.25,
      punchImgSpeedMin: 1.2,
      punchCooldownMs: 260,
      hookMinExt: 0.2,
      hookMaxExt: 0.8,
      hookMinRise: -0.4,
      hookMaxRise: 0.85,
      hookMinForward: 0.03,
      hookMaxForwardSpeed: 0.35,
      hookSpeedMin: 0.6,
      hookLateralSpeedMin: 0.65,
      hookLateralAmpMin: 0.16,
      hookChamberInwardMax: -0.02,
      hookImpactInwardMin: -0.14,
      hookRearmInward: -0.04,
      hookMinShoulderTwist: 0.03,
      hookMinElbowDrive: 0.03,
      hookCooldownMs: 300,
      guardHoldMs: 110,
      guardCooldownMs: 240,
      dodgeMinOffset: 0.32,
      dodgeMinSpeed: 0.75,
      dodgeMinAmplitude: 0.22,
      dodgeCooldownMs: 380,
      filterMinCutoff: 2.2,
    },
  },
  {
    id: 'standard',
    label: '标准',
    hint: '默认参数，兼顾准确率与手感',
    overrides: {},
  },
  {
    id: 'strict',
    label: '严格',
    hint: '更少误触发，要求动作更完整、幅度更大',
    overrides: {
      minVisibility: 0.65,
      punchExtMin: 0.9,
      punchAssistExtMin: 0.84,
      punchExtDeltaMin: 0.12,
      punchReachMin: 0.82,
      punchForwardMin: 0.55,
      punchSpeedMin: 1.8,
      punchForwardSpeedMin: 0.55,
      punchImgSpeedMin: 2.0,
      punchCooldownMs: 420,
      hookMinExt: 0.3,
      hookMaxExt: 0.82,
      hookMinRise: -0.2,
      hookMaxRise: 0.6,
      hookMinForward: 0.12,
      hookMaxForwardSpeed: 0.2,
      hookSpeedMin: 1.15,
      hookLateralSpeedMin: 1.25,
      hookLateralAmpMin: 0.3,
      hookChamberInwardMax: -0.12,
      hookImpactInwardMin: 0,
      hookRearmInward: -0.12,
      hookMinShoulderTwist: 0.09,
      hookMinElbowDrive: 0.08,
      hookCooldownMs: 460,
      guardHoldMs: 220,
      guardCooldownMs: 420,
      dodgeMinOffset: 0.5,
      dodgeMinSpeed: 1.3,
      dodgeMinAmplitude: 0.36,
      dodgeCooldownMs: 620,
      filterMinCutoff: 1.0,
    },
  },
];

export function configFromPreset(id: RecognizerPresetId): ActionRecognizerConfig {
  const preset = RECOGNIZER_PRESETS.find((item) => item.id === id) ?? RECOGNIZER_PRESETS[1];
  return { ...DEFAULT_RECOGNIZER_CONFIG, ...preset?.overrides };
}

export interface ThresholdControl {
  key: keyof ActionRecognizerConfig;
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
  digits: number;
  unit: string;
}

/** 测试页可调阈值（映射到完整配置中的关键项） */
export const THRESHOLD_CONTROLS: readonly ThresholdControl[] = [
  {
    key: 'punchSpeedMin',
    label: '出拳速度阈值',
    hint: '3D 腕速达到该值才判为出拳',
    min: 0.8,
    max: 3.5,
    step: 0.1,
    digits: 1,
    unit: '躯干/秒',
  },
  {
    key: 'punchForwardSpeedMin',
    label: '前向速度阈值',
    hint: '拳头朝摄像头方向的速度',
    min: 0.3,
    max: 2.0,
    step: 0.05,
    digits: 2,
    unit: '躯干/秒',
  },
  {
    key: 'punchExtMin',
    label: '出拳伸展阈值',
    hint: '肘伸展比（1 = 手臂完全伸直）；略低于该值时需肘部前摆或肩部内转辅助',
    min: 0.8,
    max: 0.98,
    step: 0.01,
    digits: 2,
    unit: '',
  },
  {
    key: 'punchExtDeltaMin',
    label: '伸展增幅阈值',
    hint: '时间窗内相对预备姿态的最小伸展增量',
    min: 0.08,
    max: 0.35,
    step: 0.01,
    digits: 2,
    unit: '',
  },
  {
    key: 'punchCooldownMs',
    label: '出拳冷却时间',
    hint: '同一只手两次出拳之间的最短间隔',
    min: 150,
    max: 800,
    step: 10,
    digits: 0,
    unit: 'ms',
  },
  {
    key: 'hookMaxExt',
    label: '勾拳最大伸展',
    hint: '肘伸展比超过该值视为直拳而非勾拳（建议低于出拳辅助伸展下限）',
    min: 0.7,
    max: 0.9,
    step: 0.01,
    digits: 2,
    unit: '',
  },
  {
    key: 'hookLateralSpeedMin',
    label: '勾拳横摆速度',
    hint: '拳头朝中线横摆的速度（沿水平弧线）',
    min: 0.4,
    max: 2.4,
    step: 0.05,
    digits: 2,
    unit: '肩宽/秒',
  },
  {
    key: 'hookLateralAmpMin',
    label: '勾拳横摆幅度',
    hint: '时间窗内拳头向内横移的距离',
    min: 0.1,
    max: 0.6,
    step: 0.01,
    digits: 2,
    unit: '肩宽',
  },
  {
    key: 'guardHoldMs',
    label: '格挡保持时间',
    hint: '双手高位需持续多久才确认格挡',
    min: 60,
    max: 500,
    step: 10,
    digits: 0,
    unit: 'ms',
  },
  {
    key: 'dodgeMinOffset',
    label: '闪避位移阈值',
    hint: '躯干相对基线横移多少肩宽才判为闪避',
    min: 0.2,
    max: 0.8,
    step: 0.02,
    digits: 2,
    unit: '肩宽',
  },
  {
    key: 'dodgeMinSpeed',
    label: '闪避速度阈值',
    hint: '躯干横移的峰值速度',
    min: 0.5,
    max: 2.5,
    step: 0.05,
    digits: 2,
    unit: '肩宽/秒',
  },
  {
    key: 'dodgeCooldownMs',
    label: '闪避冷却时间',
    hint: '两次闪避事件之间的最短间隔',
    min: 200,
    max: 1000,
    step: 10,
    digits: 0,
    unit: 'ms',
  },
  {
    key: 'filterMinCutoff',
    label: '平滑最低截止频率',
    hint: '越小越平滑但更迟滞，越大响应越快',
    min: 0.5,
    max: 4,
    step: 0.1,
    digits: 1,
    unit: 'Hz',
  },
  {
    key: 'filterBeta',
    label: '平滑速度系数',
    hint: '快速动作时自动抬高的滤波截止频率',
    min: 0.2,
    max: 5,
    step: 0.1,
    digits: 1,
    unit: '',
  },
  {
    key: 'minVisibility',
    label: '最低关键点置信度',
    hint: '肩/肘/腕可见度低于该值时忽略该侧',
    min: 0.3,
    max: 0.8,
    step: 0.01,
    digits: 2,
    unit: '',
  },
];
