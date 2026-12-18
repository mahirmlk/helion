import { describe, expect, it } from 'vitest';
import {
  type ScopedQueuedMessage,
  nextEligibleQueued,
  outcomeAllowsQueueAdvance,
} from './queue-policy.js';

const entry = (over: Partial<ScopedQueuedMessage>): ScopedQueuedMessage => ({
  id: 'q1',
  text: 'next',
  createdAt: 1,
  sessionId: 'sess_a',
  cwd: 'C:/proj',
  generation: 3,
  ...over,
});

describe('outcomeAllowsQueueAdvance', () => {
  it('advances only on completed turns with passed or no checks', () => {
    expect(
      outcomeAllowsQueueAdvance(
        { kind: 'completed', reason: 'completed', checks: 'passed' },
        { pendingPermission: false },
      ),
    ).toBe(true);
    expect(
      outcomeAllowsQueueAdvance(
        { kind: 'completed', reason: 'completed', checks: 'none' },
        { pendingPermission: false },
      ),
    ).toBe(true);
  });

  it('holds on failed/blocked checks, aborts, plans, limits, and errors', () => {
    for (const outcome of [
      { kind: 'completed', reason: 'completed', checks: 'failed' },
      { kind: 'completed', reason: 'completed', checks: 'blocked' },
      { kind: 'aborted', reason: 'aborted' },
      { kind: 'plan', reason: 'plan' },
      { kind: 'limit', reason: 'budget_exceeded' },
      { kind: 'error', reason: 'error', message: 'boom' },
    ] as const) {
      expect(outcomeAllowsQueueAdvance(outcome, { pendingPermission: false })).toBe(false);
    }
    expect(outcomeAllowsQueueAdvance(null, { pendingPermission: false })).toBe(false);
  });

  it('holds while a permission is pending', () => {
    expect(
      outcomeAllowsQueueAdvance(
        { kind: 'completed', reason: 'completed', checks: 'passed' },
        { pendingPermission: true },
      ),
    ).toBe(false);
  });
});

describe('nextEligibleQueued', () => {
  const scope = { sessionId: 'sess_a', cwd: 'C:/proj', generation: 3 };

  it('returns the first entry matching session, workspace, and generation', () => {
    const queue = [entry({ id: 'q1' }), entry({ id: 'q2' })];
    expect(nextEligibleQueued(queue, scope)?.id).toBe('q1');
  });

  it('skips entries stamped for another session, workspace, or generation', () => {
    const queue = [
      entry({ id: 'other-session', sessionId: 'sess_b' }),
      entry({ id: 'other-workspace', cwd: 'C:/elsewhere' }),
      entry({ id: 'other-generation', generation: 2 }),
      entry({ id: 'matching' }),
    ];
    expect(nextEligibleQueued(queue, scope)?.id).toBe('matching');
  });

  it('returns null when nothing matches the current scope', () => {
    expect(nextEligibleQueued([entry({ sessionId: 'sess_b' })], scope)).toBeNull();
    expect(nextEligibleQueued([], scope)).toBeNull();
  });
});
