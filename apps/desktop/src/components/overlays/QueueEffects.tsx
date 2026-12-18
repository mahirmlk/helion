import { useEffect, useRef } from 'react';
import type React from 'react';
import { nextEligibleQueued, outcomeAllowsQueueAdvance } from '../../state/slices/queue-policy.js';
import { useAppStore } from '../../state/store.js';
import { useNotifier } from './toastBridge.js';

export function QueueEffects(): React.ReactElement | null {
  const running = useAppStore((s) => s.running);
  const notify = useNotifier();
  const prevRunning = useRef(false);
  const prevPermissionId = useRef<string | null>(null);
  const pendingPermission = useAppStore((s) => s.pendingPermission);

  // Advance the follow-up queue only on a typed, eligible outcome:
  // completed with passing (or no) checks, no pending permission, and an
  // entry scoped to this exact session/workspace/generation. Aborts,
  // plans, limits, errors, and failed/blocked checks hold the queue —
  // the outcome is read from state, never inferred from error/stop flags
  // (which are reset in the same commit as the terminal event).
  useEffect(() => {
    if (prevRunning.current && !running) {
      const state = useAppStore.getState();
      const eligible =
        outcomeAllowsQueueAdvance(state.turnOutcome, {
          pendingPermission: state.pendingPermission !== null,
        }) &&
        !state.queuePaused &&
        state.id !== null;
      if (eligible) {
        const next = nextEligibleQueued(state.queue, {
          sessionId: state.id,
          cwd: state.cwd,
          generation: state.sessionGeneration,
        });
        if (next !== null) {
          void (async () => {
            const accepted = await state.sendUserMessage(next.text);
            const after = useAppStore.getState();
            if (!accepted) {
              after.recordNotification(
                'error',
                'Queued message could not be sent and was kept in the queue',
              );
              return;
            }
            after.removeQueued(next.id);
          })();
        }
      }
    }
    prevRunning.current = running;
  }, [running]);

  useEffect(() => {
    const requestId = pendingPermission?.requestId ?? null;
    if (pendingPermission !== null && prevPermissionId.current !== requestId) {
      notify('warning', 'Agent needs permission');
    }
    prevPermissionId.current = requestId;
  }, [pendingPermission, notify]);

  return null;
}
