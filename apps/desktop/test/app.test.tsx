// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

beforeEach(() => {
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
          allowNetwork: false,
          policyPath: '',
          policyLoaded: false,
        },
      };
    }
    if (cmd === 'get_sandbox_status')
      return {
        backend: 'None',
        allowNetwork: false,
        policyPath: '',
        policyLoaded: false,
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
  it('renders the three-pane layout shell with status bar', async () => {
    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('Chat')).toBeDefined();
    });
    expect(screen.getByText('Helion')).toBeDefined();
    expect(screen.getByLabelText('Open settings')).toBeDefined();
    expect(screen.getByLabelText('Message Helion')).toBeDefined();
    expect(screen.getByText(/helion v0\.1\.0/)).toBeDefined();
    expect(screen.getByText(/None/)).toBeDefined();
  });

  it('opens and closes quick settings from the title bar', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText('Open settings')).toBeDefined());
    fireEvent.click(screen.getByLabelText('Open settings'));
    expect(screen.getByRole('dialog', { name: 'Quick settings' })).toBeDefined();
    fireEvent.click(screen.getByLabelText('Close settings'));
    expect(screen.queryByRole('dialog', { name: 'Quick settings' })).toBeNull();
  });
});
