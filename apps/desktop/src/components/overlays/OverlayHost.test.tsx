// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadString } from '../../lib/persist.js';
import { DEFAULT_SHORTCUTS, saveShortcuts } from '../../lib/shortcuts.js';
import { useAppStore } from '../../state/store.js';
import { ToastHost, ToastProvider } from '../../ui/index.js';
import { KeyboardPage } from '../settings/KeyboardPage.js';
import { OverlayHost } from './OverlayHost.js';

const STORAGE_KEY = 'helion.shortcuts.v1';

function resetShortcuts(): void {
  window.localStorage.removeItem(STORAGE_KEY);
  saveShortcuts({ ...DEFAULT_SHORTCUTS });
}

function renderHost(): void {
  render(<OverlayHost />);
}

beforeEach(() => {
  resetShortcuts();
  useAppStore.setState({
    activeOverlay: null,
    findInChatOpen: false,
    route: { name: 'home' },
    navPast: [],
    navFuture: [],
    cwd: '/proj',
    model: 'test-model',
    projects: [],
    sessions: [],
    sessionOverrides: {},
    tabs: [],
    activeTabId: null,
    pendingPermission: null,
    lastNotification: null,
  });
});

afterEach(() => {
  cleanup();
  resetShortcuts();
});

describe('OverlayHost global shortcuts', () => {
  it('opens the command center with Ctrl+K', () => {
    renderHost();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(useAppStore.getState().activeOverlay).toBe('commandCenter');
  });

  it('honours a rebound commandCenter binding', () => {
    renderHost();
    act(() => {
      saveShortcuts({ ...DEFAULT_SHORTCUTS, commandCenter: 'Ctrl+P' });
    });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(useAppStore.getState().activeOverlay).toBeNull();
    fireEvent.keyDown(window, { key: 'p', ctrlKey: true });
    expect(useAppStore.getState().activeOverlay).toBe('commandCenter');
  });

  it('opens the new session sheet with Ctrl+N', async () => {
    renderHost();
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    expect(useAppStore.getState().activeOverlay).toBe('newSession');
    expect(await screen.findByRole('dialog', { name: 'New session' })).toBeDefined();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useAppStore.getState().activeOverlay).toBeNull();
  });

  it('navigates to general settings with Ctrl+,', () => {
    renderHost();
    fireEvent.keyDown(window, { key: ',', ctrlKey: true });
    expect(useAppStore.getState().route).toEqual({ name: 'settings', section: 'general' });
  });

  it('closes the active editor tab with Ctrl+W', () => {
    useAppStore.setState({
      tabs: [
        { id: '/proj/a.ts', path: '/proj/a.ts', pinned: false },
        { id: '/proj/b.ts', path: '/proj/b.ts', pinned: false },
      ],
      activeTabId: '/proj/a.ts',
    });
    renderHost();
    fireEvent.keyDown(window, { key: 'w', ctrlKey: true });
    expect(useAppStore.getState().tabs.map((t) => t.id)).toEqual(['/proj/b.ts']);
    expect(useAppStore.getState().activeTabId).toBe('/proj/b.ts');
  });

  it('ignores global shortcuts while a rebind capture is open', () => {
    renderHost();
    render(<KeyboardPage />);
    fireEvent.click(screen.getByText('Command Center').closest('tr')!.querySelector('button')!);
    fireEvent.keyDown(document, { key: 'p', ctrlKey: true });
    expect(screen.getByText('Ctrl+P')).toBeDefined();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(useAppStore.getState().activeOverlay).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(useAppStore.getState().activeOverlay).toBe('commandCenter');
    const stored = JSON.parse(loadString(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    expect(stored.commandCenter).toBe('Ctrl+K');
  });
});

describe('OverlayHost toast integration', () => {
  it('renders a toast when QueueEffects fires a notification under the provider', () => {
    render(
      <ToastProvider>
        <OverlayHost />
        <ToastHost />
      </ToastProvider>,
    );
    expect(screen.queryByText('Agent needs permission')).toBeNull();
    act(() => {
      useAppStore.setState({
        pendingPermission: {
          requestId: 'req-1',
          actionKey: 'file_write:src-a',
          tool: 'write_file',
          detail: 'detail',
          reason: 'reason',
          receivedAt: Date.now(),
        },
      });
    });
    expect(screen.getByText('Agent needs permission')).toBeDefined();
    expect(document.querySelector('.hl-toast')).not.toBeNull();
  });
});
