import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type {
  KeyBinding,
  KeyBindingOverrides,
  KeyBindingRegistry,
  Modifier,
} from './keybindings.js';
import { defaultConfigDir } from './paths.js';

const DEFAULT_BINDINGS: KeyBinding[] = [
  { key: 'p', modifier: 'ctrl', action: 'commandPalette' },
  { key: 'k', modifier: 'ctrl', action: 'globalSearch' },
  { key: 'g', modifier: 'ctrl', action: 'showDiff' },
  { key: 'n', modifier: 'ctrl', action: 'cycleModel' },
  { key: 'b', modifier: 'ctrl', action: 'toggleSessions' },
  { key: 'e', modifier: 'ctrl', action: 'toggleExplorer' },
  { key: 'l', modifier: 'ctrl', action: 'cycleAutonomy' },
  { key: 'm', modifier: 'ctrl', action: 'switchModel' },
  { key: 'f', modifier: 'ctrl', action: 'searchConversation' },
  { key: 'w', modifier: 'ctrl', action: 'switchWorkspace' },
  { key: 'o', modifier: 'ctrl', action: 'toggleDetailedView' },
  { key: 'c', modifier: 'ctrl', action: 'interrupt' },
  { key: 'd', modifier: 'ctrl', action: 'exit' },
  { key: 'z', modifier: 'ctrl', action: 'undo' },
  { key: 'tab', modifier: 'shift', action: 'cycleMode' },
  { key: 'left', modifier: 'ctrl+shift', action: 'resizeSessionsSmaller' },
  { key: 'right', modifier: 'ctrl+shift', action: 'resizeSessionsLarger' },
  { key: 'left', modifier: 'meta+shift', action: 'resizeContextSmaller' },
  { key: 'right', modifier: 'meta+shift', action: 'resizeContextLarger' },
  { key: 'p', modifier: 'meta', action: 'previousSession' },
  { key: 'n', modifier: 'meta', action: 'nextSession' },
];

const ACTION_LABELS: Record<string, string> = {
  commandPalette: 'Ctrl+P Command Palette',
  globalSearch: 'Ctrl+K Global Search',
  showDiff: 'Ctrl+G Show Diff',
  cycleModel: 'Ctrl+N Cycle Model',
  toggleSessions: 'Ctrl+B Toggle Sessions',
  toggleExplorer: 'Ctrl+E Toggle Explorer',
  cycleAutonomy: 'Ctrl+L Cycle Autonomy',
  switchModel: 'Ctrl+M Switch Model',
  searchConversation: 'Ctrl+F Search Conversation',
  switchWorkspace: 'Ctrl+W Switch Workspace',
  toggleDetailedView: 'Ctrl+O Toggle Detailed View',
  interrupt: 'Ctrl+C Interrupt',
  exit: 'Ctrl+D Exit',
  undo: 'Ctrl+Z Undo',
  cycleMode: 'Shift+Tab Cycle Mode',
  resizeSessionsSmaller: 'Ctrl+Shift+\u2190 Shrink Sessions',
  resizeSessionsLarger: 'Ctrl+Shift+\u2192 Grow Sessions',
  resizeContextSmaller: 'Alt+Shift+\u2190 Shrink Context',
  resizeContextLarger: 'Alt+Shift+\u2192 Grow Context',
  previousSession: 'Alt+\u2190 Previous Session',
  nextSession: 'Alt+\u2192 Next Session',
};

export function keybindingsConfigPath(): string {
  return path.join(defaultConfigDir(), 'keybindings.json');
}

export function createKeyBindingRegistry(): KeyBindingRegistry {
  let overrides: KeyBindingOverrides = {};

  function buildBindings(): KeyBinding[] {
    const result: KeyBinding[] = [];
    for (const base of DEFAULT_BINDINGS) {
      const override = overrides[base.action];
      if (override) {
        const parsed = parseOverride(override);
        result.push({ ...base, key: parsed.key, modifier: parsed.modifier });
      } else {
        result.push({ ...base });
      }
    }
    return result;
  }

  const registry: KeyBindingRegistry = {
    bindings() {
      return buildBindings();
    },

    resolve(input, key) {
      const active = buildBindings();
      for (const binding of active) {
        const mods = binding.modifier ?? 'none';
        const wantsCtrl = mods.includes('ctrl');
        const wantsMeta = mods.includes('meta') || mods.includes('alt');
        const wantsShift = mods.includes('shift');
        if (wantsCtrl !== (key.ctrl ?? false)) continue;
        if (wantsMeta !== (key.meta ?? false)) continue;
        if (wantsShift !== (key.shift ?? false)) continue;
        if (binding.key === 'left' && key.leftArrow) return binding.action;
        if (binding.key === 'right' && key.rightArrow) return binding.action;
        if (binding.key === 'up' && key.upArrow) return binding.action;
        if (binding.key === 'down' && key.downArrow) return binding.action;
        if (input === binding.key) return binding.action;
      }
      return null;
    },

    override(action, key, modifier = 'none') {
      overrides[action] = modifier === 'none' ? key : `${modifier}+${key}`;
    },

    reset() {
      overrides = {};
    },

    export() {
      return { ...overrides };
    },
  };

  return registry;
}

function parseOverride(value: string): { key: string; modifier: Modifier } {
  const parts = value.split('+');
  if (parts.length === 1) return { key: parts[0]!, modifier: 'none' };
  const modifier = parts[0] as Modifier;
  const key = parts.slice(1).join('+');
  return { key, modifier };
}

export async function loadKeyBindings(registry: KeyBindingRegistry): Promise<void> {
  try {
    const raw = await fsp.readFile(keybindingsConfigPath(), 'utf-8');
    const config = JSON.parse(raw) as Record<string, string>;
    for (const [action, key] of Object.entries(config)) {
      if (typeof key === 'string') {
        const parsed = parseOverride(key);
        registry.override(action, parsed.key, parsed.modifier);
      }
    }
  } catch {
    // missing or corrupt config; use defaults
  }
}

export async function saveKeyBindings(registry: KeyBindingRegistry): Promise<void> {
  const overrides = registry.export();
  if (Object.keys(overrides).length === 0) return;
  const dir = path.dirname(keybindingsConfigPath());
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(keybindingsConfigPath(), JSON.stringify(overrides, null, 2), 'utf-8');
}

export { ACTION_LABELS };
