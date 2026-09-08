import { useState } from 'react';
import type React from 'react';
import { useAppStore } from '../../state/store.js';
import { Button, Dialog, SegmentedControl } from '../../ui/index.js';
import { SettingsPage, SettingsSection } from './fields.js';
import { prefString } from './prefs.js';

const CATEGORIES = ['Files', 'Terminal', 'Network', 'Browser', 'System'] as const;

type Category = (typeof CATEGORIES)[number];

const LEVEL_OPTIONS = [
  { value: 'always-allow', label: 'Always allow' },
  { value: 'ask', label: 'Ask' },
  { value: 'always-deny', label: 'Always deny' },
] as const;

function prefKey(category: Category): string {
  return `perm:${category.toLowerCase()}`;
}

export function PermissionsPage(): React.ReactElement {
  const prefs = useAppStore((s) => s.prefs);
  const setPref = useAppStore((s) => s.setPref);
  const clearPrefs = useAppStore((s) => s.clearPrefs);
  const alwaysAllowTools = useAppStore((s) => s.alwaysAllowTools);

  const [confirmOpen, setConfirmOpen] = useState(false);

  const resetPermissions = (): void => {
    clearPrefs('perm:');
    setConfirmOpen(false);
  };

  return (
    <SettingsPage title="Permissions">
      <SettingsSection title="Categories">
        {CATEGORIES.map((category) => {
          const current = prefString(prefs, prefKey(category), 'ask');
          return (
            <div className="settings-row" key={category}>
              <div className="settings-row-text">
                <span className="settings-row-title">{category}</span>
              </div>
              <div className="settings-row-control">
                <SegmentedControl
                  aria-label={`${category} permission level`}
                  options={[...LEVEL_OPTIONS]}
                  value={current === 'always-allow' || current === 'always-deny' ? current : 'ask'}
                  onChange={(value) => setPref(prefKey(category), value)}
                />
              </div>
            </div>
          );
        })}
        <p className="settings-hint">
          Levels are stored now. Enforcement applies when the permission engine reads them.
        </p>
      </SettingsSection>

      <SettingsSection title="Recent decisions">
        {alwaysAllowTools.length > 0 ? (
          <ul className="settings-ignore-list">
            {alwaysAllowTools.map((tool) => (
              <li className="settings-ignore-row" key={tool}>
                Always allowed: {tool}
              </li>
            ))}
          </ul>
        ) : (
          <p className="settings-hint">No decisions recorded yet this session.</p>
        )}
      </SettingsSection>

      <SettingsSection title="Danger zone">
        <Button variant="danger" onClick={() => setConfirmOpen(true)}>
          Reset permissions
        </Button>
      </SettingsSection>

      <Dialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={resetPermissions}
        title="Reset permissions"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={resetPermissions}>
              Reset
            </Button>
          </>
        }
      >
        <p className="settings-prose">
          This clears every category back to Ask. Stored decisions in the current session are not
          changed.
        </p>
      </Dialog>
    </SettingsPage>
  );
}
