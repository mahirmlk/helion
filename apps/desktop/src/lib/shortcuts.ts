import { loadString, saveString } from './persist.js';

export type ShortcutAction =
  | 'newSession'
  | 'commandCenter'
  | 'openSettings'
  | 'toggleSidebar'
  | 'toggleUtilityPanel'
  | 'findInChat'
  | 'globalSearch'
  | 'closeTab';

export type ShortcutBinding = Record<ShortcutAction, string>;

export const DEFAULT_SHORTCUTS: ShortcutBinding = {
  newSession: 'Ctrl+N',
  commandCenter: 'Ctrl+K',
  openSettings: 'Ctrl+,',
  toggleSidebar: 'Ctrl+B',
  toggleUtilityPanel: 'Ctrl+J',
  findInChat: 'Ctrl+F',
  globalSearch: 'Ctrl+Shift+F',
  closeTab: 'Ctrl+W',
};

const STORAGE_KEY = 'helion.shortcuts.v1';

export type ParsedCombo = {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
};

export function parseCombo(combo: string): ParsedCombo {
  const parts = combo.split('+').map((p) => p.trim());
  const key = parts[parts.length - 1] ?? '';
  return {
    ctrl: parts.some((p) => p === 'Ctrl' || p === 'Cmd'),
    shift: parts.includes('Shift'),
    alt: parts.includes('Alt'),
    key: key.toLowerCase(),
  };
}

export function loadShortcuts(): ShortcutBinding {
  const raw = loadString(STORAGE_KEY);
  if (raw === null) return { ...DEFAULT_SHORTCUTS };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return { ...DEFAULT_SHORTCUTS };
    const merged = { ...DEFAULT_SHORTCUTS };
    for (const key of Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[]) {
      const value = (parsed as Record<string, unknown>)[key];
      if (typeof value === 'string' && value.length > 0) merged[key] = value;
    }
    return merged;
  } catch {
    return { ...DEFAULT_SHORTCUTS };
  }
}

const listeners = new Set<() => void>();

export function subscribeShortcuts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let snapshotRaw: string | null = null;
let snapshotValue: ShortcutBinding | null = null;

export function getShortcutsSnapshot(): ShortcutBinding {
  const raw = loadString(STORAGE_KEY);
  if (snapshotValue !== null && raw === snapshotRaw) return snapshotValue;
  snapshotValue = loadShortcuts();
  snapshotRaw = raw;
  return snapshotValue;
}

export function saveShortcuts(bindings: ShortcutBinding): void {
  saveString(STORAGE_KEY, JSON.stringify(bindings));
  for (const listener of listeners) listener();
}

let capturing = false;

export function beginShortcutCapture(): void {
  capturing = true;
}

export function endShortcutCapture(): void {
  capturing = false;
}

export function isCapturing(): boolean {
  return capturing;
}

export function matchesEvent(event: KeyboardEvent, combo: string): boolean {
  const parsed = parseCombo(combo);
  const ctrl = event.ctrlKey || event.metaKey;
  if (parsed.ctrl !== ctrl) return false;
  if (parsed.shift !== event.shiftKey) return false;
  if (parsed.alt !== event.altKey) return false;
  return event.key.toLowerCase() === parsed.key;
}

export function detectConflict(
  combo: string,
  bindings: ShortcutBinding,
  exceptAction: ShortcutAction,
): ShortcutAction | null {
  const normalized = combo.trim().toLowerCase();
  for (const action of Object.keys(bindings) as ShortcutAction[]) {
    if (action === exceptAction) continue;
    if (bindings[action].trim().toLowerCase() === normalized) return action;
  }
  return null;
}
