import { useState } from 'react';
import { useAppStore } from '../state/store.js';

export function PermissionModal(): React.ReactElement | null {
  const pending = useAppStore((s) => s.pendingPermission);
  const resolve = useAppStore((s) => s.resolveCurrentPermission);
  const [busy, setBusy] = useState(false);

  if (!pending) return null;

  const handle = async (decision: 'allow' | 'deny'): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      await resolve(decision);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      // biome-ignore lint/a11y/useSemanticElements: webview <dialog> portals vary across engines
      role="dialog"
      aria-modal="true"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.5)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 100,
      }}
    >
      <div
        style={{
          background: '#0b0d12',
          border: '1px solid #eab308',
          borderRadius: 6,
          padding: 16,
          maxWidth: 520,
          minWidth: 360,
          color: '#e5e7eb',
        }}
      >
        <div style={{ color: '#eab308', fontWeight: 600, marginBottom: 8 }}>
          Permission required
        </div>
        <div style={{ fontSize: 13, marginBottom: 6 }}>Tool: {pending.tool}</div>
        <div
          style={{
            fontSize: 12,
            marginBottom: 6,
            color: '#9ca3af',
            fontFamily: 'ui-monospace, monospace',
            maxHeight: 160,
            overflow: 'auto',
            whiteSpace: 'pre-wrap',
            background: '#11131a',
            border: '1px solid #1f2937',
            borderRadius: 4,
            padding: 6,
          }}
        >
          {pending.detail}
        </div>
        <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 16 }}>{pending.reason}</div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handle('deny')}
            style={{
              padding: '6px 12px',
              background: 'transparent',
              border: '1px solid #6b7280',
              borderRadius: 4,
              color: '#e5e7eb',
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
              padding: '6px 12px',
              background: '#22c55e',
              border: '1px solid #22c55e',
              borderRadius: 4,
              color: '#0b0d12',
              fontWeight: 600,
              cursor: busy ? 'wait' : 'pointer',
            }}
          >
            Allow
          </button>
        </div>
      </div>
    </div>
  );
}
