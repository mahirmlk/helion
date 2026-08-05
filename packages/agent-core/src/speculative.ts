import type { ToolCall } from './types.js';

/**
 * Speculative Tool Execution (PASTE pattern).
 *
 * Mines the tool calls of completed turns to predict which read-only tools the
 * model will request next, and pre-executes them in the background while the
 * model is still producing its next response. Results are cached keyed by the
 * predicted call; when the real `tool_call_end` arrives and matches, the result
 * is served instantly instead of waiting for disk I/O.
 *
 * Safety model:
 *   - Only read tools (`read`, `glob`, `grep`) are ever speculated.
 *   - Write, edit, bash and unknown tools are never speculated.
 *   - Speculative results are fire-and-forget promises; nothing is written to
 *     session history unless the model actually requests the call.
 *   - If the model changes its mind, the cached promise is simply discarded.
 *   - Speculation only fires when the permission engine auto-allows the read;
 *     `ask`/`deny` decisions silently skip speculation.
 */

export type SpeculateFn = (call: ToolCall) => Promise<{ ok: true; output: string } | { ok: false }>;

/** Normalized key for a tool call: `name:canonical-json`. */
export function callKey(call: Pick<ToolCall, 'name' | 'arguments'>): string {
  return `${call.name.toLowerCase()}:${stableStringify(call.arguments)}`;
}

