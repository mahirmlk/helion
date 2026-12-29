// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
const listenMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: (...args: unknown[]) => listenMock(...args),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn().mockResolvedValue(null),
}));

vi.mock('@monaco-editor/react', () => ({
  __esModule: true,
  default: function MockEditor(props: { value?: string }): React.ReactElement {
    return React.createElement('div', { 'data-testid': 'monaco-mock' }, props.value ?? '');
  },
  DiffEditor: function MockDiffEditor(props: {
    original?: string;
    modified?: string;
  }): React.ReactElement {
    return React.createElement(
      'div',
      { 'data-testid': 'monaco-diff-mock' },
      React.createElement('div', null, props.original ?? ''),
      React.createElement('div', null, props.modified ?? ''),
    );
  },
  loader: { config: vi.fn() },
}));

import { App } from '../src/App.js';
import { useAppStore } from '../src/state/store.js';
import { ToastProvider } from '../src/ui/index.js';

beforeEach(() => {
  window.localStorage.clear();
  useAppStore.setState({
    cwd: '',
    id: null,
    route: { name: 'chat', sessionId: '' },
    pendingPermission: null,
    activeOverlay: null,
  });
  invokeMock.mockReset();
  listenMock.mockReset();
  listenMock.mockResolvedValue(() => undefined);
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === 'get_app_info') {
      return {
        name: 'Helion',
        version: '0.1.0',
        identifier: 'ai.helion.desktop',
        rustVersion: '1',
        sandboxStatus: {
          backend: 'None',
          backendName: 'none — OS-level containment is disabled',
          shellAllowed: true,
          guarantee: 'no OS-level containment — commands run unrestricted',
          allowNetwork: false,
          policyPath: '',
          policyLoaded: false,
        },
      };
    }
    if (cmd === 'get_sandbox_status')
      return {
        backend: 'None',
        backendName: 'none — OS-level containment is disabled',
        shellAllowed: true,
        guarantee: 'no OS-level containment — commands run unrestricted',
        allowNetwork: false,
        policyPath: '',
        policyLoaded: false,
      };
    if (cmd === 'sidecar_status')
      return {
        binaryPresent: true,
        connected: false,
        ready: false,
        sessionId: null,
        generation: 0,
      };
    if (cmd === 'ping') return 'pong';
    if (cmd === 'list_sessions') return [];
    return undefined;
  });
});

afterEach(() => {
  cleanup();
});

describe('App', () => {
  it('starts with the launcher and runtime details without a permanent status strip', async () => {
    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Welcome to Helion' })).toBeDefined();
    });
    expect(screen.getByText('Helion')).toBeDefined();
    expect(screen.getByLabelText('Open settings')).toBeDefined();
    expect(screen.queryByLabelText('Message Helion')).toBeNull();
    expect(screen.queryByTestId('utility-panel')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open project' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Guided setup' })).toBeDefined();
    // HELION_SHIP §6: no permanent bottom status strip competing with the
    // composer. Runtime facts live behind the header status control and
    // still show the mechanism's name, not a bare enum value, so a user
    // can tell "no containment" from "containment".
    expect(document.querySelector('.status-bar')).toBeNull();
    expect(screen.getByRole('button', { name: 'Search or jump to' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /Runtime/ }));
    expect(await screen.findByText('idle')).toBeDefined();
    expect(screen.getByText(/helion v0\.1\.0/)).toBeDefined();
    expect(screen.getAllByText(/OS-level containment is disabled/).length).toBeGreaterThan(0);
  });

  it('opens and closes quick settings from the title bar', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText('Open settings')).toBeDefined());
    fireEvent.click(screen.getByLabelText('Open settings'));
    expect(screen.getByRole('dialog', { name: 'Quick settings' })).toBeDefined();
    fireEvent.click(screen.getByLabelText('Close settings'));
    expect(screen.queryByRole('dialog', { name: 'Quick settings' })).toBeNull();
  });

  it('toggles the context sidebar with Ctrl+B', async () => {
    useAppStore.setState({ cwd: '/project' });
    render(<App />);
    await waitFor(() => {
      expect(document.querySelector('.context-sidebar')).not.toBeNull();
    });
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(document.querySelector('.context-sidebar')).toBeNull();
    fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
    expect(document.querySelector('.context-sidebar')).not.toBeNull();
  });

  it('renders a toast through the app-level ToastProvider composition', async () => {
    render(
      <ToastProvider>
        <App />
      </ToastProvider>,
    );
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Welcome to Helion' })).toBeDefined();
    });
    expect(document.querySelector('.hl-toast')).toBeNull();

    act(() => {
      useAppStore.setState({
        pendingPermission: {
          requestId: 'req-toast-1',
          tool: 'write_file',
          detail: 'detail',
          reason: 'reason',
          receivedAt: Date.now(),
        },
      });
    });

    await waitFor(() => {
      expect(document.querySelector('.hl-toast')).not.toBeNull();
    });
    expect(screen.getByText('Agent needs permission')).toBeDefined();
  });
});
