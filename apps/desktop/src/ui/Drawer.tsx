import { useEffect, useId } from 'react';
import type React from 'react';
import { createPortal } from 'react-dom';

export type DrawerProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  side?: 'left' | 'right' | undefined;
  children: React.ReactNode;
  className?: string | undefined;
};

export function Drawer({
  open,
  onClose,
  title,
  side = 'right',
  children,
  className,
}: DrawerProps): React.ReactElement | null {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const classes = ['hl-drawer', `hl-drawer-${side}`];
  if (className) classes.push(className);

  return createPortal(
    <div
      className="hl-drawer-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={classes.join(' ')}
      >
        <header className="hl-drawer-header">
          <h2 id={titleId} className="hl-drawer-title">
            {title}
          </h2>
          <button
            type="button"
            className="hl-icon-button"
            aria-label="Close drawer"
            onClick={onClose}
          >
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            >
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </header>
        <div className="hl-drawer-body">{children}</div>
      </aside>
    </div>,
    document.body,
  );
}
