import type { InputMode } from '../game/core/types';
import { cn } from '../shared/cn';
import { Badge, type BadgeSize } from './Badge';
import { CameraIcon, KeyboardIcon } from './icons';
import styles from './InputBadge.module.css';

export interface InputBadgeProps {
  mode: InputMode;
  size?: BadgeSize;
  /** 只显示分榜名称，不附加说明文字 */
  compact?: boolean;
  className?: string;
}

/**
 * 输入模式 / 分榜标识。
 * CAMERA 表示真实视觉动作识别成绩；KEYBOARD ASSIST 表示键盘辅助成绩，两者永不混榜。
 */
export function InputBadge({ mode, size = 'sm', compact = false, className }: InputBadgeProps) {
  if (mode === 'camera') {
    return (
      <Badge
        tone="amber"
        size={size}
        className={cn(styles.badge, className)}
        title="CAMERA 分榜：仅记录视觉动作识别完成的对局"
      >
        <CameraIcon className={styles.icon} />
        <span>CAMERA{compact ? '' : ' · 视觉识别'}</span>
      </Badge>
    );
  }
  return (
    <Badge
      tone="red"
      size={size}
      className={cn(styles.badge, className)}
      title="KEYBOARD ASSIST 分榜：使用键盘完成的对局，与 CAMERA 分榜分开存储与排名"
    >
      <KeyboardIcon className={styles.icon} />
      <span>KEYBOARD ASSIST</span>
    </Badge>
  );
}
