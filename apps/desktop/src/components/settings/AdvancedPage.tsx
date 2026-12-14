import { useState } from 'react';
import type React from 'react';
import { remove } from '../../lib/persist.js';
import { useAppStore } from '../../state/store.js';
import { Button, Dialog } from '../../ui/index.js';
import { SettingsPage, SettingsRow, SettingsSection } from './fields.js';
import { useAppInfo } from './useAppInfo.js';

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
  const clearAllHistory = useAppStore((s) => s.clearAllHistory);
  const appInfo = useAppInfo();

  const [clearCacheOpen, setClearCacheOpen] = useState(false);
  const [resetLayoutOpen, setResetLayoutOpen] = useState(false);

  const clearCache = (): void => {
    for (const key of helionStorageKeys()) {
      if (!PRESERVED_KEYS.has(key)) remove(key);
    }
    // Storage removal alone is not enough: the in-memory recall cache
    // would re-save the lists on the next prompt. Purge both layers.
    clearAllHistory();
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
        <SettingsRow
          title="Diagnostics"
          description="There is no diagnostic-bundle export in this version. Runtime failures surface in Activity and in the session audit log."
        >
          <span>Not available</span>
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
          This removes cached local data, including per-project prompt recall for every project, in
          memory and on disk. Your theme, shortcuts, and settings are kept.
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
