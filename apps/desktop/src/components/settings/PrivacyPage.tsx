import type React from 'react';
import { Toggle } from '../../ui/index.js';
import { DisabledControl, SettingsPage, SettingsRow, SettingsSection } from './fields.js';

export function PrivacyPage(): React.ReactElement {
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
          description="Telemetry is not implemented. Nothing is sent today."
        >
          <DisabledControl reason="Telemetry is not available yet.">
            <Toggle checked={false} disabled onChange={() => undefined} />
          </DisabledControl>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
