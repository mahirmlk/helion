/**
 * Follow-up queue policy: which completed turns may advance the queue,
 * and which queued entries belong to the current session.
 *
 * A queue entry is stamped at enqueue time with the session, workspace,
 * and generation it was written for. It may only dispatch into that same
 * session — never into a different project or a replacement session —
 * and only after a turn that completed *with its required checks
 * passing*. Aborts, plans, limits, errors, failed/blocked checks, and
 * pending permissions all hold the queue.
 */

export type TurnChecks = 'passed' | 'none' | 'failed' | 'blocked';

export type TurnOutcome =
  | { kind: 'completed'; reason: string; checks: TurnChecks }
  | { kind: 'plan'; reason: string }
  | { kind: 'aborted'; reason: string }
  | { kind: 'limit'; reason: string }
  | { kind: 'error'; reason: string; message: string };

export type QueueScope = {
  sessionId: string | null;
  cwd: string;
  generation: number | null;
};

export type ScopedQueuedMessage = {
  id: string;
  text: string;
  createdAt: number;
  sessionId?: string | null;
  cwd?: string;
  generation?: number | null;
};

/** Only a cleanly completed turn with passing (or no) checks may advance. */
export function outcomeAllowsQueueAdvance(
  outcome: TurnOutcome | null,
  opts: { pendingPermission: boolean },
): boolean {
  if (opts.pendingPermission) return false;
  if (outcome === null || outcome.kind !== 'completed') return false;
  return outcome.checks === 'passed' || outcome.checks === 'none';
}

/**
 * The next entry eligible to dispatch into `scope`, in FIFO order.
 * Entries stamped for another session/workspace/generation are held —
 * never dispatched across owners — and do not block later entries that
 * do match (the user can remove held entries explicitly).
 */
export function nextEligibleQueued<T extends ScopedQueuedMessage>(
  queue: readonly T[],
  scope: QueueScope,
): T | null {
  for (const entry of queue) {
    if (entry.sessionId !== scope.sessionId) continue;
    if (entry.cwd !== scope.cwd) continue;
    if ((entry.generation ?? null) !== scope.generation) continue;
    return entry;
  }
  return null;
}
