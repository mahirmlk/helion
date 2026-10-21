import { useEffect, useRef } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { useNotifier } from './toastBridge.js';

export function QueueEffects(): React.ReactElement | null {
  const running = useAppStore((s) => s.running);
  const error = useAppStore((s) => s.error);
  const pendingPermission = useAppStore((s) => s.pendingPermission);
  const notify = useNotifier();
  const prevRunning = useRef(false);
  const prevPermissionId = useRef<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `error` is an intentional re-run trigger — the "did the run end cleanly?" decision is re-evaluated when the error state changes. It is read from the store rather than the closure, but dropping it would stop that re-evaluation.
  useEffect(() => {
    if (prevRunning.current && !running) {
      const state = useAppStore.getState();
      const endedNaturally = state.error === null && !state.stopRequested;
      if (endedNaturally && !state.queuePaused && state.queue.length > 0 && state.id !== null) {
        const next = state.queue[0];
        if (next !== undefined) {
          void (async () => {
            await state.sendUserMessage(next.text);
            const after = useAppStore.getState();
            if (after.error !== null) {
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
  }, [running, error]);

  useEffect(() => {
    const requestId = pendingPermission?.requestId ?? null;
    if (pendingPermission !== null && prevPermissionId.current !== requestId) {
      notify('warning', 'Agent needs permission');
    }
    prevPermissionId.current = requestId;
  }, [pendingPermission, notify]);

  return null;
}
