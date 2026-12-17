import type { ReactNode } from 'react';
import { ArrowLeftIcon } from './icons';
import styles from './TopBar.module.css';

export interface TopBarProps {
  onBack?: () => void;
  backLabel?: string;
  eyebrow?: string;
  title?: string;
  right?: ReactNode;
  testId?: string;
}

export function TopBar({ onBack, backLabel = '返回', eyebrow, title, right, testId }: TopBarProps) {
  return (
    <header className={styles.topbar} data-testid={testId}>
      <div className={styles.left}>
        {onBack ? (
          <button
            type="button"
            className={styles.back}
            onClick={onBack}
            aria-label={backLabel}
            data-testid="topbar-back"
          >
            <ArrowLeftIcon />
            <span>{backLabel}</span>
          </button>
        ) : null}
        <span className={styles.wordmark} aria-label="REAL BOXING">
          <span>REAL</span>
          <span className={styles.wordmarkAccent}>BOXING</span>
        </span>
        {eyebrow || title ? <span className={styles.divider} aria-hidden="true" /> : null}
        {eyebrow || title ? (
          <div className={styles.titles}>
            {eyebrow ? <span className={styles.eyebrow}>{eyebrow}</span> : null}
            {title ? <span className={styles.title}>{title}</span> : null}
          </div>
        ) : null}
      </div>
      {right ? <div className={styles.right}>{right}</div> : null}
    </header>
  );
}
