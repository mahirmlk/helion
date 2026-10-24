import type { DisplayMessage } from '../state/store.js';

/**
 * Pure, testable windowing logic for the Ink message list. Estimates each
 * message's rendered row count so the list can render only the messages that
 * fit in the terminal, instead of reconciling the entire history on every
 * streaming update.
 */

// Upper bound for an expanded tool call's args/result block. Shared with
// ToolCallView so the estimator and the rendered view stay in sync.
export const EXPANDED_TOOL_LINES = 200;
// Long info/error text is truncated in the stream; the estimator mirrors it.
export const INFO_MAX_LINES = 20;

export function countLines(text: string, width: number): number {
  if (text.length === 0) return 0;
  const w = Math.max(1, width);
  let n = 0;
  for (const line of text.split('\n')) {
    n += Math.max(1, wrappedRows(line, w));
  }
  return n;
}

/** Rows a single logical line occupies. Iterates code points so surrogate
 *  pairs are never split across a row boundary; astral chars count as the
 *  ~2 terminal cells they render as. */
function wrappedRows(line: string, width: number): number {
  let rows = 1;
  let col = 0;
  for (const ch of line) {
    const cw = ch.codePointAt(0)! > 0xffff ? 2 : 1;
    if (col > 0 && col + cw > width) {
      rows += 1;
      col = 0;
    }
    col += cw;
  }
  return rows;
}

/** Rendered row count of a text capped at `cap` rows, plus one suffix row for
 *  the '… more lines hidden' marker when truncation applies. */
function cappedRowCount(text: string, width: number, cap: number): number {
  const rows = countLines(text, width);
  return rows <= cap ? rows : cap + 1;
}

function safeStringify(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export type HeightEstimateOptions = {
  /** Tool-call message ids currently expanded by the user. */
  expandedToolCallIds?: ReadonlySet<string>;
  /** When false, thinking blocks render as a single hidden marker row. */
  showThinking?: boolean;
};

export function estimateMessageHeight(
  message: DisplayMessage,
  width: number,
  opts?: HeightEstimateOptions,
): number {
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
      const expanded = opts?.expandedToolCallIds?.has(message.id) ?? false;
      if (expanded) {
        // Expanded: margin + name row + capped args block + capped result block.
        const argsText = safeStringify(message.parsedArgs ?? message.args);
        const argsRows = cappedRowCount(argsText, width, EXPANDED_TOOL_LINES);
        const resultRows =
          message.output !== undefined
            ? cappedRowCount(message.output, width, EXPANDED_TOOL_LINES)
            : 0;
        return 2 + argsRows + resultRows;
      }
      // Collapsed (matches ToolCallView): margin + name row + one result/status
      // row + the 'press enter to inspect' hint row.
      return 4;
    }

    case 'error':
      // margin + capped error text
      return 1 + cappedRowCount(message.message, width, INFO_MAX_LINES);

    case 'info':
      // margin + capped text
      return 1 + cappedRowCount(message.text, width, INFO_MAX_LINES);

    case 'compaction':
      return 2 + Math.max(0, countLines(message.summary.slice(0, 200), width));

    case 'plan':
      return 2 + countLines(message.text, width) + message.steps.length;

    case 'thinking':
      // Collapsed thinking shows one dim marker row (see MessageRow).
      if (opts?.showThinking === false) return 1;
      return 1 + countLines(message.text, width);
  }
}

