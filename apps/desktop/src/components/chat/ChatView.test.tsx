import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../state/store.js';
import type { ChatMessage } from '../../state/types.js';
import { ChatView } from './ChatView.js';

afterEach(() => cleanup());

beforeEach(() => {
  window.localStorage.clear();
  useAppStore.setState({
    route: { name: 'chat', sessionId: '' },
    id: 's1',
    cwd: '/proj',
    model: 'test-model',
    running: false,
    error: null,
    messages: [] as ChatMessage[],
    sessions: [],
    sessionOverrides: {},
    projects: [],
    openFile: null,
    contextChips: [],
    sendUserMessage: vi.fn(async () => true),
  });
});

describe('ChatView error presentation', () => {
  it('offers project setup without a disabled composer when no project is open', () => {
    useAppStore.setState({ cwd: '', id: null });
    render(<ChatView />);
    expect(screen.getByRole('button', { name: 'Open project' })).toBeDefined();
    expect(screen.queryByLabelText('Message Helion')).toBeNull();
  });

  it('prepares a starter prompt without sending or overwriting an existing draft', () => {
    useAppStore.setState({ draft: '' });
    render(<ChatView />);
    fireEvent.click(screen.getByText('Explore the code'));
    expect(useAppStore.getState().draft).toContain('entry points');
    expect(document.activeElement).toBe(screen.getByLabelText('Message Helion'));
    expect(screen.queryByText('Review changes')).toBeNull();
    expect(useAppStore.getState().sendUserMessage).not.toHaveBeenCalled();
  });

  it('shows a friendly summary with technical details collapsed behind Details', () => {
    useAppStore.setState({ error: 'provider exploded mid-run' });
    render(<ChatView />);

    const alert = screen.getByRole('alert');
    expect(
      within(alert).getByText(
        'Something went wrong while Helion was working. You can retry the last step.',
      ),
    ).toBeDefined();
    const details = within(alert).getByText('Details').closest('details');
    expect(details).not.toBeNull();
    expect(details!.open).toBe(false);

    fireEvent.click(within(alert).getByText('Details'));
    expect(details!.open).toBe(true);
    expect(within(alert).getByText('provider exploded mid-run')).toBeDefined();
  });

  it('offers Diagnostics that navigates to advanced settings on connection errors', async () => {
    useAppStore.setState({ error: 'sidecar not reachable' });
    render(<ChatView />);

    const alert = screen.getByRole('alert');
    expect(
      within(alert).getByText(
        'Helion could not connect to the agent runtime. Check the runtime status, then try again.',
      ),
    ).toBeDefined();

    fireEvent.click(within(alert).getByRole('button', { name: 'Diagnostics' }));
    await waitFor(() => {
      expect(useAppStore.getState().route).toEqual({ name: 'settings', section: 'advanced' });
    });
  });

  it('does not offer Diagnostics for non-connection errors', () => {
    useAppStore.setState({ error: 'provider exploded mid-run' });
    render(<ChatView />);
    expect(
      within(screen.getByRole('alert')).queryByRole('button', { name: 'Diagnostics' }),
    ).toBeNull();
  });

  it('retries by resending the last user message', async () => {
    useAppStore.setState({
      error: 'provider exploded mid-run',
      messages: [
        { id: 'u1', role: 'user', text: 'first question', createdAt: 1 },
        { id: 'a1', role: 'assistant', text: 'first answer', createdAt: 2 },
        { id: 'u2', role: 'user', text: 'second question', createdAt: 3 },
      ],
    });
    render(<ChatView />);

    const alert = screen.getByRole('alert');
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(useAppStore.getState().sendUserMessage).toHaveBeenCalledWith('second question');
    });
    expect(useAppStore.getState().sendUserMessage).toHaveBeenCalledTimes(1);
  });
});
