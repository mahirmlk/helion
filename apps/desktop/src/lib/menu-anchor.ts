import { useState } from 'react';
import type React from 'react';

export type MenuPosition = { x: number; y: number };

export type MenuAnchor = {
  position: MenuPosition | null;
  isOpen: boolean;
  openFrom(event: React.MouseEvent): void;
  openAt(element: Element | null): void;
  close(): void;
  fixedStyle: React.CSSProperties;
};

export function useMenuAnchor(align: 'left' | 'right' = 'left'): MenuAnchor {
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const openRect = (rect: DOMRect): void => {
    setPosition({ x: rect.left, y: rect.bottom + 4 });
  };
  return {
    position,
    isOpen: position !== null,
    openFrom(event) {
      openRect(event.currentTarget.getBoundingClientRect());
    },
    openAt(element) {
      if (element) openRect(element.getBoundingClientRect());
    },
    close() {
      setPosition(null);
    },
    fixedStyle:
      align === 'right'
        ? { position: 'fixed', right: 12, top: position?.y ?? 0 }
        : { position: 'fixed', left: position?.x ?? 0, top: position?.y ?? 0 },
  };
}
