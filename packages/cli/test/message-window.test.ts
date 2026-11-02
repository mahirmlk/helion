import { describe, expect, it } from 'vitest';
import {
  INFO_MAX_LINES,
  computeMessageWindow,
  countLines,
  estimateMessageHeight,
  movePosition,
  movePositionByMessage,
  pageScrollRows,
  windowForPosition,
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

  it('does not split surrogate pairs across rows', () => {
    // '😀' is one astral code point (~2 cells); with width 2 it fits per row.
    const emoji = '😀'.repeat(10);
    expect(countLines(emoji, 2)).toBe(10);
    // Width 3 fits one emoji per row (2 cells + 1 leftover); width 4 fits two.
    expect(countLines('😀'.repeat(3), 3)).toBe(3);
    expect(countLines('😀'.repeat(4), 4)).toBe(2);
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
    // Collapsed view (matches ToolCallView): margin + name row + one
    // result/status row + the 'press enter to inspect' hint row.
    expect(estimateMessageHeight(call, 80)).toBe(4);
  });

  it('estimates an expanded tool call with capped args and result blocks', () => {
    const longOutput = Array.from({ length: 500 }, (_, i) => `line ${i}`).join('\n');
    const call: DisplayMessage = {
      kind: 'tool-call',
      id: 't',
      name: 'read',
      args: { path: 'x' },
      output: longOutput,
      status: 'done',
      at: 0,
    };
    const collapsed = estimateMessageHeight(call, 80);
    const expanded = estimateMessageHeight(call, 80, {
      expandedToolCallIds: new Set(['t']),
    });
    // Expanded: margin + name + 3-row pretty-printed args + capped result
    // (200 rows + suffix row). The collapsed view stays at hint height.
    expect(collapsed).toBe(4);
    expect(expanded).toBe(2 + 3 + 201);
  });

  it('caps long info text at INFO_MAX_LINES with a suffix row', () => {
    const info: DisplayMessage = {
      kind: 'info',
      id: 'i',
      text: Array.from({ length: 100 }, (_, i) => `l${i}`).join('\n'),
      at: 0,
    };
    expect(estimateMessageHeight(info, 80)).toBe(1 + INFO_MAX_LINES + 1);
    const short: DisplayMessage = { kind: 'info', id: 'i', text: 'hi', at: 0 };
    expect(estimateMessageHeight(short, 80)).toBe(2);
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
  it('pages by roughly a viewport', () => {
    expect(pageScrollRows(30)).toBe(28);
    expect(pageScrollRows(4)).toBe(5);
  });
});

describe('anchor scroll positions', () => {
  function msgs(n: number): DisplayMessage[] {
    return Array.from({ length: n }, (_, i) => ({
      kind: 'user' as const,
      id: `m${i}`,
      text: 'x',
      at: 0,
    }));
  }

  it('tail follows the bottom of the stream', () => {
    const messages = msgs(10);
    const heights = Array.from({ length: 10 }, () => 5);
    const win = windowForPosition(messages, heights, { mode: 'tail' }, 20, 0)!;
    expect(win.last).toBe(9);
    expect(win.first).toBe(6);
  });

  it('anchor keeps the viewport fixed when messages are appended below', () => {
    const messages = msgs(10);
    const heights = Array.from({ length: 10 }, () => 5);
    const before = windowForPosition(
      messages,
      heights,
      { mode: 'anchor', anchorId: 'm2', offsetWithin: 0 },
      20,
      0,
    )!;
    expect(before.first).toBe(2);
    expect(before.topPad).toBe(0);

    const grown = [...messages, ...msgs(0)];
    grown.push({ kind: 'user', id: 'm10', text: 'x', at: 0 });
    grown.push({ kind: 'user', id: 'm11', text: 'x', at: 0 });
    const after = windowForPosition(
      grown,
      [...heights, 5, 5],
      { mode: 'anchor', anchorId: 'm2', offsetWithin: 0 },
      20,
      0,
    )!;
    // Same top message, same top padding — the reading position did not move.
    expect(after.first).toBe(2);
    expect(after.topPad).toBe(0);
  });

  it('falls back to the tail when the anchor message is gone', () => {
    const messages = msgs(10);
    const heights = Array.from({ length: 10 }, () => 5);
    const win = windowForPosition(
      messages,
      heights,
      { mode: 'anchor', anchorId: 'missing', offsetWithin: 0 },
      20,
      0,
    )!;
    expect(win.last).toBe(9);
  });

  it('movePosition returns tail when the bottom is reached', () => {
    const messages = msgs(10);
    const heights = Array.from({ length: 10 }, () => 5);
    const up = movePosition(messages, heights, { mode: 'tail' }, 10, 20);
    expect(up.mode).toBe('anchor');
    const backDown = movePosition(messages, heights, up, -10, 20);
    expect(backDown).toEqual({ mode: 'tail' });
    const further = movePosition(messages, heights, backDown, -50, 20);
    expect(further).toEqual({ mode: 'tail' });
  });

  it('movePositionByMessage snaps to message boundaries', () => {
    const messages = msgs(10);
    const heights = Array.from({ length: 10 }, () => 5);
    const one = movePositionByMessage(messages, heights, { mode: 'tail' }, 'up', 20);
    expect(one).toEqual({ mode: 'anchor', anchorId: 'm5', offsetWithin: 0 });
    const two = movePositionByMessage(messages, heights, one, 'up', 20);
    expect(two).toEqual({ mode: 'anchor', anchorId: 'm4', offsetWithin: 0 });
    const down = movePositionByMessage(messages, heights, two, 'down', 20);
    expect(down).toEqual({ mode: 'anchor', anchorId: 'm5', offsetWithin: 0 });
  });
});

describe('estimateMessageHeight showThinking', () => {
  const thinking: DisplayMessage = { kind: 'thinking', id: 't', text: 'a\nb\nc', at: 0 };

  it('counts thinking rows by default', () => {
    expect(estimateMessageHeight(thinking, 80)).toBe(4);
  });

  it('collapses to one marker row when hidden', () => {
    expect(estimateMessageHeight(thinking, 80, { showThinking: false })).toBe(1);
  });
});
