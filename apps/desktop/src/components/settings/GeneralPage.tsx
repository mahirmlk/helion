import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Select, Toggle } from '../../ui/index.js';
import {
  DisabledControl,
  NotYetAvailable,
  SettingsPage,
  SettingsRow,
  SettingsSection,
} from './fields.js';
import { prefBool, prefString } from './prefs.js';

const STARTUP_OPTIONS = [
  { value: 'lastProject', label: 'Open last project' },
  { value: 'projectList', label: 'Show project list' },
  { value: 'home', label: 'Start at Home' },
];

const SESSION_OPTIONS = [
  { value: 'newSession', label: 'Start a new session' },
  { value: 'continueLast', label: 'Continue last session' },
];

const UI_SCALE_OPTIONS = [
  { value: 'small', label: 'Small' },
  { value: 'default', label: 'Default' },
  { value: 'large', label: 'Large' },
];

const LANGUAGE_OPTIONS = [{ value: 'en', label: 'English' }];

export function GeneralPage(): React.ReactElement {
  const prefs = useAppStore((s) => s.prefs);

  return (
    <SettingsPage title="General">
      <SettingsSection title="Startup">
        <SettingsRow title="Startup behavior" description="What Helion opens when it launches.">
          <DisabledControl reason="Not yet available">
            <Select
              aria-label="Startup behavior"
              options={STARTUP_OPTIONS}
              value={prefString(prefs, 'startupBehavior', 'lastProject')}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <SettingsRow
          title="Restore previous workspace"
          description="Reopen tabs and panels from your last session."
        >
          <DisabledControl reason="Workspace restoration is not connected yet.">
            <Toggle
              checked={prefBool(prefs, 'restoreWorkspace', true)}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <SettingsRow title="Session behavior" description="What happens to sessions on launch.">
          <DisabledControl reason="Not yet available">
            <Select
              aria-label="Session behavior"
              options={SESSION_OPTIONS}
              value={prefString(prefs, 'sessionBehavior', 'newSession')}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Editing">
        <SettingsRow title="Auto-save" description="Save file changes as you work.">
          <DisabledControl reason="Auto-save is not connected yet.">
            <Toggle
              checked={prefBool(prefs, 'autoSave', true)}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <SettingsRow title="Language" description="Interface language.">
          <DisabledControl reason="Not yet available">
            <Select
              aria-label="Language"
              options={LANGUAGE_OPTIONS}
              value="en"
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <SettingsRow
          title="UI scale"
          description="Overall interface scale. Use the font-size slider in Appearance for text size today."
        >
          <DisabledControl reason="UI scale is not applied yet.">
            <Select
              aria-label="UI scale"
              options={UI_SCALE_OPTIONS}
              value={prefString(prefs, 'uiScale', 'default')}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Confirmations">
        <SettingsRow
          title="Ask before destructive actions"
          description="Confirm file deletions, resets, and similar operations."
        >
          <DisabledControl reason="Confirmation preferences are not applied by the runtime yet.">
            <Toggle
              checked={prefBool(prefs, 'confirmDestructive', true)}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <SettingsRow
          title="Ask before terminal commands"
          description="Confirm every shell command the agent wants to run."
        >
          <DisabledControl reason="Confirmation preferences are not applied by the runtime yet.">
            <Toggle
              checked={prefBool(prefs, 'confirmTerminal', true)}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <SettingsRow
          title="Ask before file writes"
          description="Confirm edits and writes to files."
        >
          <DisabledControl reason="Confirmation preferences are not applied by the runtime yet.">
            <Toggle
              checked={prefBool(prefs, 'confirmFileWrite', true)}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <p className="settings-hint">
          The agent always asks for permissions today. These preferences take effect when the
          permission engine honors them.
        </p>
      </SettingsSection>

      <SettingsSection title="Default project">
        <SettingsRow title="Default project" description="Used when workspace restoration lands.">
          <NotYetAvailable />
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
