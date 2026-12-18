import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Button } from '../../ui/index.js';
import { SettingsPage, SettingsRow, SettingsSection } from './fields.js';

function basename(p: string): string {
  const norm = p.replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = norm.lastIndexOf('/');
  return slash === -1 ? norm : norm.slice(slash + 1);
}

/**
 * General shows effective state and links only — every row here is real:
 * there are no startup/autosave/language/scale preference switches in
 * this build, so none are presented.
 */
export function GeneralPage(): React.ReactElement {
  const cwd = useAppStore((s) => s.cwd);
  const navigate = useAppStore((s) => s.navigate);

  return (
    <SettingsPage title="General">
      <SettingsSection title="Startup">
        <SettingsRow
          title="Start behavior"
          description="Helion opens Home. No session starts automatically and no prompt is sent."
        >
          <span>Home first</span>
        </SettingsRow>
        <SettingsRow
          title="Current project"
          description={
            cwd.length > 0
              ? 'The workspace the active session is scoped to.'
              : 'No project open. Pick a folder to begin.'
          }
        >
          <span title={cwd || undefined}>{cwd.length > 0 ? basename(cwd) : 'None'}</span>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Preferences">
        <SettingsRow
          title="Appearance"
          description="Theme, accent, density, font size, and motion apply immediately."
        >
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate({ name: 'settings', section: 'appearance' })}
          >
            Open Appearance
          </Button>
        </SettingsRow>
        <SettingsRow
          title="Keyboard shortcuts"
          description="Search, rebind, and reset the app's shortcuts."
        >
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate({ name: 'settings', section: 'keyboard' })}
          >
            Open Shortcuts
          </Button>
        </SettingsRow>
        <SettingsRow
          title="Permissions"
          description="Exact approval scopes for this chat and project, plus revocation."
        >
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate({ name: 'settings', section: 'permissions' })}
          >
            Open Permissions
          </Button>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
