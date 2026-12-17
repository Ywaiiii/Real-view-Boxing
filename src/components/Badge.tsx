import type { ReactNode } from 'react';
import { cn } from '../shared/cn';
import styles from './Badge.module.css';

export type BadgeTone = 'red' | 'amber' | 'bone' | 'muted' | 'green' | 'outline' | 'dark';
export type BadgeSize = 'sm' | 'md';

export interface BadgeProps {
  tone?: BadgeTone;
  size?: BadgeSize;
  dot?: boolean;
  className?: string;
  title?: string;
  children: ReactNode;
}

export function Badge({ tone = 'outline', size = 'sm', dot = false, className, title, children }: BadgeProps) {
  return (
    <span title={title} className={cn(styles.badge, styles[tone], styles[size], className)}>
      {dot ? <span className={styles.dot} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}
