import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { cn } from '../shared/cn';
import { CameraIcon } from './icons';
import styles from './CameraPreview.module.css';

export type PreviewStatus = 'idle' | 'starting' | 'ready' | 'error';

export interface CameraPreviewProps {
  stream: MediaStream | null;
  mirrored?: boolean;
  status?: PreviewStatus;
  variant?: 'setup' | 'pip';
  placeholder?: string;
  overlay?: ReactNode;
  className?: string;
  videoTestId?: string;
  /** 需要读取 <video> 做姿态识别时传入外部 ref（如 ActionTestPage） */
  videoRef?: RefObject<HTMLVideoElement | null>;
}

export function CameraPreview({
  stream,
  mirrored = true,
  status = 'idle',
  variant = 'setup',
  placeholder = '摄像头画面将在这里显示',
  overlay,
  className,
  videoTestId = 'camera-video',
  videoRef: externalVideoRef,
}: CameraPreviewProps) {
  const internalRef = useRef<HTMLVideoElement | null>(null);
  const videoRef = externalVideoRef ?? internalRef;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) return;
    video.srcObject = stream;
    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // 自动播放被拒绝时保留静帧，等待用户交互后浏览器恢复播放
      });
    }
    return () => {
      if (video.srcObject === stream) video.srcObject = null;
    };
  }, [stream]);

  const hasStream = Boolean(stream);
  const live = hasStream && status === 'ready';

  return (
    <div
      className={cn(styles.frame, variant === 'pip' ? styles.pip : styles.setup, className)}
      data-status={status}
    >
      {hasStream ? (
        <video
          ref={videoRef}
          className={cn(styles.video, mirrored && styles.mirrored)}
          autoPlay
          playsInline
          muted
          aria-label="摄像头实时预览"
          data-testid={videoTestId}
        />
      ) : null}

      {!hasStream ? (
        <div className={styles.placeholder}>
          {status === 'starting' ? (
            <>
              <span className={styles.spinner} aria-hidden="true" />
              <span>正在请求摄像头权限…</span>
            </>
          ) : (
            <>
              <span className={styles.placeholderIcon} aria-hidden="true">
                <CameraIcon />
              </span>
              <span>{placeholder}</span>
            </>
          )}
        </div>
      ) : null}

      {live ? (
        <div className={styles.live} aria-hidden="true">
          {variant === 'setup' ? (
            <>
              <span className={cn(styles.corner, styles.cornerTl)} />
              <span className={cn(styles.corner, styles.cornerTr)} />
              <span className={cn(styles.corner, styles.cornerBl)} />
              <span className={cn(styles.corner, styles.cornerBr)} />
              <span className={styles.scanline} />
            </>
          ) : null}
        </div>
      ) : null}

      {overlay}
    </div>
  );
}
