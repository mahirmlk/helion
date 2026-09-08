import { useState } from 'react';
import { Button, Dialog } from '../ui/index.js';
import { useAppStore } from '../state/store.js';

export function PermissionModal(): React.ReactElement | null {
  const pending = useAppStore((s) => s.pendingPermission);
  const resolve = useAppStore((s) => s.resolveCurrentPermission);
  const rememberAlwaysAllow = useAppStore((s) => s.rememberAlwaysAllow);
  const [busy, setBusy] = useState(false);

  const handle = async (decision: 'allow' | 'deny', remember = false): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      if (remember && pending) rememberAlwaysAllow(pending.tool);
      await resolve(decision);
    } finally {
      setBusy(false);
    }
  };

  if (!pending) return null;

  const headline =
    pending.command !== undefined
      ? 'Helion wants to run a command'
      : pending.tool === 'file_write'
        ? 'Helion wants to modify a file'
        : pending.tool === 'file_read'
          ? 'Helion wants to read a file'
          : 'Helion wants to use a tool';

  return (
    <Dialog
      open
      title="Permission required"
      ariaLabel="Permission required"
      className="permission-card"
      onClose={() => {
        if (!busy) void handle('deny');
      }}
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={() => void handle('allow', true)}>
            Always allow
          </Button>
          <Button disabled={busy} onClick={() => void handle('allow')}>
            Allow once
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => void handle('deny')}>
            Deny
          </Button>
        </>
      }
    >
      <h3 className="permission-title">{headline}</h3>
      {pending.command !== undefined ? (
        <div className="permission-command">
          <code>{pending.command}</code>
        </div>
      ) : null}
      {pending.path !== undefined ? (
        <div className="permission-field">
          <span className="permission-label">File</span>
          <code>{pending.path}</code>
        </div>
      ) : null}
      {pending.cwd !== undefined ? (
        <div className="permission-field">
          <span className="permission-label">Working directory</span>
          <code>{pending.cwd}</code>
        </div>
      ) : null}
      {pending.reason.length > 0 ? (
        <div className="permission-field">
          <span className="permission-label">Reason</span>
          <span id="permission-reason">{pending.reason}</span>
        </div>
      ) : null}
      {pending.destructive === true ? (
        <div role="note" className="permission-warning">
          This command may modify files.
        </div>
      ) : null}
      <div className="permission-detail">{pending.detail}</div>
    </Dialog>
  );
}
