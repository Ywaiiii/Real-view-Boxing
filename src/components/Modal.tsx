import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../shared/cn';
import { CloseIcon } from './icons';
import styles from './Modal.module.css';

export interface ModalProps {
  eyebrow?: string;
  title?: ReactNode;
  onClose?: () => void;
  closeOnEsc?: boolean;
  dismissOnBackdrop?: boolean;
  hideCloseButton?: boolean;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  overlayClassName?: string;
  ariaLabel?: string;
  testId?: string;
}

export function Modal({
  eyebrow,
  title,
  onClose,
  closeOnEsc = true,
  dismissOnBackdrop = true,
  hideCloseButton = false,
  size = 'md',
  footer,
  children,
  className,
  overlayClassName,
  ariaLabel,
  testId,
}: ModalProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!onClose || !closeOnEsc) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, closeOnEsc]);

  const handleBackdrop = () => {
    if (onClose && dismissOnBackdrop) onClose();
  };

  return createPortal(
    <div
      className={cn(styles.overlay, overlayClassName)}
      data-testid={testId}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleBackdrop();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel ?? (typeof title === 'string' ? title : '对话框')}
        tabIndex={-1}
        className={cn(styles.panel, styles[size], className)}
      >
        {title || eyebrow || (onClose && !hideCloseButton) ? (
          <header className={styles.header}>
            <div className={styles.headings}>
              {eyebrow ? <span className={styles.eyebrow}>{eyebrow}</span> : null}
              {title ? <h2 className={styles.title}>{title}</h2> : null}
            </div>
            {onClose && !hideCloseButton ? (
              <button
                type="button"
                className={styles.close}
                onClick={onClose}
                aria-label="关闭"
                data-testid="modal-close"
              >
                <CloseIcon />
              </button>
            ) : null}
          </header>
        ) : null}
        <div className={styles.body}>{children}</div>
        {footer ? <footer className={styles.footer}>{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}
