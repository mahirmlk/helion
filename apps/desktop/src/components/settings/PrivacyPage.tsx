import { useState } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Button } from '../../ui/index.js';
import { SettingsPage, SettingsRow, SettingsSection } from './fields.js';

export function PrivacyPage(): React.ReactElement {
  const cwd = useAppStore((s) => s.cwd);
  const clearHistory = useAppStore((s) => s.clearHistory);
  const navigate = useAppStore((s) => s.navigate);
  const [historyCleared, setHistoryCleared] = useState(false);

  return (
    <SettingsPage title="Privacy">
      <SettingsSection title="How Helion handles your data">
        <h3 className="settings-prose-title">Stored on this machine</h3>
        <p className="settings-prose">
          Sessions (transcripts, file journal, replay traces, audit logs), settings, and per-project
          prompt recall live in Helion's local data directory and this app's webview storage. Helion
          itself uploads none of it anywhere.
        </p>
        <h3 className="settings-prose-title">Sent to your model provider</h3>
        <p className="settings-prose">
          When you chat, the conversation and the files the agent reads are sent to the provider
          endpoint you configured — that traffic goes to that provider, under its policy, not to
          Helion. Local/endpoints you run yourself keep that traffic on your network. Check your
          provider's policy to see how they handle it.
        </p>
        <h3 className="settings-prose-title">Credentials</h3>
        <p className="settings-prose">
          The desktop never asks for API keys. Keys belong in your CLI configuration or environment.
          If an older build saved a provider key in this app's storage, remove it from Providers —
          it was kept in plain local storage, not a keychain.
        </p>
        <h3 className="settings-prose-title">Crash reports and telemetry</h3>
        <p className="settings-prose">
          Neither is implemented. No crash reports, usage telemetry, or analytics leave this device.
        </p>
      </SettingsSection>

      <SettingsSection title="Local retention controls">
        <SettingsRow
          title="Prompt recall (this project)"
          description={
            historyCleared
              ? 'Cleared for this project.'
              : 'Prompts you sent in this project, recalled with ↑/↓ in the composer. Stored only for this project; clearing affects only this project.'
          }
        >
          <Button
            variant="secondary"
            size="sm"
            disabled={cwd.length === 0}
            onClick={() => {
              clearHistory();
              setHistoryCleared(true);
            }}
          >
            Clear
          </Button>
        </SettingsRow>
        <SettingsRow
          title="Sessions and journals"
          description="Transcripts, replay traces, audit logs, and file journals are deleted together with their session. Prune idle sessions from the CLI; pinned sessions are kept."
        >
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate({ name: 'settings', section: 'permissions' })}
          >
            Review approvals
          </Button>
        </SettingsRow>
        <SettingsRow
          title="All cached local data"
          description="Advanced cache clearing removes webview storage for every project (theme, shortcuts, and settings are kept)."
        >
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate({ name: 'settings', section: 'advanced' })}
          >
            Open Advanced
          </Button>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
