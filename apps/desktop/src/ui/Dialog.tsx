import { useCallback, useEffect, useId, useRef } from 'react';
import type React from 'react';
import { createPortal } from 'react-dom';

export type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode | undefined;
  onConfirm?: (() => void) | undefined;
  ariaLabel?: string | undefined;
  className?: string | undefined;
};

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  onConfirm,
  ariaLabel,
  className,
}: DialogProps): React.ReactElement | null {
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();

  const focusFirst = useCallback((): void => {
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
    const target = focusable?.[0];
    if (target) target.focus();
    else dialogRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    restoreFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    focusFirst();
    return () => {
      restoreFocusRef.current?.focus();
      restoreFocusRef.current = null;
    };
  }, [open, focusFirst]);

  if (!open) return null;

  const trapFocus = (event: React.KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === 'Enter' && onConfirm !== undefined) {
      const target = event.target;
      const isButton = target instanceof HTMLButtonElement;
      const isTextarea = target instanceof HTMLTextAreaElement;
      if (!isButton && !isTextarea) {
        event.preventDefault();
        onConfirm();
        return;
      }
    }
    if (event.key !== 'Tab') return;
    const container = dialogRef.current;
    if (!container) return;
    const focusable = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    if (focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || active === container) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const classes = ['hl-dialog'];
  if (className) classes.push(className);

  return createPortal(
    <div
      className="hl-dialog-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel === undefined ? titleId : undefined}
        className={classes.join(' ')}
        onKeyDown={trapFocus}
        tabIndex={-1}
      >
        <h2 id={titleId} className="hl-dialog-title">
          {title}
        </h2>
        <div className="hl-dialog-body">{children}</div>
        {footer !== undefined ? <div className="hl-dialog-footer">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
