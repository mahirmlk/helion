import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatSearchProvider } from './ChatSearch.js';
import { useAppStore } from '../../state/store.js';
import type { ChatMessage } from '../../state/types.js';

function msg(id: string, role: ChatMessage['role'], text: string): ChatMessage {
  return { id, role, text, createdAt: 0 };
}

function renderSearch(): void {
  render(<ChatSearchProvider><div /></ChatSearchProvider>);
}

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({
    findInChatOpen: false,
    messages: [
      msg('m1', 'user', 'fix the hello world bug'),
      msg('m2', 'assistant', 'I replaced hello with goodbye'),
      msg('m3', 'user', 'hello again, hello once more'),
    ],
  });
});

describe('ChatSearch', () => {
  it('does not render the find bar when closed', () => {
    renderSearch();
    expect(screen.queryByRole('search', { name: 'Find in conversation' })).toBeNull();
  });

  it('renders the find bar when the store flag is open', () => {
    useAppStore.setState({ findInChatOpen: true });
    renderSearch();
    expect(screen.getByRole('search', { name: 'Find in conversation' })).toBeDefined();
  });

  it('shows match count in "current/total" form', () => {
    useAppStore.setState({ findInChatOpen: true });
    renderSearch();
    fireEvent.change(screen.getByRole('textbox', { name: 'Find in conversation' }), {
      target: { value: 'hello' },
    });
    expect(screen.getByText('1/4')).toBeDefined();
  });

  it('shows 0/0 when nothing matches', () => {
    useAppStore.setState({ findInChatOpen: true });
    renderSearch();
    fireEvent.change(screen.getByRole('textbox', { name: 'Find in conversation' }), {
      target: { value: 'nomatch' },
    });
    expect(screen.getByText('0/0')).toBeDefined();
  });

  it('Enter moves to the next match and wraps around', () => {
    useAppStore.setState({ findInChatOpen: true });
    renderSearch();
    const input = screen.getByRole('textbox', { name: 'Find in conversation' });
    fireEvent.change(input, { target: { value: 'hello' } });
    expect(screen.getByText('1/4')).toBeDefined();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByText('2/4')).toBeDefined();
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByText('1/4')).toBeDefined();
  });

  it('Shift+Enter moves to the previous match', () => {
    useAppStore.setState({ findInChatOpen: true });
    renderSearch();
    const input = screen.getByRole('textbox', { name: 'Find in conversation' });
    fireEvent.change(input, { target: { value: 'hello' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(screen.getByText('4/4')).toBeDefined();
  });

  it('Escape closes the find bar via the store flag', () => {
    useAppStore.setState({ findInChatOpen: true });
    renderSearch();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find in conversation' }), { key: 'Escape' });
    expect(useAppStore.getState().findInChatOpen).toBe(false);
  });
});
