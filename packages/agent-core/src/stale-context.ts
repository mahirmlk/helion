import type { Message } from './types.js';

/**
 * Stale-context auto-pruning.
 *
 * A file read at step 1 stays in the context window forever — even after the
 * file is edited at step 4. When the model is later asked to reason about that
 * file it can misread stale content. Before a request is sent, this pass walks
 * the history and replaces read results that occurred *before a later edit of
 * the same file* with a short system notice, so the model is told to re-read
 * instead of reasoning about an old snapshot.
 */

export type StaleReadOptions = {
  /** Only replace read results longer than this many chars. Default 500. */
  minPruneChars?: number;
  /** Read tool name. Default 'read'. */
  readTool?: string;
  /** Tools that mutate a file. Default ['write', 'edit']. */
  writeTools?: ReadonlyArray<string>;
};

const DEFAULT_STALE = (path: string): string =>
  `[System: Previous version of '${path}' omitted for context. It has since been edited. Use the 'read' tool again if you need to see it.]`;

/**
 * Returns a shallow copy of `history` in which pre-edit read results have been
 * replaced by a stale-content notice. Messages for fresh reads (after the last
 * edit) and reads of untouched files are left as-is.
 */
export function pruneStaleReads(history: Message[], opts: StaleReadOptions = {}): Message[] {
  const minPruneChars = opts.minPruneChars ?? 500;
  const readTool = (opts.readTool ?? 'read').toLowerCase();
  const writeTools = new Set((opts.writeTools ?? ['write', 'edit']).map((t) => t.toLowerCase()));

  // Correlate assistant tool calls (by id) to their name + path argument.
  const callInfo = new Map<string, { name: string; path: string | null }>();
  for (const m of history) {
    if (m.role !== 'assistant' || !m.tool_calls) continue;
    for (const tc of m.tool_calls) {
      const path = stringArg(tc.arguments, 'path');
      callInfo.set(tc.id, { name: tc.name.toLowerCase(), path });
    }
  }

  // Build a chronological timeline of file actions, mapping history indices of
  // tool messages onto the path they reference.
  const lastWriteIndex = new Map<string, number>();
  const readByIndex = new Map<number, { path: string }>();
  history.forEach((m, i) => {
    if (m.role !== 'tool' || typeof m.content !== 'string') return;
    const info = callInfo.get(m.tool_call_id);
    if (!info || !info.path) return;
    if (writeTools.has(info.name)) {
      lastWriteIndex.set(info.path, i);
    } else if (info.name === readTool) {
      readByIndex.set(i, { path: info.path });
    }
  });

  let changed = false;
  const result = history.map((m, i) => {
    if (m.role !== 'tool' || typeof m.content !== 'string') return m;
    const read = readByIndex.get(i);
    if (!read) return m;
    const writeAfter = lastWriteIndex.get(read.path);
    if (writeAfter === undefined || writeAfter <= i) return m;
    if (m.content.length < minPruneChars) return m;
    changed = true;
    return { ...m, content: DEFAULT_STALE(read.path) };
  });

  return changed ? result : history;
}

export function staleReadNotice(path: string): string {
  return DEFAULT_STALE(path);
}

function stringArg(args: unknown, key: string): string | null {
  if (typeof args !== 'object' || args === null) return null;
  const v = (args as Record<string, unknown>)[key];
  return typeof v === 'string' ? v : null;
}
