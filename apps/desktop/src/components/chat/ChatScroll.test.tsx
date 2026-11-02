import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../../state/store.js';
import { ChatScroll } from './ChatScroll.js';

afterEach(() => cleanup());

function setup(): HTMLElement {
  const { container } = render(
    <ChatScroll>
      <p>content</p>
    </ChatScroll>,
  );
  return container.querySelector('.chat-scroll') as HTMLElement;
}

describe('ChatScroll', () => {
  it('follows new messages while the reader is at the bottom', () => {
    const el = setup();
    const scrollTo = vi.fn();
    Object.defineProperty(el, 'scrollTo', { value: scrollTo, configurable: true });
    act(() => {
      useAppStore.setState({
        messages: [{ id: 'm1', role: 'user', text: 'hello', createdAt: 0 }],
      });
    });
    expect(scrollTo).toHaveBeenCalled();
  });

  it('shows the jump button after the reader scrolls away from the bottom', () => {
    const el = setup();
    Object.defineProperty(el, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(el, 'clientHeight', { value: 300, configurable: true });
    el.scrollTop = 0;
    fireEvent.scroll(el);
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeDefined();
  });

  it('keeps the jump button hidden while pinned to the bottom', () => {
    const el = setup();
    Object.defineProperty(el, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(el, 'clientHeight', { value: 300, configurable: true });
    el.scrollTop = 700;
    fireEvent.scroll(el);
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  });

  it('jumps back to the latest message and hides the button', () => {
    const el = setup();
    const scrollTo = vi.fn();
    Object.defineProperty(el, 'scrollTo', { value: scrollTo, configurable: true });
    Object.defineProperty(el, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(el, 'clientHeight', { value: 300, configurable: true });
    el.scrollTop = 0;
    fireEvent.scroll(el);
    fireEvent.click(screen.getByRole('button', { name: 'Jump to latest' }));
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 1000 }));
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull();
  });
});
