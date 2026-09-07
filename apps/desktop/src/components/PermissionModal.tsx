import { useEffect, useRef, useState } from 'react';
import { useAppStore } from '../state/store.js';

export function PermissionModal(): React.ReactElement | null {
  const pending = useAppStore((s) => s.pendingPermission);
  const resolve = useAppStore((s) => s.resolveCurrentPermission);
  const [busy, setBusy] = useState(false);
  const denyRef = useRef<HTMLButtonElement>(null);

  const handle = async (decision: 'allow' | 'deny'): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      await resolve(decision);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!pending) return;
    denyRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        setBusy(true);
        void resolve('deny').finally(() => setBusy(false));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pending, busy, resolve]);

  if (!pending) return null;

  return (
    <dialog
      open
      aria-labelledby="permission-title"
      aria-describedby="permission-reason"
      className="modal-backdrop"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'transparent',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 100,
      }}
    >
      <div
        className="permission-card"
        style={{
          maxWidth: 520,
          minWidth: 360,
          color: 'var(--text-primary)',
        }}
      >
        <div
          id="permission-title"
          style={{ color: 'var(--accent-amber)', fontWeight: 600, marginBottom: 8 }}
        >
          Permission required
        </div>
        <div style={{ fontSize: 13, marginBottom: 6 }}>Tool: {pending.tool}</div>
        <div
          style={{
            fontSize: 12,
            marginBottom: 6,
            color: 'var(--text-secondary)',
            fontFamily: 'var(--font-mono)',
            maxHeight: 160,
            overflow: 'auto',
            whiteSpace: 'pre-wrap',
            background: 'var(--bg-tertiary)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 4,
            padding: 6,
          }}
        >
          {pending.detail}
        </div>
        <div
          id="permission-reason"
          style={{
            fontSize: 12,
            color: 'var(--text-secondary)',
            marginBottom: 18,
            lineHeight: 1.5,
          }}
        >
          {pending.reason}
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button
            ref={denyRef}
            type="button"
            disabled={busy}
            onClick={() => void handle('deny')}
            style={{
              padding: '8px 14px',
              background: 'transparent',
              border: '1px solid var(--border-active)',
              borderRadius: 6,
              color: 'var(--text-primary)',
              cursor: busy ? 'wait' : 'pointer',
            }}
          >
            Deny
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handle('allow')}
            style={{
              padding: '8px 16px',
              background: 'linear-gradient(135deg, var(--accent-emerald), #22c55e)',
              border: '1px solid var(--accent-emerald)',
              borderRadius: 6,
              color: 'var(--bg-primary)',
              fontWeight: 600,
              cursor: busy ? 'wait' : 'pointer',
            }}
          >
            Allow
          </button>
        </div>
      </div>
    </dialog>
  );
}
