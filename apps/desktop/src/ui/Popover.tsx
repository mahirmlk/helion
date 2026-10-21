import { useEffect, useRef } from 'react';
import type React from 'react';
import { createPortal } from 'react-dom';

export type PopoverProps = {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  'aria-label'?: string | undefined;
  className?: string | undefined;
  style?: React.CSSProperties | undefined;
};

export function Popover({
  open,
  onClose,
  children,
  className,
  style,
  ...rest
}: PopoverProps): React.ReactElement | null {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    const onPointerDown = (event: MouseEvent): void => {
      if (ref.current && !ref.current.contains(event.target as Node)) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const classes = ['hl-popover'];
  if (className) classes.push(className);

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-modal="false"
      className={classes.join(' ')}
      style={style}
      {...rest}
    >
      {children}
    </div>,
    document.body,
  );
}
