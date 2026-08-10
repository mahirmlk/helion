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
  private readonly errorStatus = new Map<string, boolean>();

  constructor(options: LoopDetectorOptions = {}) {
    this.windowSize = options.windowSize ?? 6;
    this.maxOccurrences = options.maxOccurrences ?? 3;
    this.skip = options.skip;
  }

  /**
   * Record an executed call. `isError` is the outcome its `tool_result` carried.
   */
  record(call: ToolCall, isError: boolean): void {
    const key = callKey(call);
    this.errorStatus.set(key, isError);
    this.recent.push(key);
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
    let occurrences = 0;
    for (const k of this.recent) if (k === key) occurrences += 1;
    if (occurrences === 0) return 'ok';

    // Only an identical call that previously FAILED is a loop candidate: a
    // successful repeated read (re-checking a file after an edit) is legitimate.
    const previousFailed = this.errorStatus.get(key) === true;
    if (!previousFailed) return 'ok';
    if (occurrences >= this.maxOccurrences - 1) return 'stop';
    return 'warn';
  }

  reset(): void {
    this.recent.length = 0;
    this.errorStatus.clear();
  }
}
