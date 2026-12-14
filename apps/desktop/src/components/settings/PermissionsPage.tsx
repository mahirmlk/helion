import { useState } from 'react';
import type React from 'react';
import { revokeProjectPermissions } from '../../state/ipc.js';
import { useAppStore } from '../../state/store.js';
import { Button, Dialog, SegmentedControl } from '../../ui/index.js';
import { DisabledControl, SettingsPage, SettingsSection } from './fields.js';
import { prefString } from './prefs.js';

const CATEGORIES = ['Files', 'Terminal', 'Network', 'Browser', 'System'] as const;

type Category = (typeof CATEGORIES)[number];

const LEVEL_OPTIONS = [
  { value: 'always-allow', label: 'Always allow' },
  { value: 'ask', label: 'Ask' },
  { value: 'always-deny', label: 'Always deny' },
] as const;

function prefKey(category: Category): string {
  return `perm:${category.toLowerCase()}`;
}

export function PermissionsPage(): React.ReactElement {
  const prefs = useAppStore((s) => s.prefs);
  const clearPrefs = useAppStore((s) => s.clearPrefs);
  const sessionAllowedActions = useAppStore((s) => s.sessionAllowedActions);
  const cwd = useAppStore((s) => s.cwd);
  const running = useAppStore((s) => s.running);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [revokeStatus, setRevokeStatus] = useState<string | null>(null);

  const resetPermissions = (): void => {
    clearPrefs('perm:');
    setConfirmOpen(false);
  };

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
      <SettingsSection title="Categories">
        {CATEGORIES.map((category) => {
          const current = prefString(prefs, prefKey(category), 'ask');
          return (
            <div className="settings-row" key={category}>
              <div className="settings-row-text">
                <span className="settings-row-title">{category}</span>
              </div>
              <div className="settings-row-control">
                <DisabledControl reason="Category preferences are not applied by the runtime yet.">
                  <SegmentedControl
                    aria-label={`${category} permission level`}
                    options={[...LEVEL_OPTIONS]}
                    value={
                      current === 'always-allow' || current === 'always-deny' ? current : 'ask'
                    }
                    disabled
                    onChange={() => undefined}
                  />
                </DisabledControl>
              </div>
            </div>
          );
        })}
        <p className="settings-hint">
          Category preferences are saved but do not change runtime policy. Approval decisions still
          follow the configured permission rules.
        </p>
      </SettingsSection>

      <SettingsSection title="Recent decisions">
        {sessionAllowedActions.length > 0 ? (
          <ul className="settings-ignore-list">
            {sessionAllowedActions.map((action) => (
              <li className="settings-ignore-row" key={action.key}>
                Allowed for this chat: {action.tool} — {action.detail}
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
        <Button variant="danger" onClick={() => setConfirmOpen(true)}>
          Clear saved category preferences
        </Button>
      </SettingsSection>

      <Dialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={resetPermissions}
        title="Clear saved category preferences"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={resetPermissions}>
              Reset
            </Button>
          </>
        }
      >
        <p className="settings-prose">
          This removes the unused category preference values from local settings. It does not change
          configured permission rules or decisions already made in this session.
        </p>
      </Dialog>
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
