import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../state/store.js';
import type { PendingPermission } from '../../state/types.js';
import { TasksView } from './TasksView.js';

afterEach(() => cleanup());

beforeEach(() => {
  window.localStorage.clear();
  useAppStore.setState({
    running: false,
    id: null,
    cwd: '/proj',
    messages: [],
    sessions: [],
    sessionOverrides: {},
    agentActions: [],
    runStartedAt: null,
    pendingPermission: null,
    stopSession: vi.fn(async () => undefined),
    startSession: vi.fn(async () => undefined),
    navigate: vi.fn(),
  });
});

describe('TasksView', () => {
  it('shows the empty state when there is no agent work', () => {
    render(<TasksView />);
    expect(screen.getByText('No agent work right now')).toBeDefined();
    expect(screen.getByRole('button', { name: 'New session' })).toHaveProperty('disabled', false);
  });

  it('disables the empty-state action when no project is open', () => {
    useAppStore.setState({ cwd: '' });
    render(<TasksView />);
    expect(screen.getByRole('button', { name: 'New session' })).toHaveProperty('disabled', true);
  });

  it('renders a running task and wires Stop to stopSession', () => {
    useAppStore.setState({
      running: true,
      id: 'sess-1',
      messages: [{ id: 'u1', role: 'user', text: 'build the thing', createdAt: 1 }],
      agentActions: [
        { id: 't1', toolName: 'bash', label: 'Run npm test', target: null, status: 'running' },
      ],
      runStartedAt: Date.now(),
    });
    render(<TasksView />);

    expect(screen.getByText('Running')).toBeDefined();
    expect(screen.getAllByText('build the thing').length).toBeGreaterThan(0);
    expect(screen.getByText('Run npm test')).toBeDefined();
    expect(screen.queryByLabelText('Pause task (not yet available)')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(useAppStore.getState().stopSession).toHaveBeenCalled();
  });

  it('renders a blocked task while a permission is pending', () => {
    const pending: PendingPermission = {
      requestId: 'req-1',
      actionKey: 'file_write:src-a',
      tool: 'write_file',
      detail: 'wants to write src/a.ts',
      reason: 'needs approval',
      receivedAt: Date.now(),
    };
    useAppStore.setState({ pendingPermission: pending, id: 'sess-1' });
    render(<TasksView />);

    expect(screen.getByText('Blocked')).toBeDefined();
    expect(screen.getByText('Waiting for permission: write_file')).toBeDefined();
  });

  it('opens the session from the task card', () => {
    useAppStore.setState({
      running: true,
      id: 'sess-1',
      runStartedAt: Date.now(),
    });
    render(<TasksView />);

    fireEvent.click(screen.getByRole('button', { name: 'Open session' }));
    expect(useAppStore.getState().navigate).toHaveBeenCalledWith({
      name: 'chat',
      sessionId: 'sess-1',
    });
  });

  it('shows no stop control outside a task card', () => {
    render(<TasksView />);
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  });
});
