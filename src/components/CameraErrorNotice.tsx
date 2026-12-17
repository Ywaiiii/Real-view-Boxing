import type { ReactNode } from 'react';
import type { CameraErrorInfo } from '../app/cameraErrors';
import { Button } from './Button';
import { AlertIcon } from './icons';
import styles from './CameraErrorNotice.module.css';

export interface CameraErrorNoticeProps {
  error: CameraErrorInfo;
  /** 提供时显示重试按钮 */
  onRetry?: () => void;
  retryTestId?: string;
  retryLabel?: string;
  /** 额外操作按钮（如键盘备用模式、返回等） */
  children?: ReactNode;
  testId?: string;
  titleTestId?: string;
}

/** 摄像头不可用时的统一中文提示卡：标题、原因、排查建议与重试操作 */
export function CameraErrorNotice({
  error,
  onRetry,
  retryTestId = 'camera-retry-button',
  retryLabel = '重试',
  children,
  testId = 'camera-error',
  titleTestId = 'camera-error-title',
}: CameraErrorNoticeProps) {
  return (
    <div className={styles.panel} role="alert" data-testid={testId}>
      <div className={styles.top}>
        <span className={styles.icon} aria-hidden="true">
          <AlertIcon />
        </span>
        <h3 className={styles.title} data-testid={titleTestId}>
          {error.title}
        </h3>
      </div>
      <p className={styles.detail}>{error.detail}</p>
      <ul className={styles.suggestions}>
        {error.suggestions.map((suggestion) => (
          <li key={suggestion}>{suggestion}</li>
        ))}
      </ul>
      {onRetry || children ? (
        <div className={styles.actions}>
          {onRetry ? (
            <Button variant="secondary" onClick={onRetry} data-testid={retryTestId}>
              {retryLabel}
            </Button>
          ) : null}
          {children}
        </div>
      ) : null}
    </div>
  );
}
