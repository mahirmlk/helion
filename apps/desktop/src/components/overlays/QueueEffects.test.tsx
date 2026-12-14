import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueuedMessage } from '../../state/slices/composer.js';
import { useAppStore } from '../../state/store.js';
import { QueueEffects } from './QueueEffects.js';

afterEach(() => cleanup());

const completedPassed = { kind: 'completed', reason: 'completed', checks: 'passed' } as const;

function queued(text: string): QueuedMessage {
  return { id: 'q1', text, createdAt: 1, sessionId: 's1', cwd: '/proj', generation: null };
}

beforeEach(() => {
  useAppStore.setState({
    running: false,
    error: null,
    stopRequested: false,
    queuePaused: false,
    queue: [],
    id: 's1',
    cwd: '/proj',
    sessionGeneration: null,
    turnOutcome: null,
    lastNotification: null,
  });
});

describe('QueueEffects', () => {
  it('drains the queue when a run completes with passing checks', async () => {
    const sendUserMessage = vi.fn(async () => {
      useAppStore.setState({ running: true });
      return true;
    });
    useAppStore.setState({
      queue: [queued('hello')],
      sendUserMessage,
    });
    render(<QueueEffects />);
    act(() => {
      useAppStore.setState({ running: true });
    });
    await act(async () => {
      useAppStore.setState({ running: false, turnOutcome: completedPassed });
    });
    expect(sendUserMessage).toHaveBeenCalledWith('hello');
    expect(useAppStore.getState().queue).toEqual([]);
    expect(useAppStore.getState().lastNotification).toBeNull();
  });

  it('does not drain after a manual stop (aborted outcome)', async () => {
    const sendUserMessage = vi.fn(async () => {
      useAppStore.setState({ running: true });
      return true;
    });
    useAppStore.setState({
      queue: [queued('hello')],
      sendUserMessage,
    });
    render(<QueueEffects />);
    act(() => {
      useAppStore.setState({ running: true });
    });
    await act(async () => {
      useAppStore.setState({
        running: false,
        stopRequested: true,
        turnOutcome: { kind: 'aborted', reason: 'aborted' },
      });
    });
    expect(sendUserMessage).not.toHaveBeenCalled();
    expect(useAppStore.getState().queue).toHaveLength(1);
  });

  it('does not drain while queue is paused', async () => {
    const sendUserMessage = vi.fn(async () => {
      useAppStore.setState({ running: true });
      return true;
    });
    useAppStore.setState({
      queue: [queued('hello')],
      queuePaused: true,
      sendUserMessage,
    });
    render(<QueueEffects />);
    act(() => {
      useAppStore.setState({ running: true });
    });
    await act(async () => {
      useAppStore.setState({ running: false, turnOutcome: completedPassed });
    });
    expect(sendUserMessage).not.toHaveBeenCalled();
    expect(useAppStore.getState().queue).toHaveLength(1);
  });

  it('keeps the queued item and notifies when sending fails', async () => {
    const sendUserMessage = vi.fn(async () => {
      useAppStore.setState({ running: false, error: 'ipc down' });
      return false;
    });
    useAppStore.setState({
      queue: [queued('hello')],
      sendUserMessage,
    });
    render(<QueueEffects />);
    act(() => {
      useAppStore.setState({ running: true });
    });
    await act(async () => {
      useAppStore.setState({ running: false, turnOutcome: completedPassed });
    });
    expect(sendUserMessage).toHaveBeenCalledWith('hello');
    expect(useAppStore.getState().queue.map((entry) => entry.id)).toEqual(['q1']);
    expect(useAppStore.getState().lastNotification?.kind).toBe('error');
    expect(useAppStore.getState().lastNotification?.message).toContain('kept in the queue');
  });
});
