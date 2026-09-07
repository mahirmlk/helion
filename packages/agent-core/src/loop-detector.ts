import { callKey } from './speculative.js';
import type { ToolCall } from './types.js';

export type LoopDecision = 'ok' | 'warn' | 'stop';

export type LoopDetectorOptions = {
  /**
   * How many recently executed calls are remembered. Default 6.
   */
  windowSize?: number;
  /**
   * A call repeated this many times inside the window (with the last identical
   * execution failed) forces a hard stop. Default 3.
   */
  maxOccurrences?: number;
  /**
   * Optional predicate to exempt tool names from loop detection entirely.
   */
  skip?: (name: string) => boolean;
};

/**
 * Circuit breaker for the agent loop. Detects when the model repeatedly issues
 * the *same* tool call (same name + same argument shape), which is the signature
 * of a stuck/hallucinating loop, and returns an escalating decision:
 *
 *  - `'ok'`    the call is novel, proceed.
 *  - `'warn'`  the identical call was already attempted in the recent window and
 *              failed; the caller should NOT execute it again and should nudge
 *              the model to change approach.
 *  - `'stop'`  the identical call has now looped enough times to hard-stop the
 *              run before more tokens are burned.
 */
export class LoopDetector {
  private readonly windowSize: number;
  private readonly maxOccurrences: number;
  private readonly skip: ((name: string) => boolean) | undefined;

  private readonly recent: string[] = [];
  private readonly lastErrorType = new Map<string, string | undefined>();

  constructor(options: LoopDetectorOptions = {}) {
    this.windowSize = options.windowSize ?? 6;
    this.maxOccurrences = options.maxOccurrences ?? 3;
    this.skip = options.skip;
  }

  /**
   * Record an executed call. `isError` is the outcome its `tool_result` carried;
   * `errorType` is a stable tag for the failure (e.g. the tool error code). The
   * breaker signature is `tool_name + canonicalized_args + last error type`, so
   * a repeated call that now fails a *different* way no longer counts against
   * the loop.
   *
   * Intercepted calls (`errorType: 'intercepted'`) are recorded under the
   * *original* failure tag, not a new `...#err:intercepted` signature: the
   * intercept is a continuation of the same loop, and forking the signature
   * would reset the occurrence count so the run warns forever instead of
   * hard-stopping on the third identical call.
   */
  record(call: ToolCall, isError: boolean, errorType?: string): void {
    const base = callKey(call);
    let tag = isError ? (errorType ?? 'error') : undefined;
    if (tag === 'intercepted') tag = this.lastErrorType.get(base) ?? 'intercepted';
    this.lastErrorType.set(base, tag);
    this.recent.push(tag === undefined ? base : `${base}#err:${tag}`);
    if (this.recent.length > this.windowSize) {
      this.recent.splice(0, this.recent.length - this.windowSize);
    }
  }

  /**
   * Check a proposed call before executing it.
   */
  check(call: ToolCall): LoopDecision {
    if (this.skip?.(call.name)) return 'ok';
    const key = callKey(call);
    const tag = this.lastErrorType.get(key);
    if (tag === undefined) return 'ok';
    // The caller compares the upcoming call against the last failure of the
    // *same* signature (name + args + error type). Only those exact entries
    // accumulate; a later success or a different failure mode resets `tag`.
    const signature = `${key}#err:${tag}`;
    let occurrences = 0;
    for (const k of this.recent) if (k === signature) occurrences += 1;
    if (occurrences === 0) return 'ok';
    if (occurrences >= this.maxOccurrences - 1) return 'stop';
    return 'warn';
  }

  reset(): void {
    this.recent.length = 0;
    this.lastErrorType.clear();
  }
}
