import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../state/store.js';
import type { ChatMessage } from '../../state/types.js';
import { ActivityView } from './ActivityView.js';

afterEach(() => cleanup());

beforeEach(() => {
  window.localStorage.clear();
  useAppStore.setState({
    messages: [] as ChatMessage[],
    agentActions: [],
    changedFiles: [],
    pendingPermission: null,
    id: 'sess-1',
    openTab: vi.fn(),
    setOpenFile: vi.fn(),
    navigate: vi.fn(),
  });
});

describe('ActivityView', () => {
  it('shows the empty state when there is no activity', () => {
    render(<ActivityView />);
    expect(screen.getByText('No activity yet')).toBeDefined();
  });

  it('renders a timeline from agent actions and tool notes', () => {
    const at = Date.now();
    useAppStore.setState({
      agentActions: [
        {
          id: 't1',
          toolName: 'read_file',
          label: 'Read src/a.ts',
          target: 'src/a.ts',
          status: 'done',
        },
        { id: 't2', toolName: 'bash', label: 'Run npm test', target: null, status: 'running' },
      ],
      messages: [
        {
          id: 'm1',
          role: 'info',
          text: '\u2699 read_file(...)',
          toolName: 'read_file',
          createdAt: at,
        },
        { id: 'm2', role: 'info', text: '\u2699 bash(...)', toolName: 'bash', createdAt: at + 1 },
      ],
    });
    render(<ActivityView />);

    const timeline = screen.getByRole('list', { name: 'Agent activity timeline' });
    expect(timeline).toBeDefined();
    expect(screen.getByText('Read src/a.ts')).toBeDefined();
    expect(screen.getByText('Run npm test')).toBeDefined();
  });

  it('filters the timeline by category', () => {
    const at = Date.now();
    useAppStore.setState({
      agentActions: [
        {
          id: 't1',
          toolName: 'read_file',
          label: 'Read src/a.ts',
          target: 'src/a.ts',
          status: 'done',
        },
      ],
      messages: [
        {
          id: 'm1',
          role: 'info',
          text: '\u2699 read_file(...)',
          toolName: 'read_file',
          createdAt: at,
        },
        { id: 'm2', role: 'error', text: 'shell exited 1', createdAt: at + 2 },
      ],
    });
    render(<ActivityView />);

    expect(screen.getByText('Read src/a.ts')).toBeDefined();
    expect(screen.getByText('shell exited 1')).toBeDefined();

    fireEvent.click(screen.getByRole('radio', { name: 'Errors' }));

    expect(screen.getByText('shell exited 1')).toBeDefined();
    expect(screen.queryByText('Read src/a.ts')).toBeNull();
  });

  it('shows a per-filter empty state when the filter has no events', () => {
    const at = Date.now();
    useAppStore.setState({
      agentActions: [
        {
          id: 't1',
          toolName: 'read_file',
          label: 'Read src/a.ts',
          target: 'src/a.ts',
          status: 'done',
        },
      ],
      messages: [
        {
          id: 'm1',
          role: 'info',
          text: '\u2699 read_file(...)',
          toolName: 'read_file',
          createdAt: at,
        },
      ],
    });
    render(<ActivityView />);

    fireEvent.click(screen.getByRole('radio', { name: 'Terminal' }));
    expect(screen.getByText('No terminal events yet')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Show all activity' }));
    expect(screen.getByText('Read src/a.ts')).toBeDefined();
  });

  it('opens the target file from a timeline row', () => {
    const at = Date.now();
    useAppStore.setState({
      agentActions: [
        {
          id: 't1',
          toolName: 'read_file',
          label: 'Read src/a.ts',
          target: 'src/a.ts',
          status: 'done',
        },
      ],
      messages: [
        {
          id: 'm1',
          role: 'info',
          text: '\u2699 read_file(...)',
          toolName: 'read_file',
          createdAt: at,
        },
      ],
    });
    render(<ActivityView />);

    fireEvent.click(screen.getByText('Read src/a.ts'));
    expect(useAppStore.getState().openTab).toHaveBeenCalledWith('src/a.ts');
    expect(useAppStore.getState().navigate).toHaveBeenCalledWith({ name: 'files' });
  });
});
