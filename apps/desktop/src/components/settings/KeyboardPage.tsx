import { useEffect, useMemo, useState } from 'react';
import type React from 'react';
import {
  DEFAULT_SHORTCUTS,
  type ShortcutAction,
  type ShortcutBinding,
  beginShortcutCapture,
  detectConflict,
  endShortcutCapture,
  loadShortcuts,
  saveShortcuts,
  subscribeShortcuts,
} from '../../lib/shortcuts.js';
import { Button, Dialog, Input, Shortcut } from '../../ui/index.js';
import { SettingsPage, SettingsSection } from './fields.js';
import './settings.css';

const ACTION_LABELS: Record<ShortcutAction, string> = {
  newSession: 'New session',
  commandCenter: 'Command Center',
  openSettings: 'Settings',
  toggleSidebar: 'Toggle sidebar',
  toggleUtilityPanel: 'Toggle utility panel',
  findInChat: 'Search chat',
  globalSearch: 'Global search',
  closeTab: 'Close tab',
};

const ACTION_ORDER: ShortcutAction[] = [
  'newSession',
  'commandCenter',
  'openSettings',
  'toggleSidebar',
  'toggleUtilityPanel',
  'findInChat',
  'globalSearch',
  'closeTab',
];

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta']);

function comboFromEvent(event: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  if (event.key === 'Escape') return null;
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.shiftKey) parts.push('Shift');
  if (event.altKey) parts.push('Alt');
  const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  parts.push(key);
  return parts.join('+');
}

export function KeyboardPage(): React.ReactElement {
  const [bindings, setBindings] = useState<ShortcutBinding>(() => loadShortcuts());
  const [query, setQuery] = useState('');
  const [rebindAction, setRebindAction] = useState<ShortcutAction | null>(null);
  const [candidate, setCandidate] = useState<string | null>(null);

  useEffect(
    () =>
      subscribeShortcuts(() => {
        setBindings(loadShortcuts());
      }),
    [],
  );

  useEffect(() => {
    if (rebindAction === null) return;
    beginShortcutCapture();
    return () => {
      endShortcutCapture();
    };
  }, [rebindAction]);

  useEffect(() => {
    if (rebindAction === null) return;
    const handler = (event: KeyboardEvent): void => {
      event.preventDefault();
      const combo = comboFromEvent(event);
      if (combo !== null) setCandidate(combo);
    };
    window.addEventListener('keydown', handler);
    return () => {
      window.removeEventListener('keydown', handler);
    };
  }, [rebindAction]);

  const conflict = useMemo(() => {
    if (rebindAction === null || candidate === null) return null;
    return detectConflict(candidate, bindings, rebindAction);
  }, [rebindAction, candidate, bindings]);

  const filtered = ACTION_ORDER.filter((action) => {
    const needle = query.trim().toLowerCase();
    if (needle.length === 0) return true;
    return (
      ACTION_LABELS[action].toLowerCase().includes(needle) ||
      bindings[action].toLowerCase().includes(needle)
    );
  });

  const openRebind = (action: ShortcutAction): void => {
    setRebindAction(action);
    setCandidate(null);
  };

  const closeRebind = (): void => {
    setRebindAction(null);
    setCandidate(null);
  };

  const saveRebind = (): void => {
    if (rebindAction === null || candidate === null || conflict !== null) return;
    saveShortcuts({ ...bindings, [rebindAction]: candidate });
    closeRebind();
  };

  return (
    <SettingsPage title="Keyboard">
      <SettingsSection title="Shortcuts">
        <Input
          aria-label="Search shortcuts"
          placeholder="Search shortcuts"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <table className="settings-table">
          <thead>
            <tr>
              <th scope="col">Action</th>
              <th scope="col">Shortcut</th>
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((action) => (
              <tr key={action}>
                <td>{ACTION_LABELS[action]}</td>
                <td>
                  <Shortcut keys={bindings[action].split('+')} />
                </td>
                <td>
                  <Button variant="secondary" size="sm" onClick={() => openRebind(action)}>
                    Change
                  </Button>
                </td>
              </tr>
            ))}
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={3}>No shortcuts match your search.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
        <div className="settings-actions">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => saveShortcuts({ ...DEFAULT_SHORTCUTS })}
          >
            Reset all to defaults
          </Button>
        </div>
      </SettingsSection>

      <Dialog
        open={rebindAction !== null}
        onClose={closeRebind}
        title={`Rebind "${rebindAction !== null ? ACTION_LABELS[rebindAction] : ''}"`}
        footer={
          <>
            <Button variant="ghost" onClick={closeRebind}>
              Cancel
            </Button>
            <Button onClick={saveRebind} disabled={conflict !== null || candidate === null}>
              Save shortcut
            </Button>
          </>
        }
      >
        <p className="settings-hint">Press the new key combination. Escape cancels.</p>
        <p className="settings-prose">{candidate ?? 'Waiting for keys\u2026'}</p>
        {conflict !== null ? (
          <p className="settings-error-text" role="alert">
            Conflicts with {ACTION_LABELS[conflict]}. Choose a different combination.
          </p>
        ) : null}
      </Dialog>
    </SettingsPage>
  );
}
