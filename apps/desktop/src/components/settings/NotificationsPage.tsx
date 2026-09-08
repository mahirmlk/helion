import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { SettingsPage, SettingsRow, SettingsSection } from './fields.js';
import { prefBool } from './prefs.js';
import { Toggle } from '../../ui/index.js';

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
  const setPref = useAppStore((s) => s.setPref);

  return (
    <SettingsPage title="Notifications">
      <SettingsSection title="Notify me when">
        {NOTIFICATION_PREFS.map((pref) => (
          <SettingsRow key={pref.id} title={pref.title} description={pref.description}>
            <Toggle
              checked={prefBool(prefs, pref.id, pref.default)}
              onChange={(checked) => setPref(pref.id, checked)}
            />
          </SettingsRow>
        ))}
        <p className="settings-hint">
          Toasts arrive in a later update. Preferences are saved now and will apply once they land.
        </p>
      </SettingsSection>
    </SettingsPage>
  );
}
