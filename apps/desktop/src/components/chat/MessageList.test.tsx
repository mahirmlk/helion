// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const markdownRenderCounts = vi.hoisted(() => new Map<string, number>());

vi.mock('@helion/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@helion/ui')>();
  const MarkdownProbe = (props: { text: string }): React.ReactElement => {
    markdownRenderCounts.set(props.text, (markdownRenderCounts.get(props.text) ?? 0) + 1);
    return <div data-testid="markdown-probe">{props.text}</div>;
  };
  return { ...actual, Markdown: MarkdownProbe };
});

import { useAppStore } from '../../state/store.js';
import type { ChatMessage } from '../../state/types.js';
import { MessageList } from './MessageList.js';

afterEach(() => {
  cleanup();
  markdownRenderCounts.clear();
  useAppStore.setState({ messages: [], running: false });
});

function messagesFixture(): ChatMessage[] {
  return [
    { id: 'u1', role: 'user', text: 'first question', createdAt: 1 },
    { id: 'a1', role: 'assistant', text: 'first answer', createdAt: 2 },
    { id: 'a2', role: 'assistant', text: 'second answer', createdAt: 3, streaming: true },
  ];
}

describe('MessageList retry', () => {
  beforeEach(() => {
    useAppStore.setState({ sendUserMessage: vi.fn(async () => undefined) });
  });

  it('retries by resending the last user message from the assistant actions', () => {
    useAppStore.setState({
      messages: [
        { id: 'u1', role: 'user', text: 'first question', createdAt: 1 },
        { id: 'a1', role: 'assistant', text: 'first answer', createdAt: 2 },
        { id: 'u2', role: 'user', text: 'second question', createdAt: 3 },
        { id: 'a2', role: 'assistant', text: 'second answer', createdAt: 4 },
      ],
    });
    render(<MessageList />);

    const retryButtons = screen.getAllByRole('button', { name: 'Retry message' });
    fireEvent.click(retryButtons[retryButtons.length - 1]!);

    expect(useAppStore.getState().sendUserMessage).toHaveBeenCalledWith('second question');
  });

  it('disables retry when there is no user message to resend', () => {
    useAppStore.setState({
      messages: [{ id: 'a1', role: 'assistant', text: 'answer', createdAt: 1 }],
    });
    render(<MessageList />);
    expect(screen.getByRole('button', { name: 'Retry message' })).toHaveProperty('disabled', true);
  });
});

describe('MessageList streaming render performance', () => {
  it('does not re-render earlier rows when the last message streams', () => {
    useAppStore.setState({ messages: messagesFixture() });
    render(<MessageList />);

    expect(markdownRenderCounts.get('first answer')).toBe(1);
    expect(markdownRenderCounts.get('second answer')).toBe(1);

    const messages = useAppStore.getState().messages;
    const streaming = messages[messages.length - 1]!;
    act(() => {
      useAppStore.setState({
        messages: [
          ...messages.slice(0, -1),
          { ...streaming, text: `${streaming.text} with more tokens` },
        ],
      });
    });

    expect(markdownRenderCounts.get('first answer')).toBe(1);
    expect(markdownRenderCounts.get('second answer')).toBe(1);
    expect(markdownRenderCounts.has('second answer with more tokens')).toBe(true);
    const probes = screen.getAllByTestId('markdown-probe');
    expect(probes.map((p) => p.textContent)).toEqual([
      'first answer',
      'second answer with more tokens',
    ]);
  });

  it('re-renders a row only when its own message object changes', () => {
    useAppStore.setState({ messages: messagesFixture() });
    render(<MessageList />);

    const messages = useAppStore.getState().messages;
    act(() => {
      useAppStore.setState({
        messages: messages.map((m) => (m.id === 'a1' ? { ...m, text: 'first answer edited' } : m)),
      });
    });

    expect(markdownRenderCounts.get('first answer')).toBe(1);
    expect(markdownRenderCounts.get('first answer edited')).toBe(1);
    expect(markdownRenderCounts.get('second answer')).toBe(1);
  });
});
