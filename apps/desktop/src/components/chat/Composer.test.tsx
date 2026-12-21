import { open } from '@tauri-apps/plugin-dialog';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../state/store.js';
import { Composer } from './Composer.js';

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));
afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({
    draft: '',
    contextChips: [],
    sessionMode: 'build',
    id: 'sess_1',
    cwd: '/proj',
    running: false,
    error: null,
    messages: [],
    tabs: [],
    openFile: null,
    changedFiles: [],
    sessions: [],
    sessionOverrides: {},
    sendUserMessage: vi.fn().mockResolvedValue(true),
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

  it('does not submit or accept suggestions during IME composition', async () => {
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: 'hello' } });
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true, isComposing: true });
    await act(async () => {});
    expect(useAppStore.getState().sendUserMessage).not.toHaveBeenCalled();
    expect(useAppStore.getState().draft).toBe('hello');

    // Suggestion acceptance is suppressed mid-composition too.
    fireEvent.change(textarea, { target: { value: '/he' } });
    fireEvent.keyDown(textarea, { key: 'Enter', isComposing: true });
    expect(useAppStore.getState().draft).toBe('/he');
    expect(useAppStore.getState().sendUserMessage).not.toHaveBeenCalled();
  });

  it('opens the shared model picker from the composer footer', async () => {
    render(<Composer />);
    fireEvent.click(screen.getByRole('button', { name: 'Switch model' }));
    expect(await screen.findByRole('dialog', { name: 'Switch model' })).toBeDefined();
    expect(screen.getByLabelText('Model id')).toBeDefined();
  });

  it('disables the composer model picker without an active session', () => {
    useAppStore.setState({ id: null });
    render(<Composer />);
    expect(screen.getByRole('button', { name: 'Switch model' })).toHaveProperty('disabled', true);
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
      expect(useAppStore.getState().startSession).toHaveBeenCalledWith('/proj', undefined, false, {
        plan: false,
      });
    });
  });

  it('inserts command text into the draft from the command menu', () => {
    render(<Composer />);
    fireEvent.click(screen.getByRole('button', { name: 'Commands' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '/review' }));
    expect(useAppStore.getState().draft.startsWith('/review ')).toBe(true);
  });

  it('does not offer /plan as text (mode is the Plan/Build toggle)', () => {
    render(<Composer />);
    fireEvent.click(screen.getByRole('button', { name: 'Commands' }));
    expect(screen.queryByRole('menuitem', { name: '/plan' })).toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'Mode for the next session' })).toBeDefined();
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

  it('attaches selected project files without sending a message', async () => {
    vi.mocked(open).mockResolvedValueOnce(['/proj/src/main.ts']);
    render(<Composer />);
    fireEvent.click(screen.getByRole('button', { name: 'Add attachment' }));
    fireEvent.click(screen.getByText('Choose project files…'));
    await screen.findByText('src/main.ts');
    expect(useAppStore.getState().contextChips).toEqual(['src/main.ts']);
    expect(useAppStore.getState().sendUserMessage).not.toHaveBeenCalled();
  });

  it('rejects files from a sibling project with a shared prefix', async () => {
    vi.mocked(open).mockResolvedValueOnce(['/project/file.ts']);
    render(<Composer />);
    fireEvent.click(screen.getByRole('button', { name: 'Add attachment' }));
    fireEvent.click(screen.getByText('Choose project files…'));
    await screen.findByText(/No files were attached/);
    expect(useAppStore.getState().contextChips).toEqual([]);
  });

  it('confirms a new session when changing the active mode and keeps the draft', async () => {
    useAppStore.setState({ draft: 'keep my draft', model: 'test-model' });
    render(<Composer />);
    fireEvent.click(screen.getByRole('radio', { name: 'Plan' }));
    expect(useAppStore.getState().startSession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Start session'));
    await waitFor(() =>
      expect(useAppStore.getState().startSession).toHaveBeenCalledWith(
        '/proj',
        expect.anything(),
        false,
        { plan: true },
      ),
    );
    expect(useAppStore.getState().draft).toBe('keep my draft');
  });
});

