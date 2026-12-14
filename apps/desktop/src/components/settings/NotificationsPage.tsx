import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Toggle } from '../../ui/index.js';
import { DisabledControl, SettingsPage, SettingsRow, SettingsSection } from './fields.js';
import { prefBool } from './prefs.js';

const NOTIFICATION_PREFS = [
  {
    id: 'notifyAgentFinished',
    title: 'Agent finished',
    description: 'A run completes successfully.',
    default: true,
  },
  {
    id: 'notifyNeedsPermission',
    title: 'Agent needs permission',
    description: 'The agent is waiting for you to approve an action.',
    default: true,
  },
  {
    id: 'notifyAgentError',
    title: 'Agent error',
    description: 'A run fails with an error.',
    default: true,
  },
  {
    id: 'notifyTaskFinished',
    title: 'Background task finished',
    description: 'A queued task completes.',
    default: false,
  },
  {
    id: 'notifyUpdateAvailable',
    title: 'Update available',
    description: 'A new version of Helion is ready to install.',
    default: true,
  },
] as const;

export function NotificationsPage(): React.ReactElement {
  const prefs = useAppStore((s) => s.prefs);

  return (
    <SettingsPage title="Notifications">
      <SettingsSection title="Notify me when">
        {NOTIFICATION_PREFS.map((pref) => (
          <SettingsRow key={pref.id} title={pref.title} description={pref.description}>
            <DisabledControl reason="Notification preferences are not connected yet.">
              <Toggle
                checked={prefBool(prefs, pref.id, pref.default)}
                disabled
                onChange={() => undefined}
              />
            </DisabledControl>
          </SettingsRow>
        ))}
        <p className="settings-hint">
          Notification delivery is not implemented; these saved preferences do not affect toasts.
        </p>
      </SettingsSection>
    </SettingsPage>
  );
}
