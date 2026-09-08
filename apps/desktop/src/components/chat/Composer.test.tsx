import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Composer } from './Composer.js';
import { useAppStore } from '../../state/store.js';

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({
    draft: '',
    id: 'sess_1',
    cwd: '/proj',
    running: false,
    error: null,
    sessions: [],
    sessionOverrides: {},
    sendUserMessage: vi.fn().mockResolvedValue(undefined),
    startSession: vi.fn().mockResolvedValue(undefined),
    stopSession: vi.fn().mockResolvedValue(undefined),
  });
});

describe('Composer', () => {
  it('disables send when the draft is empty', () => {
    render(<Composer />);
    const send = screen.getByRole('button', { name: 'Send message' });
    expect(send).toHaveProperty('disabled', true);
  });

  it('enables send with a non-empty draft and sends on Ctrl+Enter', async () => {
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: 'hello world' } });
    const send = screen.getByRole('button', { name: 'Send message' });
    expect(send).toHaveProperty('disabled', false);
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });
    await waitFor(() => {
      expect(useAppStore.getState().sendUserMessage).toHaveBeenCalledWith('hello world');
    });
  });

  it('clears the draft after sending', async () => {
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: 'hello' } });
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });
    await waitFor(() => {
      expect(useAppStore.getState().draft).toBe('');
    });
  });

  it('Escape stops the agent while running', () => {
    useAppStore.setState({ running: true });
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.keyDown(textarea, { key: 'Escape' });
    expect(useAppStore.getState().stopSession).toHaveBeenCalled();
  });

  it('shows a Stop button instead of Send while running', () => {
    useAppStore.setState({ running: true });
    render(<Composer />);
    expect(screen.getByRole('button', { name: /Stop/ })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Send message' })).toBeNull();
  });

  it('disables the textarea when no project is open', () => {
    useAppStore.setState({ cwd: '' });
    render(<Composer />);
    expect(screen.getByLabelText('Message Helion')).toHaveProperty('disabled', true);
  });

  it('starts a session automatically when none is active before sending', async () => {
    useAppStore.setState({ id: null });
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: 'first message' } });
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });
    await waitFor(() => {
      expect(useAppStore.getState().startSession).toHaveBeenCalledWith('/proj');
    });
  });

  it('inserts command text into the draft from the command menu', () => {
    render(<Composer />);
    fireEvent.click(screen.getByRole('button', { name: 'Commands' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '/plan' }));
    expect(useAppStore.getState().draft.startsWith('/plan ')).toBe(true);
  });

  it('lists every available command in the command menu', () => {
    render(<Composer />);
    fireEvent.click(screen.getByRole('button', { name: 'Commands' }));
    for (const command of ['/review', '/fix', '/test', '/explain', '/search', '/commit']) {
      expect(screen.getByRole('menuitem', { name: command })).toBeDefined();
    }
  });

  it('inserts another command into the draft', () => {
    render(<Composer />);
    fireEvent.click(screen.getByRole('button', { name: 'Commands' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '/test' }));
    expect(useAppStore.getState().draft).toBe('/test ');
  });

  it('lists sessions in the context picker and inserts an @mention into the draft', () => {
    useAppStore.setState({
      sessions: [
        {
          id: 's9',
          title: 'Fix the login bug',
          model: 'test-model',
          createdAt: 1,
          updatedAt: 2,
        },
      ],
    });
    render(<Composer />);

    fireEvent.click(screen.getByRole('button', { name: 'Add context' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '@Fix the login bug' }));

    expect(useAppStore.getState().draft).toBe('@Fix the login bug ');
  });

  it('shows an honest empty entry when there are no sessions to reference', () => {
    render(<Composer />);
    fireEvent.click(screen.getByRole('button', { name: 'Add context' }));
    const entry = screen.getByRole('menuitem', { name: 'No sessions yet' });
    expect(entry).toHaveProperty('disabled', true);
  });

  it('shows attachment options as honestly disabled', () => {
    render(<Composer />);
    fireEvent.click(screen.getByRole('button', { name: 'Add attachment' }));

    for (const label of [
      'Attach file (not yet available)',
      'Attach folder (not yet available)',
      'Image (not yet available)',
      'Terminal output (not yet available)',
    ]) {
      expect(screen.getByRole('menuitem', { name: label })).toHaveProperty('disabled', true);
    }
  });
});
