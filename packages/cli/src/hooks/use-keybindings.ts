import { type Key, useInput } from 'ink';
import { useCallback } from 'react';
import {
  ACTION_LABELS,
  createKeyBindingRegistry,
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

export { ACTION_LABELS };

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
      });
      if (action) {
        onAction(action);
      }
    },
    [registry, onAction],
  );

  useInput(handler);
}

export function useFooterHints(): string[] {
  const showContext = useCliStore((s) => s.showContext);
  const showExplorer = useCliStore((s) => s.showExplorer);
  const searchMode = useCliStore((s) => s.searchMode);

  const hints: string[] = ['Ctrl+P Commands', 'Ctrl+K Search'];
  if (!showExplorer) hints.push('Ctrl+E Explorer');
  if (!showContext) hints.push('Ctrl+] Context');
  if (searchMode) hints.push('Esc Close');
  return hints;
}
