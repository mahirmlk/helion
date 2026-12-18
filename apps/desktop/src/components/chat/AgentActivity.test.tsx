import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { describeToolCall } from '../../state/slices/chat.js';
import { useAppStore } from '../../state/store.js';
import { AgentActivity } from './AgentActivity.js';

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({ agentActions: [], running: false });
});

describe('describeToolCall', () => {
  it('renders reads as friendly file labels', () => {
    const result = describeToolCall('read_file', { path: 'src/auth/session.ts' });
    expect(result.label).toBe('Read src/auth/session.ts');
    expect(result.target).toBe('src/auth/session.ts');
  });

  it('renders searches with a quoted term', () => {
    const result = describeToolCall('grep', { pattern: 'refreshToken' });
    expect(result.label).toBe('Search "refreshToken"');
    expect(result.target).toBeNull();
  });

  it('renders writes as edits with the target file', () => {
    const result = describeToolCall('edit_file', { path: 'src/api/client.ts' });
    expect(result.label).toBe('Edit src/api/client.ts');
    expect(result.target).toBe('src/api/client.ts');
  });

  it('renders shell commands as run labels', () => {
    const result = describeToolCall('bash', { command: 'npm test' });
    expect(result.label).toBe('Run npm test');
    expect(result.target).toBeNull();
  });

  it('falls back to the tool name when args are unrecognised', () => {
    const result = describeToolCall('frobnicate', { unknown: true });
    expect(result.label).toBe('frobnicate');
    expect(result.target).toBeNull();
  });
});

describe('AgentActivity component', () => {
  it('shows a collapsed summary with the action count', () => {
    useAppStore.setState({
      agentActions: [
        {
          id: '1',
          toolName: 'read_file',
          label: 'Read src/auth/session.ts',
          target: 'src/auth/session.ts',
          status: 'done',
        },
        {
          id: '2',
          toolName: 'grep',
          label: 'Search "refreshToken"',
          target: null,
          status: 'running',
        },
      ],
      running: true,
    });
    render(<AgentActivity />);
    expect(screen.getByText(/2 actions/)).toBeDefined();
    expect(screen.queryByText('Read src/auth/session.ts')).toBeNull();
  });

  it('expands to friendly labels and never shows raw tool JSON', () => {
    useAppStore.setState({
      agentActions: [
        {
          id: '1',
          toolName: 'read_file',
          label: 'Read src/auth/session.ts',
          target: 'src/auth/session.ts',
          status: 'done',
        },
        { id: '2', toolName: 'bash', label: 'Run npm test', target: null, status: 'error' },
      ],
      running: false,
    });
    const { container } = render(<AgentActivity />);
    fireEvent.click(screen.getByRole('button', { name: /actions/ }));
    expect(screen.getByText('Read src/auth/session.ts')).toBeDefined();
    expect(screen.getByText('Run npm test')).toBeDefined();
    expect(container.textContent).not.toContain('{');
    expect(container.textContent).not.toContain('toolName');
  });

  it('expands per-action details with tool, duration and bounded output', () => {
    useAppStore.setState({
      agentActions: [
        {
          id: '1',
          toolName: 'bash',
          label: 'Run npm test',
          target: null,
          status: 'done',
          output: '12 passed',
          durationMs: 2400,
        },
      ],
      running: false,
    });
    render(<AgentActivity />);
    expect(screen.getByText(/1 action · 2\.4s/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /action/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Show details for Run npm test' }));
    expect(screen.getByText(/bash · 2\.4s/)).toBeDefined();
    expect(screen.getByText('12 passed')).toBeDefined();
  });

  it('renders nothing without actions', () => {
    const { container } = render(<AgentActivity />);
    expect(container.firstChild).toBeNull();
  });
});
