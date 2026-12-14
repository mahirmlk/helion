import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../state/store.js';
import type { ChatMessage } from '../../state/types.js';
import { RunHeader } from './RunHeader.js';

function userMessage(id: string, text: string): ChatMessage {
  return { id, role: 'user', text, createdAt: 1 };
}

afterEach(() => cleanup());

beforeEach(() => {
  window.localStorage.clear();
  useAppStore.setState({
    id: 'session-1',
    running: false,
    error: null,
    runStartedAt: null,
    runEndedAt: null,
    changedFiles: [],
    agentActions: [],
    messages: [],
    stopSession: vi.fn(async () => undefined),
    sendUserMessage: vi.fn(async () => undefined),
    navigate: vi.fn(),
  });
});

describe('RunHeader', () => {
  it('shows the working state with a Stop button while running', () => {
    useAppStore.setState({ running: true, runStartedAt: Date.now() });
    render(<RunHeader />);
    expect(screen.getByText('Working')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(useAppStore.getState().stopSession).toHaveBeenCalledWith('session-1');
  });

  it('retries by resending the last user message when a run fails', () => {
    useAppStore.setState({
      error: 'provider exploded',
      messages: [userMessage('u1', 'first question'), userMessage('u2', 'second question')],
    });
    render(<RunHeader />);

    expect(screen.getByText('Needs attention')).toBeDefined();
    expect(screen.getByText('provider exploded')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(useAppStore.getState().sendUserMessage).toHaveBeenCalledWith('second question');
    expect(useAppStore.getState().sendUserMessage).toHaveBeenCalledTimes(1);
  });

  it('disables retry when there is no user message to resend', () => {
    useAppStore.setState({ error: 'provider exploded' });
    render(<RunHeader />);
    expect(screen.getByRole('button', { name: 'Retry' })).toHaveProperty('disabled', true);
  });

  it('toggles the inspect list of agent actions', () => {
    useAppStore.setState({
      error: 'provider exploded',
      agentActions: [
        { id: 't1', toolName: 'bash', label: 'Run npm test', target: null, status: 'done' },
      ],
    });
    render(<RunHeader />);
    expect(screen.queryByText('Run npm test')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    expect(screen.getByText('Run npm test')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    expect(screen.queryByText('Run npm test')).toBeNull();
  });

  it('shows the completed state with a review-changes shortcut', () => {
    useAppStore.setState({ runEndedAt: Date.now(), changedFiles: ['src/a.ts'] });
    render(<RunHeader />);
    expect(screen.getByText('Completed')).toBeDefined();
    expect(screen.getByText('1 file changed')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
    expect(useAppStore.getState().navigate).toHaveBeenCalledWith({ name: 'files' });
  });
});
