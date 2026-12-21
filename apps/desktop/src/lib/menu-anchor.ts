import { useState } from 'react';
import type React from 'react';

export type MenuPosition = { x: number; y: number; above?: boolean };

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
    const above = rect.top > window.innerHeight * 0.6;
    setPosition({
      x: align === 'right' ? window.innerWidth - rect.right : rect.left,
      y: above ? window.innerHeight - rect.top + 4 : rect.bottom + 4,
      above,
    });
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
    fixedStyle: {
      position: 'fixed',
      [align]: position?.x ?? 0,
      [position?.above ? 'bottom' : 'top']: position?.y ?? 0,
    },
  };
}
