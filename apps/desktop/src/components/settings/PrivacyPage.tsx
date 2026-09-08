import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { SettingsPage, SettingsRow, SettingsSection } from './fields.js';
import { prefBool } from './prefs.js';
import { Toggle } from '../../ui/index.js';

export function PrivacyPage(): React.ReactElement {
  const prefs = useAppStore((s) => s.prefs);
  const setPref = useAppStore((s) => s.setPref);

  return (
    <SettingsPage title="Privacy">
      <SettingsSection title="How Helion handles your data">
        <h3 className="settings-prose-title">Local data</h3>
        <p className="settings-prose">
          Your sessions, files, and settings live on this machine. Helion does not upload your
          workspace anywhere.
        </p>
        <h3 className="settings-prose-title">Provider requests</h3>
        <p className="settings-prose">
          When you chat with a model, the conversation and any files the agent reads are sent to the
          model provider you chose. Check your provider's policy to see how they handle it.
        </p>
        <h3 className="settings-prose-title">Credential storage</h3>
        <p className="settings-prose">
          API keys are stored locally on this device and never shown in full after you save them.
          Secure system-keychain storage is planned.
        </p>
        <h3 className="settings-prose-title">Crash reports</h3>
        <p className="settings-prose">Crash reporting is not implemented. Nothing is sent today.</p>
      </SettingsSection>

      <SettingsSection title="Telemetry">
        <SettingsRow
          title="Share anonymous usage data"
          description="Telemetry is not implemented — nothing is sent today. This preference is saved for later."
        >
          <Toggle
            checked={prefBool(prefs, 'telemetry', false)}
            onChange={(checked) => setPref('telemetry', checked)}
          />
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