function stableStringify(value: unknown): string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return JSON.stringify(value);
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const parts = keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`);
  return `{${parts.join(',')}}`;
}

const SPECULATABLE = new Set(['read', 'glob', 'grep']);

export function isSpeculatable(name: string): boolean {
  return SPECULATABLE.has(name.toLowerCase());
}

/**
 * A lightweight n-gram model over tool-call sequences. Learns
 * "after [read a.ts], the next call is [read a.test.ts]" and can predict the
 * most likely next call for a completed turn.
 */
export class PatternIndex {
  private readonly counts = new Map<string, Map<string, number>>();

  /**
   * Learns from the calls of a completed turn. Each contiguous pair updates a
   * transition count from the predecessor to the successor.
   */
  learn(calls: ToolCall[]): void {
    for (let i = 0; i < calls.length - 1; i++) {
      const from = callKey(calls[i]!);
      const to = callKey(calls[i + 1]!);
      let row = this.counts.get(from);
      if (!row) {
        row = new Map();
        this.counts.set(from, row);
      }
      row.set(to, (row.get(to) ?? 0) + 1);
    }
  }

  /** Predicts the most likely next call after `calls`, or `null`. */
  predict(calls: ToolCall[]): ToolCall | null {
    if (calls.length === 0) return null;
    const from = callKey(calls[calls.length - 1]!);
    const row = this.counts.get(from);
    if (!row || row.size === 0) return null;
    let bestKey: string | null = null;
    let bestCount = 0;
    for (const [key, count] of row) {
      if (count > bestCount) {
        bestCount = count;
        bestKey = key;
      }
    }
    if (!bestKey) return null;
    const [name, argsJson] = splitKey(bestKey);
    try {
      return { id: `spec_${bestKey}`, name, arguments: JSON.parse(argsJson) };
    } catch {
      return null;
    }
  }

  /** Counts how often a specific successor followed a specific predecessor. */
  transitionCount(from: ToolCall, to: ToolCall): number {
    return this.counts.get(callKey(from))?.get(callKey(to)) ?? 0;
  }
}

function splitKey(key: string): [string, string] {
  const idx = key.indexOf(':');
  if (idx < 0) return [key, '{}'];
  return [key.slice(0, idx), key.slice(idx + 1)];
}

export type SpeculativeExecutorOptions = {
  /** Whether speculation is enabled at all. Default true. */
  enabled?: boolean;
  /** Executes a speculative (read-only) call. Required when enabled. */
  speculate?: SpeculateFn;
};

export class SpeculativeExecutor {
  private readonly enabled: boolean;
  private readonly speculate: SpeculateFn | undefined;
  readonly index = new PatternIndex();
  private readonly cache = new Map<string, Promise<{ ok: true; output: string } | { ok: false }>>();

  constructor(options: SpeculativeExecutorOptions = {}) {
    this.enabled = options.enabled ?? false;
    this.speculate = options.speculate;
  }

  /**
   * Called after a turn's tool calls are known. Learns the sequence into the
   * pattern index, then speculatively fires any predicted read-only follow-ups
   * (and naming-pair variants) in the background.
   */
  afterTurn(calls: ToolCall[]): void {
    if (!this.enabled || !this.speculate) return;
    this.index.learn(calls);

    const candidates = speculativeCandidates(calls, this.index);
    for (const candidate of candidates) {
      const key = callKey(candidate);
      if (this.cache.has(key)) continue;
      if (!isSpeculatable(candidate.name)) continue;
      const promise = this.speculate(candidate);
      this.cache.set(key, promise);
    }
  }

  /**
   * Returns a pre-computed result if the given call was speculated, otherwise
   * `null`. Consults the cache for read tools only; speculative errors surface
   * as `{ ok: false }` so the real execution path reports them instead.
   */
  async peek(call: ToolCall): Promise<{ ok: true; output: string } | { ok: false } | null> {
    const key = callKey(call);
    const cached = this.cache.get(key);
    if (!cached) return null;
    this.cache.delete(key);
    try {
      return await cached;
    } catch {
      return { ok: false };
    }
  }

  /** Removes a cached speculation (e.g. when the caller decides not to use it). */
  discard(call: Pick<ToolCall, 'name' | 'arguments'>): void {
    this.cache.delete(callKey(call));
  }

  clear(): void {
    this.cache.clear();
  }
}

/**
 * Builds the list of candidate follow-up reads for a completed turn:
 *   1. the pattern-index prediction (learned transitions), plus
 *   2. naming-pair variants of every `read` in the turn
 *        (a.ts -> a.test.ts, a.spec.ts, a.d.ts, a.tsx?).
 * Candidates are de-duplicated by normalized key and capped at `maxCandidates`.
 */
export function speculativeCandidates(
  calls: ToolCall[],
  index: PatternIndex,
  maxCandidates = 4,
): ToolCall[] {
  const out: ToolCall[] = [];
  const seen = new Set<string>();

  const push = (candidate: ToolCall): void => {
    if (!isSpeculatable(candidate.name)) return;
    const key = callKey(candidate);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(candidate);
  };

  const predicted = index.predict(calls);
  if (predicted) push(predicted);

  for (const call of calls) {
    if (call.name.toLowerCase() !== 'read') continue;
    const path = stringArg(call.arguments, 'path');
    if (!path) continue;
    for (const variant of namingPairs(path)) {
      push({ id: `pair_${variant}`, name: 'read', arguments: { path: variant } });
    }
  }

  return out.slice(0, maxCandidates);
}

/** Derives likely test/type companions for a source path. */
export function namingPairs(path: string): string[] {
  const dot = path.lastIndexOf('.');
  if (dot <= 0) return [];
  const base = path.slice(0, dot);
  const ext = path.slice(dot + 1);
  const variants: string[] = [];
  if (
    ext === 'ts' ||
    ext === 'tsx' ||
    ext === 'js' ||
    ext === 'jsx' ||
    ext === 'mts' ||
    ext === 'cts'
  ) {
    variants.push(`${base}.test.${ext}`);
    variants.push(`${base}.spec.${ext}`);
    variants.push(`${base}.d.${ext}`);
  }
  return variants;
}

export function stringArg(args: unknown, key: string): string | null {
  if (typeof args !== 'object' || args === null) return null;
  const v = (args as Record<string, unknown>)[key];
  return typeof v === 'string' ? v : null;
}
