import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KeyboardPage } from './KeyboardPage.js';
import { loadString } from '../../lib/persist.js';
import { DEFAULT_SHORTCUTS, endShortcutCapture, isCapturing } from '../../lib/shortcuts.js';

const STORAGE_KEY = 'helion.shortcuts.v1';

function changeButtonFor(actionLabel: string): HTMLButtonElement {
  const row = screen.getByText(actionLabel).closest('tr');
  if (!row) throw new Error(`no row for ${actionLabel}`);
  const button = Array.from(row.querySelectorAll('button')).find((b) => b.textContent === 'Change');
  if (!button) throw new Error(`no change button for ${actionLabel}`);
  return button;
}

function pressKeys(init: { key: string; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean }): void {
  fireEvent.keyDown(document, init);
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => cleanup());

describe('KeyboardPage', () => {
  it('search filters the shortcut table', () => {
    render(<KeyboardPage />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Search shortcuts' }), {
      target: { value: 'command' },
    });
    expect(screen.getByText('Command Center')).toBeDefined();
    expect(screen.queryByText('Toggle sidebar')).toBeNull();
    expect(screen.queryByText('Close tab')).toBeNull();
  });

  it('shows an empty-state row when nothing matches the search', () => {
    render(<KeyboardPage />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Search shortcuts' }), {
      target: { value: 'zzzz' },
    });
    expect(screen.getByText('No shortcuts match your search.')).toBeDefined();
  });

  it('rebinds a shortcut via key capture and persists it', () => {
    render(<KeyboardPage />);
    fireEvent.click(changeButtonFor('New session'));
    pressKeys({ key: 'j', ctrlKey: true, shiftKey: true });
    expect(screen.getByText('Ctrl+Shift+J')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Save shortcut' }));
    const stored = JSON.parse(loadString(STORAGE_KEY) ?? '{}') as Record<string, string>;
    expect(stored.newSession).toBe('Ctrl+Shift+J');
  });

  it('blocks saving a conflicting combination with an inline error', () => {
    render(<KeyboardPage />);
    fireEvent.click(changeButtonFor('Toggle sidebar'));
    pressKeys({ key: 'n', ctrlKey: true });
    expect(screen.getByRole('alert').textContent).toContain('Conflicts with New session');
    const save = screen.getByRole('button', { name: 'Save shortcut' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const stored = loadString(STORAGE_KEY);
    expect(stored === null || (JSON.parse(stored) as Record<string, string>).toggleSidebar === undefined).toBe(true);
  });

  it('reset all restores the default bindings', () => {
    render(<KeyboardPage />);
    fireEvent.click(changeButtonFor('New session'));
    pressKeys({ key: 'j', ctrlKey: true, shiftKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'Save shortcut' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset all to defaults' }));
    const stored = JSON.parse(loadString(STORAGE_KEY) ?? '{}') as Record<string, string>;
    expect(stored.newSession).toBe(DEFAULT_SHORTCUTS.newSession);
  });

  it('opens and releases the capture guard around a rebind', () => {
    endShortcutCapture();
    const { unmount } = render(<KeyboardPage />);
    fireEvent.click(changeButtonFor('Toggle utility panel'));
    expect(isCapturing()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(isCapturing()).toBe(false);
    unmount();
  });

  it('releases the capture guard when the page unmounts mid-capture', () => {
    endShortcutCapture();
    const { unmount } = render(<KeyboardPage />);
    fireEvent.click(changeButtonFor('Close tab'));
    expect(isCapturing()).toBe(true);
    unmount();
    expect(isCapturing()).toBe(false);
  });
});
