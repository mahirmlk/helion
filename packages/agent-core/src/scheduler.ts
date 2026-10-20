import path from 'node:path';
import type { ToolCall } from './types.js';

/**
 * Dependency-aware batching for parallel safe tool execution.
 *
 * Groups the tool calls of a single turn into `batches` of independent
 * operations that can run concurrently. Two calls land in the same batch only
 * when running them in parallel is provably safe:
 *
 *   - read -> read:            independent, parallelize
 *   - read -> write(same path):dependent, keep original order
 *   - write -> write(same path):dependent, keep original order
 *   - write -> write(diff path):independent, parallelize
 *   - shell:                   always sequential unless whitelisted
 *   - unknown tool:            always sequential
 *
 * Ordering is preserved across batches: executing batches strictly in order
 * (and within a batch, yielding results as they complete) never reorders
 * dependent operations.
 */

export const READ_ONLY_TOOLS = new Set(['read', 'glob', 'grep']);
/**
 * Tools that mutate a file. `update_project_rules` is included so that a
 * `Write(...)` permission rule covers it too — it writes a file like any
 * other tool.
 */
export const WRITE_TOOLS = new Set(['write', 'edit', 'update_project_rules']);
export const SHELL_TOOLS = new Set(['bash']);
export const NETWORK_TOOLS = new Set(['network']);

/** Shell commands that are safe to run concurrently with other reads. */
const DEFAULT_PARALLEL_BASH_PATTERNS: ReadonlyArray<RegExp> = [
  /^git\s+(status|diff|log|branch)\b/,
  /^ls(\s|$)/,
  /^pwd(\s|$)/,
];

export type SchedulerOptions = {
  /**
   * Shell commands matching any of these patterns may run concurrently with
   * reads. By default a small safe set is allowed; pass an empty array to make
   * every shell command strictly sequential.
   */
  parallelBashPatterns?: ReadonlyArray<RegExp>;
  /**
   * Maximum number of calls in one concurrent batch. A turn asking for N
   * independent writes must not open N simultaneous file operations.
   * Defaults to 8; overflow spills into a following batch (order-preserving).
   */
  maxBatchWidth?: number;
};

export function toolCategory(name: string): 'read' | 'write' | 'shell' | 'other' {
  const n = name.toLowerCase();
  if (READ_ONLY_TOOLS.has(n)) return 'read';
  if (WRITE_TOOLS.has(n)) return 'write';
  if (SHELL_TOOLS.has(n)) return 'shell';
  return 'other';
}

export function isSafeToParallelize(call: ToolCall, opts: SchedulerOptions): boolean {
  const category = toolCategory(call.name);
  if (category === 'read') return true;
  if (category === 'write') return true;
  if (category === 'shell') {
    const command = stringArg(call.arguments, 'command') ?? '';
    const patterns = opts.parallelBashPatterns ?? DEFAULT_PARALLEL_BASH_PATTERNS;
    return patterns.some((re) => re.test(command));
  }
  return false;
}

/**
 * Splits `calls` into ordered batches of independent tool calls. Within a
 * batch, calls may be executed concurrently; batches must run strictly in
 * order. A call that conflicts with anything already in the current batch
 * starts a new batch. Batch width is capped at `maxBatchWidth` (default 8).
 */
export function executionBatches(calls: ToolCall[], opts: SchedulerOptions = {}): ToolCall[][] {
  const maxWidth = opts.maxBatchWidth ?? 8;
  const batches: ToolCall[][] = [];
  let current: ToolCall[] = [];

  for (const call of calls) {
    if (!isSafeToParallelize(call, opts)) {
      if (current.length > 0) {
        batches.push(current);
        current = [];
      }
      batches.push([call]);
      continue;
    }

    const conflicting = current.find((other) => conflict(call, other));
    if (conflicting || current.length >= maxWidth) {
      batches.push(current);
      current = [call];
    } else {
      current.push(call);
    }
  }

  if (current.length > 0) batches.push(current);
  return batches;
}

/**
 * Normalizes a tool-call `path` argument for same-file comparison. Resolves
 * relative segments (`./a.ts` vs `a.ts` vs `sub/../a.ts`) and case-folds on
 * win32, where the filesystem is case-insensitive (`A.TS` and `a.ts` are the
 * same file). Without this, two writes to the same file through different
 * spellings land in one parallel batch and race.
 */
export function normalizePath(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function conflict(a: ToolCall, b: ToolCall): boolean {
  const aCat = toolCategory(a.name);
  const bCat = toolCategory(b.name);
  if (aCat === 'read' && bCat === 'read') return false;
  if (aCat === 'write' && bCat === 'write') {
    return samePath(stringArg(a.arguments, 'path'), stringArg(b.arguments, 'path'));
  }
  if ((aCat === 'read' && bCat === 'write') || (aCat === 'write' && bCat === 'read')) {
    return samePath(stringArg(a.arguments, 'path'), stringArg(b.arguments, 'path'));
  }
  // A whitelisted shell command behaves like a read: safe alongside other reads.
  if (aCat === 'shell' && bCat === 'read') return false;
  if (aCat === 'read' && bCat === 'shell') return false;
  return true;
}

export function stringArg(args: unknown, key: string): string | null {
  if (typeof args !== 'object' || args === null) return null;
  const v = (args as Record<string, unknown>)[key];
  return typeof v === 'string' ? v : null;
}

function samePath(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return normalizePath(a) === normalizePath(b);
}
