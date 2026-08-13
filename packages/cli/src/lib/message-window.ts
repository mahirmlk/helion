import type { DisplayMessage } from '../state/store.js';

/**
 * Pure, testable windowing logic for the Ink message list. Estimates each
 * message's rendered row count so the list can render only the messages that
 * fit in the terminal, instead of reconciling the entire history on every
 * streaming update.
 */

export function countLines(text: string, width: number): number {
  if (text.length === 0) return 0;
  const w = Math.max(1, width);
  let n = 0;
  for (const line of text.split('\n')) {
    n += Math.max(1, Math.ceil(line.length / w));
  }
  return n;
}

function newlineCount(text: string): number {
  if (text.length === 0) return 0;
  return text.split('\n').length;
}

function safeStringify(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function estimateMessageHeight(message: DisplayMessage, width: number): number {
  switch (message.kind) {
    case 'user':
      return 2 + countLines(message.text, width);

    case 'assistant-streaming':
      // margin + tag row + content + streaming ellipsis
      return 2 + countLines(message.text, width) + 1;

    case 'assistant-complete':
      return (
        2 +
        countLines(message.text || '*no content*', width) +
        (message.toolCalls.length > 0 ? 1 : 0)
      );

    case 'tool-call': {
      const argsText = safeStringify(message.parsedArgs ?? message.args);
      const argsRows = Math.min(3, countLines(argsText, width));
      const resultRows =
        message.output !== undefined ? Math.min(10, countLines(message.output, width)) : 0;
      const hint =
        newlineCount(argsText) > 3 ||
        (message.output !== undefined && newlineCount(message.output) > 10)
          ? 1
          : 0;
      return 2 + argsRows + resultRows + hint;
    }

    case 'error':
    case 'info':
      return 2;

    case 'compaction':
      return 2 + Math.max(0, countLines(message.summary.slice(0, 200), width));

    case 'plan':
      return 2 + countLines(message.text, width) + message.steps.length;

    case 'thinking':
      return 1 + countLines(message.text, width);
  }
}

export function estimateMessageHeights(messages: DisplayMessage[], width: number): number[] {
  return messages.map((m) => estimateMessageHeight(m, width));
}

export type MessageWindow = {
  /** First message index that overlaps the visible row range. */
  first: number;
  /** Last message index that overlaps the visible row range (with buffer). */
  last: number;
  /** Rows of the first visible message that fall above the window. */
  topPad: number;
  /** Number of messages entirely above the window. */
  hiddenAbove: number;
};

export function computeMessageWindow(
  heights: number[],
  opts: { scrollOffset: number; viewportRows: number; bufferRows?: number },
): MessageWindow | null {
  const n = heights.length;
  if (n === 0 || opts.viewportRows <= 0) return null;
  const bufferRows = opts.bufferRows ?? 4;
  const total = heights.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;

  const endRow = Math.max(0, total - opts.scrollOffset);
  const startRow = Math.max(0, endRow - opts.viewportRows);

  const prefix = new Array<number>(n + 1);
  prefix[0] = 0;
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i]! + heights[i]!;

  let first = n - 1;
  for (let i = 0; i < n; i++) {
    if (prefix[i + 1]! > startRow) {
      first = i;
      break;
    }
  }

  const limit = endRow + bufferRows;
  let last = n - 1;
  for (let i = 0; i < n; i++) {
    if (prefix[i + 1]! >= limit) {
      last = i;
      break;
    }
  }
  last = Math.max(last, first);

  const topPad = Math.max(0, startRow - prefix[first]!);
  return { first, last, topPad, hiddenAbove: first };
}

export function maxScrollOffset(heights: number[], viewportRows: number): number {
  const total = heights.reduce((a, b) => a + b, 0);
  return Math.max(0, total - viewportRows);
}

export function pageScrollRows(viewportRows: number): number {
  return Math.max(5, viewportRows - 2);
}
