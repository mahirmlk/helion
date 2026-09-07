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

export function useFooterHints(): string[] {
  const showExplorer = useCliStore((s) => s.showExplorer);
  const overlay = useCliStore((s) => s.overlay);
  const bindings = getKeyBindingRegistry().bindings();

  const hint = (action: string): string => {
    const binding = bindings.find((b) => b.action === action);
    const name = ACTION_LABELS[action] ?? action;
    return binding ? `${formatBinding(binding)} ${name}` : name;
  };

  const hints: string[] = [hint('commandPalette'), hint('globalSearch'), hint('switchWorkspace')];
  if (!showExplorer) hints.push(hint('toggleExplorer'));
  if (overlay !== 'none') hints.push('Esc Close');
  return hints;
}