export function estimateMessageHeights(
  messages: DisplayMessage[],
  width: number,
  opts?: HeightEstimateOptions,
): number[] {
  return messages.map((m) => estimateMessageHeight(m, width, opts));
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

/**
 * Scroll position model. `tail` follows the bottom of the stream; `anchor`
 * pins the top visible row to a message id + row offset inside it, so incoming
 * messages appended below never move the viewport while the user reads.
 */
export type ScrollPosition =
  | { mode: 'tail' }
  | { mode: 'anchor'; anchorId: string; offsetWithin: number };

function prefixSums(heights: number[]): number[] {
  const prefix = new Array<number>(heights.length + 1);
  prefix[0] = 0;
  for (let i = 0; i < heights.length; i++) prefix[i + 1] = prefix[i]! + heights[i]!;
  return prefix;
}

function windowFromStartRow(
  heights: number[],
  startRow: number,
  viewportRows: number,
  bufferRows = 4,
): MessageWindow | null {
  const n = heights.length;
  if (n === 0 || viewportRows <= 0) return null;
  const prefix = prefixSums(heights);
  const total = prefix[n]!;
  if (total <= 0) return null;

  const start = Math.min(Math.max(0, startRow), Math.max(0, total - 1));
  const endRow = start + viewportRows;

  let first = n - 1;
  for (let i = 0; i < n; i++) {
    if (prefix[i + 1]! > start) {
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

  const topPad = Math.max(0, start - prefix[first]!);
  return { first, last, topPad, hiddenAbove: first };
}

export function computeMessageWindow(
  heights: number[],
  opts: { scrollOffset: number; viewportRows: number; bufferRows?: number },
): MessageWindow | null {
  const n = heights.length;
  if (n === 0 || opts.viewportRows <= 0) return null;
  const total = prefixSums(heights)[n]!;
  if (total <= 0) return null;
  const endRow = Math.max(0, total - opts.scrollOffset);
  return windowFromStartRow(
    heights,
    endRow - opts.viewportRows,
    opts.viewportRows,
    opts.bufferRows,
  );
}

/** Window whose top row starts `offsetWithin` rows into the anchor message. */
export function anchorWindowAt(
  heights: number[],
  anchorIndex: number,
  offsetWithin: number,
  viewportRows: number,
  bufferRows = 4,
): MessageWindow | null {
  if (anchorIndex < 0 || anchorIndex >= heights.length) return null;
  const prefix = prefixSums(heights);
  return windowFromStartRow(heights, prefix[anchorIndex]! + offsetWithin, viewportRows, bufferRows);
}

/** Resolve the message window for a scroll position, falling back to the tail
 *  when the anchor message no longer exists (cleared or compacted away). */
export function windowForPosition(
  messages: DisplayMessage[],
  heights: number[],
  position: ScrollPosition,
  viewportRows: number,
  bufferRows = 4,
): MessageWindow | null {
  if (messages.length === 0 || heights.length === 0 || viewportRows <= 0) return null;
  if (position.mode !== 'anchor') {
    return computeMessageWindow(heights, { scrollOffset: 0, viewportRows, bufferRows });
  }
  const idx = messages.findIndex((m) => m.id === position.anchorId);
  if (idx < 0) {
    return computeMessageWindow(heights, { scrollOffset: 0, viewportRows, bufferRows });
  }
  return anchorWindowAt(heights, idx, position.offsetWithin, viewportRows, bufferRows);
}

/** Convert an absolute row into (message index, row offset inside it). */
export function rowsToAnchor(
  heights: number[],
  row: number,
): { index: number; offsetWithin: number } {
  const prefix = prefixSums(heights);
  const target = Math.max(0, row);
  let index = heights.length - 1;
  for (let i = 0; i < heights.length; i++) {
    if (prefix[i + 1]! > target) {
      index = i;
      break;
    }
  }
  return { index, offsetWithin: target - prefix[index]! };
}

function anchorStartRow(
  messages: DisplayMessage[],
  heights: number[],
  position: ScrollPosition,
  viewportRows: number,
): number {
  const win = windowForPosition(messages, heights, position, viewportRows, 0);
  if (!win) return 0;
  const prefix = prefixSums(heights);
  return prefix[win.first]! + win.topPad;
}

/**
 * Scroll `rowsUp` rows (negative scrolls down). Returns `tail` when the
 * viewport reaches the bottom so tail-following resumes.
 */
export function movePosition(
  messages: DisplayMessage[],
  heights: number[],
  position: ScrollPosition,
  rowsUp: number,
  viewportRows: number,
): ScrollPosition {
  if (messages.length === 0 || heights.length === 0) return { mode: 'tail' };
  const prefix = prefixSums(heights);
  const total = prefix[heights.length]!;
  const startRow = anchorStartRow(messages, heights, position, viewportRows);
  const next = startRow - rowsUp;
  if (next + viewportRows >= total) return { mode: 'tail' };
  const { index, offsetWithin } = rowsToAnchor(heights, Math.max(0, next));
  const m = messages[index];
  if (!m) return { mode: 'tail' };
  return { mode: 'anchor', anchorId: m.id, offsetWithin };
}

/**
 * Scroll by a whole message boundary: up snaps the first visible row to the
 * start of the previous message, down to the start of the next one.
 */
export function movePositionByMessage(
  messages: DisplayMessage[],
  heights: number[],
  position: ScrollPosition,
  direction: 'up' | 'down',
  viewportRows: number,
): ScrollPosition {
  if (messages.length === 0 || heights.length === 0) return { mode: 'tail' };
  const win = windowForPosition(messages, heights, position, viewportRows, 0);
  if (!win) return { mode: 'tail' };
  const prefix = prefixSums(heights);
  const total = prefix[heights.length]!;
  const startRow = prefix[win.first]! + win.topPad;
  const next =
    direction === 'up'
      ? win.first > 0
        ? prefix[win.first - 1]!
        : 0
      : prefix[Math.min(messages.length - 1, win.first + 1)]!;
  if (direction === 'down' && next <= startRow) {
    // Already on/near the last message — jump to the tail.
    return { mode: 'tail' };
  }
  if (next + viewportRows >= total) return { mode: 'tail' };
  const { index, offsetWithin } = rowsToAnchor(heights, Math.max(0, next));
  const m = messages[index];
  if (!m) return { mode: 'tail' };
  return { mode: 'anchor', anchorId: m.id, offsetWithin };
}

/** Messages fully below the viewport — drives the '↓ N new' detached hint. */
export function countMessagesBelow(
  messages: DisplayMessage[],
  heights: number[],
  position: ScrollPosition,
  viewportRows: number,
): number {
  if (position.mode !== 'anchor' || messages.length === 0) return 0;
  const win = windowForPosition(messages, heights, position, viewportRows, 0);
  if (!win) return 0;
  const prefix = prefixSums(heights);
  const total = prefix[heights.length]!;
  const endRow = prefix[win.first]! + win.topPad + viewportRows;
  let count = 0;
  for (let i = 0; i < messages.length; i++) {
    if (prefix[i]! >= endRow && prefix[i]! < total) count += 1;
  }
  return count;
}

export function pageScrollRows(viewportRows: number): number {
  return Math.max(5, viewportRows - 2);
}
