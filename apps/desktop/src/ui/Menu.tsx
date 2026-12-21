import { useEffect, useLayoutEffect, useRef } from 'react';
import type React from 'react';
import { createPortal } from 'react-dom';

export type MenuAction = {
  kind?: 'action';
  id: string;
  label: React.ReactNode;
  onSelect?: (() => void) | undefined;
  danger?: boolean | undefined;
  disabled?: boolean | undefined;
};

export type MenuSeparator = {
  kind: 'separator';
};

export type MenuEntry = MenuAction | MenuSeparator;

export type MenuProps = {
  open: boolean;
  onClose: () => void;
  entries: MenuEntry[];
  'aria-label'?: string | undefined;
  className?: string | undefined;
  style?: React.CSSProperties | undefined;
};

const FOCUSABLE_KEYS = new Set(['Enter', ' ', 'ArrowDown', 'ArrowUp']);

export function Menu({
  open,
  onClose,
  entries,
  className,
  style,
  ...rest
}: MenuProps): React.ReactElement | null {
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!open || !menu || style?.position !== 'fixed') return;
    const fit = (): void => {
      menu.style.translate = '';
      const rect = menu.getBoundingClientRect();
      const dx = Math.max(8 - rect.left, Math.min(0, window.innerWidth - 8 - rect.right));
      const dy = Math.max(8 - rect.top, Math.min(0, window.innerHeight - 8 - rect.bottom));
      menu.style.translate = `${dx}px ${dy}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [open, style]);

  useEffect(() => {
    if (!open) return;
    const first = menuRef.current?.querySelector<HTMLButtonElement>(
      '[role="menuitem"]:not(:disabled)',
    );
    first?.focus();
    const openedAt = performance.now();
    const onPointerDown = (event: MouseEvent): void => {
      if (event.timeStamp <= openedAt) return;
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) onClose();
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const actions = entries.filter((entry): entry is MenuAction => entry.kind !== 'separator');
  const enabled = actions.filter((action) => !action.disabled);

  const move = (current: number, delta: number): void => {
    const next = (current + delta + enabled.length) % enabled.length;
    const buttons = menuRef.current?.querySelectorAll<HTMLButtonElement>(
      '[role="menuitem"]:not(:disabled)',
    );
    buttons?.[next]?.focus();
  };

  const classes = ['hl-menu'];
  if (className) classes.push(className);

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      className={classes.join(' ')}
      style={style}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
          return;
        }
        if (!FOCUSABLE_KEYS.has(event.key)) return;
        event.preventDefault();
        const activeIndex = enabled.findIndex(
          (action) =>
            document.activeElement instanceof HTMLElement &&
            document.activeElement.dataset.menuId === action.id,
        );
        if (event.key === 'ArrowDown') move(activeIndex, 1);
        else if (event.key === 'ArrowUp') move(activeIndex === -1 ? 0 : activeIndex, -1);
        else if (event.key === 'Enter' || event.key === ' ') {
          if (activeIndex >= 0) {
            const action = enabled[activeIndex];
            if (action) {
              onClose();
              action.onSelect?.();
            }
          }
        }
      }}
      {...rest}
    >
      {entries.map((entry) =>
        entry.kind === 'separator' ? (
          <div
            key={`sep-${entries.indexOf(entry)}`}
            role="separator"
            className="hl-menu-separator"
          />
        ) : (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            data-menu-id={entry.id}
            disabled={entry.disabled}
            className={entry.danger ? 'hl-menu-item hl-menu-item-danger' : 'hl-menu-item'}
            onClick={() => {
              onClose();
              entry.onSelect?.();
            }}
          >
            {entry.label}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
