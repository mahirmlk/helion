import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Input, Toggle } from '../../ui/index.js';
import { SettingsPage, SettingsRow, SettingsSection } from './fields.js';
import { prefBool, prefNumber } from './prefs.js';

export function AgentPage(): React.ReactElement {
  const prefs = useAppStore((s) => s.prefs);
  const setPref = useAppStore((s) => s.setPref);
  const maxIterations = prefNumber(prefs, 'maxIterations', 50);

  return (
    <SettingsPage title="Agent">
      <SettingsSection title="Confirmation policy">
        <SettingsRow
          title="Ask before destructive actions"
          description="File deletions, resets, and similar operations."
        >
          <Toggle
            checked={prefBool(prefs, 'confirmDestructive', true)}
            onChange={(checked) => setPref('confirmDestructive', checked)}
          />
        </SettingsRow>
        <SettingsRow title="Ask before terminal commands" description="Every shell command.">
          <Toggle
            checked={prefBool(prefs, 'confirmTerminal', true)}
            onChange={(checked) => setPref('confirmTerminal', checked)}
          />
        </SettingsRow>
        <SettingsRow title="Ask before file writes" description="Edits and writes to files.">
          <Toggle
            checked={prefBool(prefs, 'confirmFileWrite', true)}
            onChange={(checked) => setPref('confirmFileWrite', checked)}
          />
        </SettingsRow>
        <p className="settings-hint">
          The agent asks for permission today on every request. These preferences take effect when
          the permission engine honors them.
        </p>
      </SettingsSection>

      <SettingsSection title="Limits">
        <SettingsRow
          title="Max iterations"
          description="How many tool steps the agent may take per run."
        >
          <Input
            aria-label="Max iterations"
            type="number"
            min={1}
            max={500}
            value={maxIterations}
            onChange={(event) => {
              const parsed = Number(event.target.value);
              if (Number.isFinite(parsed) && parsed >= 1) setPref('maxIterations', parsed);
            }}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Behavior">
        <SettingsRow
          title="Retry on transient errors"
          description="Automatically retry when a provider request fails temporarily."
        >
          <Toggle
            checked={prefBool(prefs, 'retryTransient', true)}
            onChange={(checked) => setPref('retryTransient', checked)}
          />
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
