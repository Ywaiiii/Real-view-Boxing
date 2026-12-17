import type { RecognitionStatus } from './types';

export type GuidanceCode =
  | 'no-person'
  | 'body-low'
  | 'hands-low'
  | 'left-hand-low'
  | 'right-hand-low';

export interface VisionGuidance {
  code: GuidanceCode;
  /** warn = 当前无法识别动作，需要引导用户调整；info = 可识别但存在风险的小提示 */
  tone: 'warn' | 'info';
  title: string;
  detail: string;
}

export interface VisionGuidanceInput {
  status: RecognitionStatus;
  leftValid?: boolean;
  rightValid?: boolean;
  bodyConfidence?: number;
}

/**
 * 根据识别状态与左右手有效性推导“无法识别时”的指导提示。
 * 仅在需要用户调整站位 / 光线 / 动作时返回内容；进入追踪状态且双手有效时返回 null。
 */
export function deriveVisionGuidance(input: VisionGuidanceInput): VisionGuidance | null {
  const { status, leftValid = false, rightValid = false } = input;
  if (status === 'no-person') {
    return {
      code: 'no-person',
      tone: 'warn',
      title: '未检测到人体',
      detail:
        '请后退一步站到镜头前，让头部、肩膀和双手完整入镜；光线从正面照过来，避免逆光剪影。',
    };
  }
  if (status === 'low-confidence') {
    if (!leftValid && !rightValid) {
      return {
        code: 'hands-low',
        tone: 'warn',
        title: '双手未识别',
        detail:
          '双拳请抬到胸口或下巴两侧，不要被身体、桌面遮挡；光线偏暗时可在设置里把识别灵敏度调为“灵敏”。',
      };
    }
    if (!leftValid) {
      return {
        code: 'left-hand-low',
        tone: 'warn',
        title: '左手未识别',
        detail: '左拳被遮挡或移出了画面：请把左手抬回画面内、手肘自然下垂，再出拳或格挡。',
      };
    }
    if (!rightValid) {
      return {
        code: 'right-hand-low',
        tone: 'warn',
        title: '右手未识别',
        detail: '右拳被遮挡或移出了画面：请把右手抬回画面内、手肘自然下垂，再出拳或格挡。',
      };
    }
    return {
      code: 'body-low',
      tone: 'warn',
      title: '躯干关键点不清晰',
      detail: '请正对镜头站直，后退半步让上半身完整入镜，并避免强逆光或宽松深色衣物。',
    };
  }
  if (status === 'tracking') {
    if (leftValid && !rightValid) {
      return {
        code: 'right-hand-low',
        tone: 'info',
        title: '仅识别到左手',
        detail: '右拳未完整入镜：右手方向的出拳与单手格挡可能无法触发，请把右拳保持在画面内。',
      };
    }
    if (!leftValid && rightValid) {
      return {
        code: 'left-hand-low',
        tone: 'info',
        title: '仅识别到右手',
        detail: '左拳未完整入镜：左手方向的出拳与单手格挡可能无法触发，请把左拳保持在画面内。',
      };
    }
  }
  return null;
}