describe('Composer suggestions', () => {
  it('suggests commands while typing a slash command and inserts on Enter', () => {
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: '/p' } });
    expect(screen.getByRole('listbox', { name: 'Slash commands' })).toBeDefined();
    expect(screen.getByRole('option', { name: /\/plan/ })).toBeDefined();
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(useAppStore.getState().draft).toBe('/plan ');
  });

  it('navigates the command list with arrow keys instead of recalling history', () => {
    useAppStore.setState({ history: ['/old message'] });
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: '/' } });
    expect(screen.getByRole('listbox', { name: 'Slash commands' })).toBeDefined();
    fireEvent.keyDown(textarea, { key: 'ArrowDown' });
    expect(useAppStore.getState().draft).toBe('/');
    fireEvent.keyDown(textarea, { key: 'ArrowUp' });
    expect(useAppStore.getState().draft).toBe('/');
  });

  it('Escape dismisses the suggestions until the query changes', () => {
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: '/p' } });
    fireEvent.keyDown(textarea, { key: 'Escape' });
    expect(screen.queryByRole('listbox', { name: 'Slash commands' })).toBeNull();
    expect(useAppStore.getState().draft).toBe('/p');
    fireEvent.change(textarea, { target: { value: '/pl' } });
    expect(screen.getByRole('listbox', { name: 'Slash commands' })).toBeDefined();
  });

  it('executes /new by starting a session and clearing the draft', () => {
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: '/new' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(useAppStore.getState().startSession).toHaveBeenCalledWith('/proj');
    expect(useAppStore.getState().draft).toBe('');
  });

  it('executes /clear by clearing the conversation', () => {
    useAppStore.setState({
      messages: [{ id: 'm1', role: 'user', text: 'hi', createdAt: 0 }],
    });
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: '/clear' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(useAppStore.getState().messages).toEqual([]);
  });

  it('executes /model by opening model settings', () => {
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: '/model' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(useAppStore.getState().route).toEqual({ name: 'settings', section: 'models' });
  });

  it('still sends the raw command text with Ctrl+Enter instead of accepting the suggestion', async () => {
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: '/plan' } });
    fireEvent.keyDown(textarea, { key: 'Enter', ctrlKey: true });
    await waitFor(() => {
      expect(useAppStore.getState().sendUserMessage).toHaveBeenCalledWith('/plan');
    });
  });

  it('suggests files and sessions for @ mentions and completes the mention', () => {
    useAppStore.setState({
      tabs: [{ id: 't1', path: 'src/fix.ts', pinned: false }],
      openFile: null,
      changedFiles: ['src/other.ts'],
      sessions: [{ id: 's1', title: 'Fix streaming bug', model: 'm', createdAt: 1, updatedAt: 2 }],
    });
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: 'look at @fix' } });
    expect(screen.getByRole('listbox', { name: 'Mentions' })).toBeDefined();
    expect(screen.getByText('src/fix.ts')).toBeDefined();
    expect(screen.getByText('Fix streaming bug')).toBeDefined();
    fireEvent.click(screen.getByText('src/fix.ts'));
    expect(useAppStore.getState().draft).toBe('look at @src/fix.ts ');
  });

  it('completes a session mention with Enter', () => {
    useAppStore.setState({
      tabs: [],
      changedFiles: [],
      sessions: [{ id: 's1', title: 'Auth refactor', model: 'm', createdAt: 1, updatedAt: 2 }],
    });
    render(<Composer />);
    const textarea = screen.getByLabelText('Message Helion');
    fireEvent.change(textarea, { target: { value: 'continue @auth' } });
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(useAppStore.getState().draft).toBe('continue @Auth refactor ');
  });
});
