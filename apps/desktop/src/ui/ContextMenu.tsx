import { cloneElement, useEffect, useState } from 'react';
import type React from 'react';
import { Menu, type MenuEntry } from './Menu.js';

export type ContextMenuProps = {
  entries: MenuEntry[];
  children: React.ReactElement<{ onContextMenu?: React.MouseEventHandler | undefined }>;
  'aria-label'?: string | undefined;
};

const ESTIMATED_MENU_WIDTH = 220;
const ESTIMATED_MENU_ITEM_HEIGHT = 34;
const ESTIMATED_MENU_PADDING = 10;

function clampToViewport(
  position: { x: number; y: number },
  entryCount: number,
): { x: number; y: number } {
  if (typeof window === 'undefined') return position;
  const maxWidth = Math.max(0, window.innerWidth - ESTIMATED_MENU_WIDTH);
  const maxHeight = Math.max(
    0,
    window.innerHeight - (entryCount * ESTIMATED_MENU_ITEM_HEIGHT + ESTIMATED_MENU_PADDING),
  );
  return {
    x: Math.min(Math.max(0, position.x), maxWidth),
    y: Math.min(Math.max(0, position.y), maxHeight),
  };
}

export function ContextMenu({ entries, children, ...rest }: ContextMenuProps): React.ReactElement {
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (position === null) return;
    const el = document.querySelector<HTMLElement>('.hl-context-menu');
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const x = Math.min(Math.max(0, position.x), Math.max(0, window.innerWidth - rect.width));
    const y = Math.min(Math.max(0, position.y), Math.max(0, window.innerHeight - rect.height));
    if (x !== position.x || y !== position.y) setPosition({ x, y });
  }, [position]);

  const childOnContextMenu = children.props.onContextMenu;

  const clamped = position === null ? null : clampToViewport(position, entries.length);

  return (
    <>
      {cloneElement(children, {
        onContextMenu: (event: React.MouseEvent) => {
          event.preventDefault();
          childOnContextMenu?.(event);
          setPosition({ x: event.clientX, y: event.clientY });
        },
      })}
      {clamped !== null ? (
        <Menu
          open
          onClose={() => setPosition(null)}
          entries={entries}
          className="hl-context-menu"
          style={{ position: 'fixed', left: clamped.x, top: clamped.y }}
          {...rest}
        />
      ) : null}
    </>
  );
}
