// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContextMenu } from './ContextMenu.js';

afterEach(() => {
  cleanup();
});

const ENTRIES = [
  { id: 'open', label: 'Open' },
  { id: 'rename', label: 'Rename' },
  { id: 'delete', label: 'Delete', danger: true },
];

function Subject(): React.ReactElement {
  return (
    <ContextMenu aria-label="File actions" entries={ENTRIES}>
      <div data-testid="target">target</div>
    </ContextMenu>
  );
}

describe('ContextMenu', () => {
  it('opens on right-click, selects, and closes', () => {
    const onSelect = vi.fn();
    render(
      <ContextMenu
        entries={ENTRIES.map((entry) => (entry.id === 'delete' ? { ...entry, onSelect } : entry))}
      >
        <div data-testid="target">target</div>
      </ContextMenu>,
    );
    fireEvent.contextMenu(screen.getByTestId('target'), { clientX: 40, clientY: 40 });
    expect(screen.getByRole('menu')).toBeDefined();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on mousedown outside the menu', () => {
    render(
      <div>
        <ContextMenu entries={ENTRIES}>
          <div data-testid="target">target</div>
        </ContextMenu>
        <div data-testid="outside" />
      </div>,
    );
    fireEvent.contextMenu(screen.getByTestId('target'), { clientX: 40, clientY: 40 });
    expect(screen.getByRole('menu')).toBeDefined();
    fireEvent.mouseDown(screen.getByTestId('outside'));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('clamps the menu inside the viewport near the right and bottom edges', () => {
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    window.innerWidth = 600;
    window.innerHeight = 400;
    try {
      render(<Subject />);
      fireEvent.contextMenu(screen.getByTestId('target'), { clientX: 590, clientY: 390 });
      const menu = screen.getByRole('menu');
      const left = Number.parseFloat(menu.style.left);
      const top = Number.parseFloat(menu.style.top);
      expect(left).toBeLessThanOrEqual(600 - 220);
      expect(top).toBeLessThanOrEqual(400 - (3 * 34 + 10));
      expect(left).toBeGreaterThanOrEqual(0);
      expect(top).toBeGreaterThanOrEqual(0);
    } finally {
      window.innerWidth = originalWidth;
      window.innerHeight = originalHeight;
    }
  });
});
