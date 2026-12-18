import { useEffect, useState } from 'react';
import type React from 'react';
import { statFile } from '../../state/ipc.js';
import { useAppStore } from '../../state/store.js';
import { Button, Input } from '../../ui/index.js';
import { SettingsPage, SettingsRow, SettingsSection } from './fields.js';

function basename(p: string): string {
  const norm = p.replace(/\\/g, '/').replace(/\/+$/, '');
  const slash = norm.lastIndexOf('/');
  return slash === -1 ? norm : norm.slice(slash + 1);
}

/**
 * Workspace scope as it actually behaves: the current project plus the
 * file-tree exclusions below. Exclusions hide entries in the Desktop
 * file tree only — they never grant or deny agent access, which follows
 * permission rules. There is no default-project, terminal-shell, or
 * Git-integration preference in this build.
 */
export function WorkspacePage(): React.ReactElement {
  const cwd = useAppStore((s) => s.cwd);
  const ignoredPaths = useAppStore((s) => s.ignoredPaths);
  const setIgnoredPaths = useAppStore((s) => s.setIgnoredPaths);

  const [draft, setDraft] = useState('');
  const [instructions, setInstructions] = useState<string[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (cwd.length === 0) {
      setInstructions(null);
      return;
    }
    void Promise.all(
      ['AGENTS.md', 'rules.md'].map(async (name) => {
        try {
          const stat = await statFile(cwd, name);
          return stat.isFile ? name : null;
        } catch {
          return null;
        }
      }),
    ).then((found) => {
      if (!cancelled) setInstructions(found.filter((name): name is string => name !== null));
    });
    return () => {
      cancelled = true;
    };
  }, [cwd]);

  const addIgnoredPath = (): void => {
    const trimmed = draft.trim();
    if (trimmed.length === 0) return;
    if (!ignoredPaths.includes(trimmed)) setIgnoredPaths([...ignoredPaths, trimmed]);
    setDraft('');
  };

  const removeIgnoredPath = (path: string): void => {
    setIgnoredPaths(ignoredPaths.filter((entry) => entry !== path));
  };

  return (
    <SettingsPage title="Workspace">
      <SettingsSection title="Project">
        <SettingsRow
          title="Current project"
          description={
            cwd.length > 0 ? 'The workspace the active session is scoped to.' : 'No project open.'
          }
        >
          <span title={cwd || undefined}>{cwd.length > 0 ? basename(cwd) : 'None'}</span>
        </SettingsRow>
        <SettingsRow
          title="Project instructions"
          description={
            instructions !== null && instructions.length > 0
              ? 'Present in this workspace. Untrusted · Read as context only, after the operator instructions.'
              : 'AGENTS.md / rules.md at the project root are included as untrusted context when present.'
          }
        >
          <span>
            {cwd.length === 0
              ? 'None'
              : instructions === null
                ? 'Checking…'
                : instructions.length > 0
                  ? instructions.join(', ')
                  : 'None found'}
          </span>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Ignored paths">
        <p className="settings-hint">
          Hides entries in Files only. Agent access still follows the configured permission rules.
          One entry per line, relative to the project root.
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
    </SettingsPage>
  );
}
