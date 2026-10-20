import { useCallback } from 'react';
import type { NotificationKind } from '../../state/slices/notifications.js';
import { useAppStore } from '../../state/store.js';
import { type ToastOptions, useToasts } from '../../ui/index.js';

export function useOptionalToast(): ((options: ToastOptions) => void) | null {
  try {
    const { toast } = useToasts();
    return toast;
  } catch {
    return null;
  }
}

export function useNotifier(): (
  kind: NotificationKind,
  title: string,
  options?: ToastOptions,
) => void {
  const toast = useOptionalToast();
  const recordNotification = useAppStore((s) => s.recordNotification);
  return useCallback(
    (kind, title, options) => {
      recordNotification(kind, title);
      if (toast !== null) toast({ ...options, variant: kind, title });
    },
    [toast, recordNotification],
  );
}
