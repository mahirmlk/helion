import { useState } from 'react';
import type React from 'react';
import { remove } from '../../lib/persist.js';
import { useAppStore } from '../../state/store.js';
import { Button, Dialog, Select, Toggle } from '../../ui/index.js';
import { DisabledControl, SettingsPage, SettingsRow, SettingsSection } from './fields.js';
import { useAppInfo } from './useAppInfo.js';

const LOG_LEVEL_OPTIONS = [
  { value: 'error', label: 'Error' },
  { value: 'warn', label: 'Warning' },
  { value: 'info', label: 'Info' },
  { value: 'debug', label: 'Debug' },
];

const PRESERVED_KEYS = new Set(['helion.theme', 'helion.shortcuts.v1', 'helion.settings.v1']);

const LAYOUT_STORAGE_KEYS = [
  'helion-shell-wide',
  'helion-shell-medium',
  'helion-files-workspace',
  'helion.utility.v1',
] as const;

function helionStorageKeys(): string[] {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key?.startsWith('helion.')) keys.push(key);
    }
    return keys;
  } catch {
    return [];
  }
}

export function AdvancedPage(): React.ReactElement {
  const resetPreferences = useAppStore((s) => s.resetPreferences);
  const appInfo = useAppInfo();

  const [clearCacheOpen, setClearCacheOpen] = useState(false);
  const [resetLayoutOpen, setResetLayoutOpen] = useState(false);

  const clearCache = (): void => {
    for (const key of helionStorageKeys()) {
      if (!PRESERVED_KEYS.has(key)) remove(key);
    }
    resetPreferences();
    setClearCacheOpen(false);
  };

  const resetLayout = (): void => {
    for (const key of LAYOUT_STORAGE_KEYS) remove(key);
    setResetLayoutOpen(false);
    window.location.reload();
  };

  return (
    <SettingsPage title="Advanced">
      <SettingsSection title="Backend">
        <SettingsRow title="Sidecar path" description="Location of the agent backend binary.">
          <span>{appInfo !== null ? 'Installed with the app' : 'Not reported'}</span>
        </SettingsRow>
        <SettingsRow title="Log level" description="Desktop log-level controls are not connected.">
          <DisabledControl reason="Logging controls are not connected yet.">
            <Select
              aria-label="Log level"
              options={LOG_LEVEL_OPTIONS}
              value="info"
              disabled
              onChange={() => undefined}
            />
          </DisabledControl>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Developer">
        <SettingsRow
          title="Developer mode"
          description="Developer diagnostics are not connected yet."
        >
          <DisabledControl reason="Developer diagnostics are not available yet.">
            <Toggle checked={false} disabled onChange={() => undefined} />
          </DisabledControl>
        </SettingsRow>
        <SettingsRow
          title="Export diagnostics"
          description="Diagnostic export is not connected yet."
        >
          <DisabledControl reason="Diagnostic export is not available yet.">
            <Button variant="secondary" size="sm" disabled>
              Export
            </Button>
          </DisabledControl>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Maintenance">
        <SettingsRow
          title="Clear cache"
          description="Removes cached local data. Theme, shortcuts, and settings are kept."
        >
          <Button variant="secondary" size="sm" onClick={() => setClearCacheOpen(true)}>
            Clear
          </Button>
        </SettingsRow>
        <SettingsRow
          title="Reset UI layout"
          description="Restores default panel sizes and positions."
        >
          <Button variant="secondary" size="sm" onClick={() => setResetLayoutOpen(true)}>
            Reset
          </Button>
        </SettingsRow>
      </SettingsSection>

      <Dialog
        open={clearCacheOpen}
        onClose={() => setClearCacheOpen(false)}
        onConfirm={clearCache}
        title="Clear cache"
        footer={
          <>
            <Button variant="ghost" onClick={() => setClearCacheOpen(false)}>
              Cancel
            </Button>
            <Button onClick={clearCache}>Clear</Button>
          </>
        }
      >
        <p className="settings-prose">
          This removes cached local data, including session history overrides. Your theme,
          shortcuts, and settings are kept.
        </p>
      </Dialog>

      <Dialog
        open={resetLayoutOpen}
        onClose={() => setResetLayoutOpen(false)}
        onConfirm={resetLayout}
        title="Reset UI layout"
        footer={
          <>
            <Button variant="ghost" onClick={() => setResetLayoutOpen(false)}>
              Cancel
            </Button>
            <Button onClick={resetLayout}>Reset</Button>
          </>
        }
      >
        <p className="settings-prose">
          Panel sizes and positions return to their defaults. The workspace reloads to apply them.
        </p>
      </Dialog>
    </SettingsPage>
  );
}
