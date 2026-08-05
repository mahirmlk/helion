import { describe, expect, it } from 'vitest';
import {
  computeMessageWindow,
  countLines,
  estimateMessageHeight,
  maxScrollOffset,
  pageScrollRows,
} from '../src/lib/message-window.js';
import type { DisplayMessage } from '../src/state/store.js';

function user(text: string): DisplayMessage {
  return { kind: 'user', id: `m-${text}`, text, at: 0 };
}

describe('countLines', () => {
  it('counts empty text as zero rows', () => {
    expect(countLines('', 80)).toBe(0);
  });

  it('counts one row per short line', () => {
    expect(countLines('hello', 80)).toBe(1);
    expect(countLines('a\nb\nc', 80)).toBe(3);
  });

  it('wraps long lines at the given width', () => {
    expect(countLines('x'.repeat(100), 20)).toBe(5);
    expect(countLines('x'.repeat(100), 10)).toBe(10);
  });
});

describe('estimateMessageHeight', () => {
  it('estimates a user message as tag + content + margin', () => {
    expect(estimateMessageHeight(user('hi'), 80)).toBe(3);
  });

  it('estimates an assistant message with a streaming cursor', () => {
    const streaming: DisplayMessage = { kind: 'assistant-streaming', id: 's', text: 'hi', at: 0 };
    expect(estimateMessageHeight(streaming, 80)).toBe(4);
  });

  it('adds a footer row when tool calls were made', () => {
    const withTools: DisplayMessage = {
      kind: 'assistant-complete',
      id: 'a',
      text: 'done',
      toolCalls: [{ id: 't', name: 'read', arguments: {} }],
      at: 0,
    };
    expect(estimateMessageHeight(withTools, 80)).toBe(4);
  });

  it('estimates a running tool call', () => {
    const call: DisplayMessage = {
      kind: 'tool-call',
      id: 't',
      name: 'read',
      args: { path: 'x' },
      status: 'running',
      at: 0,
    };
    // margin + name row + 3-line pretty-printed args
    expect(estimateMessageHeight(call, 80)).toBe(5);
  });
});

describe('computeMessageWindow', () => {
  it('returns null when there are no messages', () => {
    expect(computeMessageWindow([], { scrollOffset: 0, viewportRows: 20 })).toBeNull();
  });

  it('shows every message when they fit in the viewport', () => {
    const heights = [3, 4, 3];
    const win = computeMessageWindow(heights, { scrollOffset: 0, viewportRows: 20 });
    expect(win).toEqual({ first: 0, last: 2, topPad: 0, hiddenAbove: 0 });
  });

  it('shows only the tail when content overflows', () => {
    const heights = [5, 5, 5, 5, 5, 5, 5, 5, 5, 5];
    const win = computeMessageWindow(heights, { scrollOffset: 0, viewportRows: 20 });
    expect(win).not.toBeNull();
    expect(win!.first).toBeGreaterThan(0);
    expect(win!.last).toBe(9);
    expect(win!.hiddenAbove).toBe(win!.first);
  });

  it('scrolls back by advancing the window', () => {
    const heights = [5, 5, 5, 5, 5, 5, 5, 5, 5, 5];
    const atTail = computeMessageWindow(heights, { scrollOffset: 0, viewportRows: 20 })!;
    const scrolled = computeMessageWindow(heights, {
      scrollOffset: 10,
      viewportRows: 20,
    })!;
    expect(scrolled.first).toBeLessThan(atTail.first);
    expect(scrolled.last).toBeLessThanOrEqual(atTail.last);
  });

  it('caps the window at the top', () => {
    const heights = [5, 5, 5, 5, 5, 5, 5, 5, 5, 5];
    const win = computeMessageWindow(heights, { scrollOffset: 999, viewportRows: 20 });
    expect(win!.first).toBe(0);
    expect(win!.hiddenAbove).toBe(0);
  });

  it('includes a buffer of rows past the viewport', () => {
    const heights = [5, 5, 5, 5, 5];
    const noBuffer = computeMessageWindow(heights, {
      scrollOffset: 0,
      viewportRows: 10,
      bufferRows: 0,
    })!;
    const withBuffer = computeMessageWindow(heights, {
      scrollOffset: 0,
      viewportRows: 10,
      bufferRows: 4,
    })!;
    expect(withBuffer.last).toBeGreaterThanOrEqual(noBuffer.last);
  });
});

describe('scroll helpers', () => {
  it('computes the maximum scroll offset', () => {
    expect(maxScrollOffset([5, 5, 5], 10)).toBe(5);
    expect(maxScrollOffset([5, 5], 20)).toBe(0);
  });

  it('pages by roughly a viewport', () => {
    expect(pageScrollRows(30)).toBe(28);
    expect(pageScrollRows(4)).toBe(5);
  });
});
