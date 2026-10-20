// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Menu, type MenuEntry } from './Menu.js';

afterEach(() => {
  cleanup();
});

const ENTRIES: MenuEntry[] = [
  { id: 'rename', label: 'Rename' },
  { kind: 'separator' },
  { id: 'archive', label: 'Archive' },
  { id: 'delete', label: 'Delete', danger: true },
  { id: 'export', label: 'Export', disabled: true },
];

describe('Menu', () => {
  it('renders nothing when closed', () => {
    render(<Menu open={false} onClose={() => {}} entries={ENTRIES} />);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('renders entries and focuses the first enabled item on open', () => {
    render(<Menu open onClose={() => {}} entries={ENTRIES} />);
    expect(screen.getByRole('menu')).toBeDefined();
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeDefined();
    expect(screen.getByRole('separator')).toBeDefined();
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Rename' }));
  });

  it('moves focus with ArrowDown and ArrowUp', () => {
    render(<Menu open onClose={() => {}} entries={ENTRIES} />);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Archive' }));
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Archive' }));
  });

  it('selects with Enter and closes', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    function Hooked(): React.ReactElement {
      const [open, setOpen] = useState(true);
      return (
        <Menu
          {...(open ? { open: true } : { open: false })}
          onClose={() => {
            onClose();
            setOpen(false);
          }}
          entries={[{ id: 'archive', label: 'Archive', onSelect }]}
        />
      );
    }
    render(<Hooked />);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on Escape without selecting', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    function Hooked(): React.ReactElement {
      const [open, setOpen] = useState(true);
      return (
        <Menu
          {...(open ? { open: true } : { open: false })}
          onClose={() => {
            onClose();
            setOpen(false);
          }}
          entries={[{ id: 'rename', label: 'Rename', onSelect }]}
        />
      );
    }
    render(<Hooked />);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('selects on click and skips disabled items', () => {
    const onSelect = vi.fn();
    render(
      <Menu
        open
        onClose={() => {}}
        entries={[
          { id: 'rename', label: 'Rename', onSelect },
          { id: 'export', label: 'Export', disabled: true },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('menuitem', { name: 'Export' }).hasAttribute('disabled')).toBe(true);
  });

  it('skips a disabled item mid-list when navigating and wraps', () => {
    render(
      <Menu
        open
        onClose={() => {}}
        entries={[
          { id: 'open', label: 'Open' },
          { id: 'export', label: 'Export', disabled: true },
          { id: 'archive', label: 'Archive' },
        ]}
      />,
    );
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Open' }));
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Archive' }));
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Open' }));
  });

  it('wraps backwards from the first enabled item to the last', () => {
    render(
      <Menu
        open
        onClose={() => {}}
        entries={[
          { id: 'open', label: 'Open' },
          { id: 'export', label: 'Export', disabled: true },
          { id: 'archive', label: 'Archive' },
        ]}
      />,
    );
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Archive' }));
  });

  it('closes on mousedown outside the menu', () => {
    const onClose = vi.fn();
    render(
      <div>
        <div data-testid="outside" />
        <Menu open onClose={onClose} entries={[{ id: 'open', label: 'Open' }]} />
      </div>,
    );
    fireEvent.mouseDown(screen.getByTestId('outside'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stays open on mousedown inside the menu', () => {
    const onClose = vi.fn();
    render(<Menu open onClose={onClose} entries={[{ id: 'open', label: 'Open' }]} />);
    fireEvent.mouseDown(screen.getByRole('menuitem', { name: 'Open' }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('does not immediately re-close when the opening gesture reaches the window', () => {
    function TriggerMenu(): React.ReactElement {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" data-testid="trigger" onMouseDown={() => setOpen(true)}>
            trigger
          </button>
          {open ? (
            <Menu open onClose={() => setOpen(false)} entries={[{ id: 'open', label: 'Open' }]} />
          ) : null}
        </div>
      );
    }
    render(<TriggerMenu />);
    fireEvent.mouseDown(screen.getByTestId('trigger'));
    expect(screen.getByRole('menu')).toBeDefined();
  });
});
