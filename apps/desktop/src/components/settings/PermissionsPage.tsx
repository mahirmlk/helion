import { useState } from 'react';
import type React from 'react';
import { revokeProjectPermissions } from '../../state/ipc.js';
import { useAppStore } from '../../state/store.js';
import { Button, Dialog } from '../../ui/index.js';
import { SettingsPage, SettingsRow, SettingsSection } from './fields.js';

/**
 * Approval scopes as they actually work: exact decisions come from the
 * configured permission rules (permissions.json) and the approval
 * prompts. There are no per-category level switches in this build —
 * earlier saved category preferences were never enforced and have been
 * removed rather than presented as policy.
 */
export function PermissionsPage(): React.ReactElement {
  const sessionAllowedActions = useAppStore((s) => s.sessionAllowedActions);
  const cwd = useAppStore((s) => s.cwd);
  const running = useAppStore((s) => s.running);

  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [revokeStatus, setRevokeStatus] = useState<string | null>(null);

  const revokeWorkspacePermissions = async (): Promise<void> => {
    setRevoking(true);
    setRevokeStatus(null);
    try {
      const result = await revokeProjectPermissions(cwd);
      setRevokeStatus(result.trim() || 'Persistent project approvals were cleared.');
    } catch (error) {
      setRevokeStatus(
        `Could not clear project approvals: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      setRevoking(false);
      setRevokeOpen(false);
    }
  };

  return (
    <SettingsPage title="Permissions">
      <SettingsSection title="Approval scopes">
        <SettingsRow
          title="Once / this chat / this project"
          description="One-time approvals expire after the operation. Chat approvals end with the session. Project approvals persist only the exact action you reviewed, bound to this workspace."
        >
          <span>Exact actions</span>
        </SettingsRow>
        <SettingsRow
          title="Rules"
          description="Automatic allow/deny/ask decisions come from permissions.json (deny wins over allow over ask), not from switches here."
        >
          <span>permissions.json</span>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Recent decisions">
        {sessionAllowedActions.length > 0 ? (
          <ul className="settings-ignore-list">
            {sessionAllowedActions.map((action) => (
              <li className="settings-ignore-row" key={action.key}>
                Allowed for this chat: {action.tool} - {action.detail}
              </li>
            ))}
          </ul>
        ) : (
          <p className="settings-hint">No decisions recorded yet this session.</p>
        )}
      </SettingsSection>

      <SettingsSection title="Danger zone">
        <Button
          variant="danger"
          disabled={!cwd || running || revoking}
          onClick={() => setRevokeOpen(true)}
        >
          Forget project approvals
        </Button>
        <p className="settings-hint">
          Clears persistent approvals for the open project. Approvals for this chat remain until the
          chat ends. Stop an active run before revoking project approvals.
        </p>
        {revokeStatus ? <p role="status">{revokeStatus}</p> : null}
      </SettingsSection>

      <Dialog
        open={revokeOpen}
        onClose={() => setRevokeOpen(false)}
        title="Forget project approvals"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRevokeOpen(false)} disabled={revoking}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => void revokeWorkspacePermissions()}
              loading={revoking}
            >
              Forget approvals
            </Button>
          </>
        }
      >
        <p className="settings-prose">
          This clears every persistent permission approval for {cwd || 'the current project'} and
          removes its trust record. Session approvals remain active until this chat ends.
        </p>
      </Dialog>
    </SettingsPage>
  );
}
