import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueuedMessage } from '../../state/slices/composer.js';
import { useAppStore } from '../../state/store.js';
import { QueueEffects } from '../overlays/QueueEffects.js';
import { Composer } from './Composer.js';

function queued(text: string): QueuedMessage {
  return {
    id: `q_${text}`,
    text,
    createdAt: 0,
    sessionId: 's1',
    cwd: '/proj',
    generation: null,
  };
}

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({
    draft: '',
    cwd: '/proj',
    id: 's1',
    running: false,
    error: null,
    queue: [],
    queuePaused: false,
    history: [],
    sendUserMessage: vi.fn().mockResolvedValue(true),
    startSession: vi.fn().mockResolvedValue(undefined),
    stopSession: vi.fn().mockResolvedValue(undefined),
  });
});

describe('Composer queue', () => {
  it('treats plain Enter as a newline while running (queue is explicit)', () => {
    useAppStore.setState({ running: true });
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: 'follow up task' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(useAppStore.getState().queue).toHaveLength(0);
    expect(useAppStore.getState().draft).toBe('follow up task');
    expect(useAppStore.getState().sendUserMessage).not.toHaveBeenCalled();
  });

  it('queues via the explicit Queue button while running', () => {
    useAppStore.setState({ running: true });
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: 'follow up task' } });
    fireEvent.click(screen.getByRole('button', { name: 'Queue message' }));
    expect(useAppStore.getState().queue.map((entry) => entry.text)).toEqual(['follow up task']);
    expect(useAppStore.getState().draft).toBe('');
    expect(useAppStore.getState().sendUserMessage).not.toHaveBeenCalled();
  });

  it('queues instead of sending on Ctrl+Enter while running', () => {
    useAppStore.setState({ running: true });
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: 'queued via ctrl' } });
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });
    expect(useAppStore.getState().queue).toHaveLength(1);
    expect(useAppStore.getState().sendUserMessage).not.toHaveBeenCalled();
  });

  it('still sends on Ctrl+Enter when not running', () => {
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: 'direct send' } });
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });
    expect(useAppStore.getState().queue).toHaveLength(0);
  });

  it('shows the QUEUED panel with a count', () => {
    useAppStore.getState().enqueue('first');
    useAppStore.getState().enqueue('second');
    render(<Composer />);
    expect(screen.getByText('QUEUED · 2')).toBeDefined();
  });

  it('reorders queued messages up and down', () => {
    useAppStore.getState().enqueue('first');
    useAppStore.getState().enqueue('second');
    render(<Composer />);
    const upButtons = screen.getAllByRole('button', { name: 'Move queued message up' });
    fireEvent.click(upButtons[1]!);
    expect(useAppStore.getState().queue.map((entry) => entry.text)).toEqual(['second', 'first']);
    const downButtons = screen.getAllByRole('button', { name: 'Move queued message down' });
    fireEvent.click(downButtons[0]!);
    expect(useAppStore.getState().queue.map((entry) => entry.text)).toEqual(['first', 'second']);
  });

  it('deletes a queued message', () => {
    useAppStore.getState().enqueue('first');
    useAppStore.getState().enqueue('second');
    render(<Composer />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete queued message' })[0]!);
    expect(useAppStore.getState().queue.map((entry) => entry.text)).toEqual(['second']);
  });

  it('edits a queued message inline', () => {
    useAppStore.getState().enqueue('first');
    render(<Composer />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit queued message' }));
    const input = screen.getByLabelText('Edit queued message');
    fireEvent.change(input, { target: { value: 'first (edited)' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(useAppStore.getState().queue[0]?.text).toBe('first (edited)');
  });

  it('pauses and resumes the queue', () => {
    useAppStore.getState().enqueue('first');
    render(<Composer />);
    fireEvent.click(screen.getByRole('button', { name: 'Pause queue' }));
    expect(useAppStore.getState().queuePaused).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Resume queue' }));
    expect(useAppStore.getState().queuePaused).toBe(false);
  });
});

describe('Composer history recall', () => {
  it('recalls the most recent prompt with ArrowUp when empty', () => {
    useAppStore.getState().pushHistory('earlier prompt');
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(useAppStore.getState().draft).toBe('earlier prompt');
  });

  it('steps forward with ArrowDown and clears at the end', () => {
    useAppStore.getState().pushHistory('older');
    useAppStore.getState().pushHistory('newer');
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(useAppStore.getState().draft).toBe('newer');
    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(useAppStore.getState().draft).toBe('older');
    fireEvent.keyDown(textarea, { key: 'ArrowDown' });
    expect(useAppStore.getState().draft).toBe('newer');
    fireEvent.keyDown(textarea, { key: 'ArrowDown' });
    expect(useAppStore.getState().draft).toBe('');
  });

  it('does not recall history when the draft has user text', () => {
    useAppStore.getState().pushHistory('earlier prompt');
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: 'fresh idea' } });
    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(useAppStore.getState().draft).toBe('fresh idea');
  });

  it('pushes sent messages into history', async () => {
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: 'sent message' } });
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });
    await vi.waitFor(() => {
      expect(useAppStore.getState().history).toContain('sent message');
    });
  });
});

describe('QueueEffects drain', () => {
  const completedPassed = { kind: 'completed', reason: 'completed', checks: 'passed' } as const;

  it('sends the next scoped queued message after a completed checked turn', async () => {
    const sendUserMessage = vi.fn().mockResolvedValue(true);
    useAppStore.setState({
      running: true,
      id: 's1',
      cwd: '/proj',
      sessionGeneration: null,
      queuePaused: false,
      turnOutcome: null,
      queue: [queued('next task')],
      sendUserMessage,
    });
    render(<QueueEffects />);
    await act(async () => {
      useAppStore.setState({ running: false, turnOutcome: completedPassed });
    });
    expect(sendUserMessage).toHaveBeenCalledWith('next task');
    expect(useAppStore.getState().queue).toHaveLength(0);
  });

  it('does not drain while the queue is paused', () => {
    const sendUserMessage = vi.fn().mockResolvedValue(true);
    useAppStore.setState({
      running: true,
      id: 's1',
      queuePaused: true,
      turnOutcome: completedPassed,
      queue: [queued('held back')],
      sendUserMessage,
    });
    render(<QueueEffects />);
    act(() => {
      useAppStore.setState({ running: false });
    });
    expect(sendUserMessage).not.toHaveBeenCalled();
    expect(useAppStore.getState().queue).toHaveLength(1);
  });

  it('does not drain after a failed run', () => {
    const sendUserMessage = vi.fn().mockResolvedValue(true);
    useAppStore.setState({
      running: true,
      id: 's1',
      error: 'boom',
      turnOutcome: { kind: 'error', reason: 'error', message: 'boom' },
      queue: [queued('never sent')],
      sendUserMessage,
    });
    render(<QueueEffects />);
    act(() => {
      useAppStore.setState({ running: false });
    });
    expect(sendUserMessage).not.toHaveBeenCalled();
  });

  it('does not drain into a different session than the entry was queued for', async () => {
    const sendUserMessage = vi.fn().mockResolvedValue(true);
    useAppStore.setState({
      running: true,
      id: 's2',
      cwd: '/proj',
      sessionGeneration: null,
      queuePaused: false,
      turnOutcome: completedPassed,
      queue: [queued('for s1')],
      sendUserMessage,
    });
    render(<QueueEffects />);
    await act(async () => {
      useAppStore.setState({ running: false });
    });
    expect(sendUserMessage).not.toHaveBeenCalled();
    expect(useAppStore.getState().queue).toHaveLength(1);
  });
});
