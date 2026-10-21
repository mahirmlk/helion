import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type React from 'react';
import { createPortal } from 'react-dom';

export type ToastVariant = 'success' | 'info' | 'warning' | 'error';

export type ToastAction = {
  label: string;
  onClick: () => void;
};

export type ToastOptions = {
  variant: ToastVariant;
  title: string;
  description?: string | undefined;
  action?: ToastAction | undefined;
  timeout?: number | undefined;
};

export type ToastEntry = ToastOptions & {
  id: string;
};

export type ToastApi = {
  toasts: ToastEntry[];
  toast: (options: ToastOptions) => string;
  dismiss: (id: string) => void;
};

const ToastContext = createContext<ToastApi | null>(null);

const DEFAULT_TIMEOUT = 5000;

export function useToasts(): ToastApi {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToasts must be used within a ToastProvider');
  return context;
}

let toastCounter = 0;
function nextToastId(): string {
  toastCounter += 1;
  return `toast-${toastCounter}`;
}

export function ToastProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const timeoutsRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: string): void => {
    const timeout = timeoutsRef.current.get(id);
    if (timeout) {
      clearTimeout(timeout);
      timeoutsRef.current.delete(id);
    }
    setToasts((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const toast = useCallback(
    (options: ToastOptions): string => {
      const id = nextToastId();
      setToasts((current) => [...current, { ...options, id }]);
      if (options.timeout !== 0) {
        const timeout = setTimeout(() => dismiss(id), options.timeout ?? DEFAULT_TIMEOUT);
        timeoutsRef.current.set(id, timeout);
      }
      return id;
    },
    [dismiss],
  );

  useEffect(() => {
    const timeouts = timeoutsRef.current;
    return () => {
      for (const timeout of timeouts.values()) clearTimeout(timeout);
      timeouts.clear();
    };
  }, []);

  const api = useMemo<ToastApi>(() => ({ toasts, toast, dismiss }), [toasts, toast, dismiss]);

  return <ToastContext.Provider value={api}>{children}</ToastContext.Provider>;
}

export function ToastHost(): React.ReactElement | null {
  const api = useContext(ToastContext);
  if (!api) return null;
  if (api.toasts.length === 0) return null;

  return createPortal(
    <div className="hl-toast-host" role="region" aria-label="Notifications" aria-live="polite">
      {api.toasts.map((entry) => (
        <ToastItem key={entry.id} entry={entry} onDismiss={() => api.dismiss(entry.id)} />
      ))}
    </div>,
    document.body,
  );
}

function ToastItem({
  entry,
  onDismiss,
}: {
  entry: ToastEntry;
  onDismiss: () => void;
}): React.ReactElement {
  const { timeout = DEFAULT_TIMEOUT } = entry;

  // `onDismiss` is recreated on every render by the parent, so it is read
  // through a ref: adding it to the dependency list would restart the
  // auto-dismiss timer on every render and the toast would never expire.
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    if (timeout === 0) return;
    const timer = setTimeout(() => dismissRef.current(), timeout);
    return () => clearTimeout(timer);
  }, [timeout]);

  return (
    <div className={`hl-toast hl-toast-${entry.variant}`}>
      <div className="hl-toast-content">
        <span className="hl-toast-title">{entry.title}</span>
        {entry.description !== undefined ? (
          <span className="hl-toast-description">{entry.description}</span>
        ) : null}
      </div>
      {entry.action !== undefined ? (
        <button
          type="button"
          className="hl-toast-action"
          onClick={() => {
            entry.action?.onClick();
            onDismiss();
          }}
        >
          {entry.action.label}
        </button>
      ) : null}
      <button
        type="button"
        className="hl-toast-dismiss"
        aria-label="Dismiss notification"
        onClick={onDismiss}
      >
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        >
          <path d="m6 6 12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
  );
}
