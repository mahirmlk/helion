import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../state/store.js';
import { QueueEffects } from './QueueEffects.js';

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({
    running: false,
    error: null,
    stopRequested: false,
    queuePaused: false,
    queue: [],
    id: 's1',
    lastNotification: null,
  });
});

describe('QueueEffects', () => {
  it('drains the queue when a run ends naturally', async () => {
    const sendUserMessage = vi.fn(async () => {
      useAppStore.setState({ running: true });
    });
    useAppStore.setState({
      queue: [{ id: 'q1', text: 'hello', createdAt: 1 }],
      sendUserMessage,
    });
    render(<QueueEffects />);
    act(() => {
      useAppStore.setState({ running: true });
    });
    await act(async () => {
      useAppStore.setState({ running: false });
    });
    expect(sendUserMessage).toHaveBeenCalledWith('hello');
    expect(useAppStore.getState().queue).toEqual([]);
    expect(useAppStore.getState().lastNotification).toBeNull();
  });

  it('does not drain after a manual stop', async () => {
    const sendUserMessage = vi.fn(async () => {
      useAppStore.setState({ running: true });
    });
    useAppStore.setState({
      queue: [{ id: 'q1', text: 'hello', createdAt: 1 }],
      sendUserMessage,
    });
    render(<QueueEffects />);
    act(() => {
      useAppStore.setState({ running: true });
    });
    await act(async () => {
      useAppStore.setState({ running: false, stopRequested: true });
    });
    expect(sendUserMessage).not.toHaveBeenCalled();
    expect(useAppStore.getState().queue).toHaveLength(1);
  });

  it('does not drain while queue is paused', async () => {
    const sendUserMessage = vi.fn(async () => {
      useAppStore.setState({ running: true });
    });
    useAppStore.setState({
      queue: [{ id: 'q1', text: 'hello', createdAt: 1 }],
      queuePaused: true,
      sendUserMessage,
    });
    render(<QueueEffects />);
    act(() => {
      useAppStore.setState({ running: true });
    });
    await act(async () => {
      useAppStore.setState({ running: false });
    });
    expect(sendUserMessage).not.toHaveBeenCalled();
    expect(useAppStore.getState().queue).toHaveLength(1);
  });

  it('keeps the queued item and notifies when sending fails', async () => {
    const sendUserMessage = vi.fn(async () => {
      useAppStore.setState({ running: false, error: 'ipc down' });
    });
    useAppStore.setState({
      queue: [{ id: 'q1', text: 'hello', createdAt: 1 }],
      sendUserMessage,
    });
    render(<QueueEffects />);
    act(() => {
      useAppStore.setState({ running: true });
    });
    await act(async () => {
      useAppStore.setState({ running: false });
    });
    expect(sendUserMessage).toHaveBeenCalledWith('hello');
    expect(useAppStore.getState().queue.map((entry) => entry.id)).toEqual(['q1']);
    expect(useAppStore.getState().lastNotification?.kind).toBe('error');
    expect(useAppStore.getState().lastNotification?.message).toContain('kept in the queue');
  });
});
