import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Badge } from '../../ui/index.js';
import { NotYetAvailable, SettingsPage, SettingsRow, SettingsSection } from './fields.js';

/**
 * Model state as configured and confirmed. Switching happens in the
 * header/composer model picker; reasoning-effort and auxiliary-model
 * selectors do not exist because the runtime does not honor them.
 */
export function ModelsPage(): React.ReactElement {
  const model = useAppStore((s) => s.model);

  return (
    <SettingsPage title="Models">
      <SettingsSection title="Active model">
        <SettingsRow
          title="Current model"
          description="Model used by the active session. Change it from the model picker in the header or composer."
        >
          {model !== null ? <Badge variant="accent">{model}</Badge> : <NotYetAvailable />}
        </SettingsRow>
        <SettingsRow
          title="Auxiliary tasks"
          description="Summarization, titles, and compression use the session's main model. Separate auxiliary models are not configurable in this build."
        >
          <span>Main model</span>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
