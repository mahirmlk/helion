import { useState } from 'react';
import { useAppStore } from '../state/store.js';
import { Button, Dialog } from '../ui/index.js';

export function PermissionModal(): React.ReactElement | null {
  const pending = useAppStore((s) => s.pendingPermission);
  const resolve = useAppStore((s) => s.resolveCurrentPermission);
  const rememberSessionAction = useAppStore((s) => s.rememberSessionAction);
  const [busy, setBusy] = useState(false);
  const [reviewedRequestId, setReviewedRequestId] = useState<string | null>(null);

  const handle = async (
    decision: 'allow' | 'deny' | 'allow_always',
    remember = false,
  ): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const resolved = await resolve(decision);
      if (remember && pending && resolved) rememberSessionAction(pending);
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
  const persistentApprovalReady =
    pending.argsJson === undefined || reviewedRequestId === pending.requestId;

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
            Allow this action for this chat
          </Button>
          <Button
            disabled={busy || !persistentApprovalReady}
            onClick={() => void handle('allow_always')}
          >
            Always allow this exact action in this project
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
      <p className="permission-trust-scope">
        Review the action and project below. A persistent approval applies only to this exact action
        in this project.
      </p>
      <div className="permission-field">
        <span className="permission-label">Project</span>
        <code>{pending.workspace}</code>
      </div>
      {pending.origin !== undefined && pending.origin !== 'builtin' ? (
        <div className="permission-field">
          <span className="permission-label">Tool source</span>
          <code>
            {pending.origin}
            {pending.source !== undefined ? ` · ${pending.source}` : ''}
          </code>
        </div>
      ) : null}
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
      {pending.argsJson !== undefined ? (
        <details key={pending.requestId} className="permission-arguments">
          <summary
            onClick={() => setReviewedRequestId(pending.requestId)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                setReviewedRequestId(pending.requestId);
              }
            }}
          >
            Review full tool arguments
          </summary>
          <pre>{pending.argsJson}</pre>
        </details>
      ) : null}
    </Dialog>
  );
}
