import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PermissionsPage } from './PermissionsPage.js';
import { loadString } from '../../lib/persist.js';
import { useAppStore } from '../../state/store.js';

const STORAGE_KEY = 'helion.settings.v1';

function segmentedButton(groupLabel: string, label: string): HTMLButtonElement | undefined {
  const group = screen.getByRole('radiogroup', { name: groupLabel });
  return Array.from(group.querySelectorAll('button')).find((b) => b.textContent === label);
}

beforeEach(() => {
  window.localStorage.clear();
  useAppStore.setState({ prefs: {}, alwaysAllowTools: [] });
});

afterEach(() => cleanup());

describe('PermissionsPage', () => {
  it('persists category levels as preferences', () => {
    render(<PermissionsPage />);
    fireEvent.click(segmentedButton('Files permission level', 'Always deny')!);
    expect(useAppStore.getState().prefs['perm:files']).toBe('always-deny');
    const stored = JSON.parse(loadString(STORAGE_KEY) ?? '{}') as {
      prefs: Record<string, unknown>;
    };
    expect(stored.prefs['perm:files']).toBe('always-deny');
  });

  it('reset requires confirmation and then clears category levels', () => {
    useAppStore.setState({ prefs: { 'perm:files': 'always-deny' } });
    render(<PermissionsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset permissions' }));
    expect(screen.getByRole('dialog')).toBeDefined();
    expect(useAppStore.getState().prefs['perm:files']).toBe('always-deny');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(useAppStore.getState().prefs['perm:files']).toBe('always-deny');
    fireEvent.click(screen.getByRole('button', { name: 'Reset permissions' }));
    fireEvent.click(screen.getByRole('dialog').querySelectorAll('button')[1]!);
    expect(useAppStore.getState().prefs['perm:files']).toBeUndefined();
  });

  it('lists recent always-allowed decisions from the store', () => {
    useAppStore.setState({ alwaysAllowTools: ['bash'] });
    render(<PermissionsPage />);
    expect(screen.getByText(/Always allowed: bash/)).toBeDefined();
  });
});
