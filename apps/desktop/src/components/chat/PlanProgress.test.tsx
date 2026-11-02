import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useAppStore } from '../../state/store.js';
import type { ChatMessage } from '../../state/types.js';
import { PlanProgress } from './PlanProgress.js';

afterEach(() => cleanup());

function planMessage(steps: Array<{ id: string; tool: string; status: string }>): ChatMessage {
  return {
    id: 'm-plan',
    role: 'info',
    text: 'plan',
    createdAt: 0,
    planSteps: steps.map((step) => ({
      id: step.id,
      tool: step.tool,
      status: step.status as 'pending' | 'running' | 'done' | 'error',
    })),
  };
}

beforeEach(() => {
  useAppStore.setState({ messages: [] });
});

describe('PlanProgress', () => {
  it('stays hidden when the conversation has no plan', () => {
    useAppStore.setState({
      messages: [{ id: 'm1', role: 'user', text: 'hi', createdAt: 0 }],
    });
    const { container } = render(<PlanProgress />);
    expect(container.querySelector('.plan-progress')).toBeNull();
  });

  it('shows the live plan with step counts and completion', () => {
    useAppStore.setState({
      messages: [
        planMessage([
          { id: 'a', tool: 'read_file', status: 'done' },
          { id: 'b', tool: 'edit_file', status: 'running' },
          { id: 'c', tool: 'run_tests', status: 'pending' },
        ]),
      ],
    });
    render(<PlanProgress />);
    expect(screen.getByText('Plan')).toBeDefined();
    expect(screen.getByText('step 2 of 3')).toBeDefined();
    const bar = screen.getByRole('progressbar', { name: 'Plan completion: 33%' });
    expect(bar).toBeDefined();
    expect(screen.getByText('run_tests')).toBeDefined();
  });

  it('flags a failed plan', () => {
    useAppStore.setState({
      messages: [
        planMessage([
          { id: 'a', tool: 'read_file', status: 'done' },
          { id: 'b', tool: 'run_tests', status: 'error' },
        ]),
      ],
    });
    render(<PlanProgress />);
    expect(screen.getByText('needs attention')).toBeDefined();
  });

  it('updates as steps complete', () => {
    useAppStore.setState({
      messages: [
        planMessage([
          { id: 'a', tool: 'read_file', status: 'done' },
          { id: 'b', tool: 'edit_file', status: 'running' },
        ]),
      ],
    });
    render(<PlanProgress />);
    expect(screen.getByText('step 2 of 2')).toBeDefined();
    act(() => {
      useAppStore.setState({
        messages: [
          planMessage([
            { id: 'a', tool: 'read_file', status: 'done' },
            { id: 'b', tool: 'edit_file', status: 'done' },
          ]),
        ],
      });
    });
    expect(screen.getByText('2/2 done')).toBeDefined();
  });
});
