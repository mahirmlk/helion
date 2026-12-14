import { useState } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Button, Input, Select, Toggle } from '../../ui/index.js';
import { DisabledControl, SettingsPage, SettingsRow, SettingsSection } from './fields.js';
import { prefBool, prefString } from './prefs.js';

const FILE_VISIBILITY_OPTIONS = [
  { value: 'all', label: 'Show all files' },
  { value: 'hideHidden', label: 'Hide hidden files' },
];

const SHELL_OPTIONS = [
  { value: 'powershell', label: 'PowerShell' },
  { value: 'cmd', label: 'Command Prompt' },
  { value: 'bash', label: 'Bash' },
];

export function WorkspacePage(): React.ReactElement {
  const projects = useAppStore((s) => s.projects);
  const prefs = useAppStore((s) => s.prefs);
  const ignoredPaths = useAppStore((s) => s.ignoredPaths);
  const setIgnoredPaths = useAppStore((s) => s.setIgnoredPaths);

  const [draft, setDraft] = useState('');

  const addIgnoredPath = (): void => {
    const trimmed = draft.trim();
    if (trimmed.length === 0) return;
    if (!ignoredPaths.includes(trimmed)) setIgnoredPaths([...ignoredPaths, trimmed]);
    setDraft('');
  };

  const removeIgnoredPath = (path: string): void => {
    setIgnoredPaths(ignoredPaths.filter((entry) => entry !== path));
  };

  const projectOptions = [
    { value: '', label: 'None' },
    ...projects.map((project) => ({ value: project.path, label: project.name })),
  ];

  return (
    <SettingsPage title="Workspace">
      <SettingsSection title="Project">
        <SettingsRow title="Default project" description="Preselected when Helion launches.">
          <DisabledControl reason="Default project selection is not applied at startup yet.">
            <Select
              aria-label="Default project"
              options={projectOptions}
              value={prefString(prefs, 'defaultProject', '')}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Ignored paths">
        <p className="settings-hint">
          Paths hidden from the Desktop file tree. Agent access still follows the configured
          permission rules. One entry per line, relative to the project root.
        </p>
        {ignoredPaths.map((path) => (
          <div className="settings-ignore-row" key={path}>
            <span>{path}</span>
            <Button variant="ghost" size="sm" onClick={() => removeIgnoredPath(path)}>
              Remove
            </Button>
          </div>
        ))}
        <div className="settings-ignore-row">
          <Input
            aria-label="Ignored path"
            placeholder="e.g. dist"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={addIgnoredPath}
            disabled={draft.trim().length === 0}
          >
            Add
          </Button>
        </div>
      </SettingsSection>

      <SettingsSection title="Files & terminal">
        <SettingsRow title="File visibility" description="Which files appear in the file tree.">
          <DisabledControl reason="File visibility preferences are not applied yet.">
            <Select
              aria-label="File visibility"
              options={FILE_VISIBILITY_OPTIONS}
              value={prefString(prefs, 'fileVisibility', 'all')}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <SettingsRow title="Terminal shell" description="Applies when the terminal panel lands.">
          <DisabledControl reason="Terminal shell selection is not applied to sessions yet.">
            <Select
              aria-label="Terminal shell"
              options={SHELL_OPTIONS}
              value={prefString(prefs, 'terminalShell', 'powershell')}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <SettingsRow title="Git integration" description="Show file status and enable Git actions.">
          <DisabledControl reason="Git integration preferences are not applied yet.">
            <Toggle
              checked={prefBool(prefs, 'gitIntegration', true)}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
        <SettingsRow
          title="Automatic file refresh"
          description="Refresh the file tree when files change on disk."
        >
          <DisabledControl reason="File refresh preferences are not applied yet.">
            <Toggle
              checked={prefBool(prefs, 'autoRefresh', true)}
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
