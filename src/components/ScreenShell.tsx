import type { ReactNode } from 'react';
import { cn } from '../shared/cn';
import styles from './ScreenShell.module.css';

export interface ScreenShellProps {
  children: ReactNode;
  topBar?: ReactNode;
  className?: string;
  contentClassName?: string;
  /** 内容区域去掉最大宽度与内边距（战斗页等全幅场景使用） */
  flush?: boolean;
  testId?: string;
}

export function ScreenShell({
  children,
  topBar,
  className,
  contentClassName,
  flush = false,
  testId,
}: ScreenShellProps) {
  return (
    <div className={cn(styles.shell, className)} data-testid={testId}>
      <div className={styles.backdrop} aria-hidden="true">
        <div className={styles.glowRed} />
        <div className={styles.glowAmber} />
        <div className={styles.ropes} />
        <div className={styles.grain} />
      </div>
      {topBar}
      <main className={cn(styles.content, flush && styles.contentFlush, contentClassName)}>
        {children}
      </main>
    </div>
  );
}
