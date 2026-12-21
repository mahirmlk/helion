import { type Key, useInput } from 'ink';
import { useCallback } from 'react';
import {
  ACTION_LABELS,
  createKeyBindingRegistry,
  formatBinding,
  loadKeyBindings,
} from '../lib/keybinding-registry.js';
import type { KeyBindingRegistry } from '../lib/keybindings.js';
import { useCliStore } from '../state/store.js';

let sharedRegistry: KeyBindingRegistry | null = null;

export function getKeyBindingRegistry(): KeyBindingRegistry {
  if (!sharedRegistry) {
    sharedRegistry = createKeyBindingRegistry();
  }
  return sharedRegistry;
}

export async function initKeyBindings(): Promise<void> {
  await loadKeyBindings(getKeyBindingRegistry());
}

export { ACTION_LABELS, formatBinding };

type ActionHandler = (action: string) => void;

export function useKeyBindings(onAction: ActionHandler) {
  const registry = getKeyBindingRegistry();

  const handler = useCallback(
    (input: string, key: Key) => {
      if (key.return) return;
      const action = registry.resolve(input, {
        ctrl: key.ctrl,
        meta: key.meta,
        shift: key.shift,
        leftArrow: key.leftArrow,
        rightArrow: key.rightArrow,
        upArrow: key.upArrow,
        downArrow: key.downArrow,
        tab: key.tab,
        escape: key.escape,
      });
      if (action) {
        onAction(action);
      }
    },
    [registry, onAction],
  );

  useInput(handler);
}

export function shortcutHint(action: string, label: string): string {
  const binding = getKeyBindingRegistry()
    .bindings()
    .find((b) => b.action === action);
  return binding ? `${formatBinding(binding)} ${label}` : '';
}

export function useFooterHints(): string[] {
  const overlay = useCliStore((s) => s.overlay);
  const running = useCliStore((s) => s.running);
  if (overlay !== 'none') return ['Esc Close'];
  return [
    running ? shortcutHint('interrupt', 'Stop') : '',
    shortcutHint('commandPalette', 'Commands'),
    shortcutHint('globalSearch', 'Search'),
    shortcutHint('switchWorkspace', 'Layouts'),
    shortcutHint('toggleExplorer', 'Files'),
  ].filter(Boolean);
}
