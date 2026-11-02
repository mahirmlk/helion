import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../state/store.js';
import type { ChatMessage } from '../../state/types.js';
import { UserMessage } from './UserMessage.js';

afterEach(() => cleanup());

beforeEach(() => {
  useAppStore.setState({
    draft: '',
    sendUserMessage: vi.fn(async () => undefined),
  });
});

const message: ChatMessage = {
  id: 'm1',
  role: 'user',
  text: 'Refactor the provider routing',
  createdAt: 0,
};

describe('UserMessage', () => {
  it('renders the prompt with copy and retry actions', () => {
    render(<UserMessage message={message} />);
    expect(screen.getByText('Refactor the provider routing')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Copy message' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Retry message' })).toBeDefined();
  });

  it('re-sends the prompt on retry', () => {
    render(<UserMessage message={message} />);
    fireEvent.click(screen.getByRole('button', { name: 'Retry message' }));
    expect(useAppStore.getState().sendUserMessage).toHaveBeenCalledWith(
      'Refactor the provider routing',
    );
  });

  it('loads the prompt into the composer for editing', () => {
    render(<UserMessage message={message} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit prompt in composer' }));
    expect(useAppStore.getState().draft).toBe('Refactor the provider routing');
  });
});
