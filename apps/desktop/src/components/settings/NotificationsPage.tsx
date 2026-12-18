import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Button } from '../../ui/index.js';
import { SettingsPage, SettingsRow, SettingsSection } from './fields.js';

/**
 * This build only shows in-app notices (permission prompts, failures,
 * and run completions in the activity timeline). There are no
 * notification preference switches because there is no delivery
 * system behind them — and no operating-system notifications.
 */
export function NotificationsPage(): React.ReactElement {
  const navigate = useAppStore((s) => s.navigate);

  return (
    <SettingsPage title="Notifications">
      <SettingsSection title="In-app notices">
        <SettingsRow
          title="Delivery"
          description="Permission requests, failures, and completions appear in the app. Operating-system notifications are not sent in this version."
        >
          <span>In-app only</span>
        </SettingsRow>
        <SettingsRow
          title="Activity"
          description="Every notice corresponds to an entry in the Activity timeline."
        >
          <Button variant="secondary" size="sm" onClick={() => navigate({ name: 'activity' })}>
            View activity
          </Button>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
