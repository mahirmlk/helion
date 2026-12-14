import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Input, Toggle } from '../../ui/index.js';
import { DisabledControl, SettingsPage, SettingsRow, SettingsSection } from './fields.js';
import { prefBool, prefNumber } from './prefs.js';

export function AgentPage(): React.ReactElement {
  const prefs = useAppStore((s) => s.prefs);
  const maxIterations = prefNumber(prefs, 'maxIterations', 50);

  return (
    <SettingsPage title="Agent">
      <SettingsSection title="Confirmation policy">
        <SettingsRow
          title="Ask before destructive actions"
          description="File deletions, resets, and similar operations."
        >
          <DisabledControl reason="Confirmation preferences are not applied by the runtime yet.">
            <Toggle
              checked={prefBool(prefs, 'confirmDestructive', true)}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <SettingsRow title="Ask before terminal commands" description="Every shell command.">
          <DisabledControl reason="Confirmation preferences are not applied by the runtime yet.">
            <Toggle
              checked={prefBool(prefs, 'confirmTerminal', true)}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <SettingsRow title="Ask before file writes" description="Edits and writes to files.">
          <DisabledControl reason="Confirmation preferences are not applied by the runtime yet.">
            <Toggle
              checked={prefBool(prefs, 'confirmFileWrite', true)}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <p className="settings-hint">
          The runtime continues to use its configured policy and asks for explicit approval where
          required. These saved preferences do not change execution yet.
        </p>
      </SettingsSection>

      <SettingsSection title="Limits">
        <SettingsRow
          title="Max iterations"
          description="How many tool steps the agent may take per run."
        >
          <DisabledControl reason="Run limits are not read by the runtime yet.">
            <Input
              aria-label="Max iterations"
              type="number"
              min={1}
              max={500}
              value={maxIterations}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Behavior">
        <SettingsRow
          title="Retry on transient errors"
          description="Automatically retry when a provider request fails temporarily."
        >
          <DisabledControl reason="Retry preferences are not applied by the runtime yet.">
            <Toggle
              checked={prefBool(prefs, 'retryTransient', true)}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
