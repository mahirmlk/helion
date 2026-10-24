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
  { key: 'f', modifier: 'ctrl', action: 'searchConversation' },
  { key: 'g', modifier: 'ctrl', action: 'showDiff' },
  { key: 'w', modifier: 'ctrl', action: 'switchWorkspace' },
  { key: 'n', modifier: 'ctrl', action: 'cycleModel' },
  { key: 'o', modifier: 'ctrl', action: 'switchModel' },
  { key: 'b', modifier: 'ctrl', action: 'toggleSessions' },
  { key: 'e', modifier: 'ctrl', action: 'toggleExplorer' },
  { key: 't', modifier: 'ctrl', action: 'toggleContext' },
  { key: 't', modifier: 'meta', action: 'toggleThinking' },
  { key: 'l', modifier: 'ctrl', action: 'cycleAutonomy' },
  { key: 'u', modifier: 'ctrl', action: 'clearScreen' },
  { key: 'z', modifier: 'ctrl', action: 'undo' },
  { key: 'c', modifier: 'ctrl', action: 'interrupt' },
  { key: 'd', modifier: 'ctrl', action: 'exit' },
  { key: 'n', modifier: 'ctrl+shift', action: 'newSession' },
  { key: 'tab', modifier: 'shift', action: 'cycleMode' },
  { key: 'left', modifier: 'ctrl+shift', action: 'resizeSessionsSmaller' },
  { key: 'right', modifier: 'ctrl+shift', action: 'resizeSessionsLarger' },
  { key: 'left', modifier: 'meta+shift', action: 'resizeContextSmaller' },
  { key: 'right', modifier: 'meta+shift', action: 'resizeContextLarger' },
  { key: 'left', modifier: 'meta', action: 'previousSession' },
  { key: 'right', modifier: 'meta', action: 'nextSession' },
  { key: 'pageup', modifier: 'none', action: 'scrollPageUp' },
  { key: 'pagedown', modifier: 'none', action: 'scrollPageDown' },
  { key: 'end', modifier: 'none', action: 'scrollToBottom' },
  { key: 'home', modifier: 'none', action: 'scrollToTop' },
  { key: 'up', modifier: 'meta', action: 'scrollMessageUp' },
  { key: 'down', modifier: 'meta', action: 'scrollMessageDown' },
];

const ACTION_LABELS: Record<string, string> = {
  commandPalette: 'Command palette',
  globalSearch: 'Global search',
  searchConversation: 'Search conversation',
  showDiff: 'Show diff',
  switchWorkspace: 'Switch workspace',
  cycleModel: 'Cycle model',
  switchModel: 'Switch model',
  toggleSessions: 'Toggle sessions panel',
  toggleExplorer: 'Toggle explorer panel',
  toggleContext: 'Toggle context panel',
  toggleThinking: 'Toggle thinking blocks',
  cycleAutonomy: 'Cycle autonomy level',
  clearScreen: 'Clear screen',
  newSession: 'New session',
  undo: 'Undo last file change',
  interrupt: 'Interrupt run / exit',
  exit: 'Exit',
  cycleMode: 'Cycle auto/spec mode',
  resizeSessionsSmaller: 'Shrink sessions panel',
  resizeSessionsLarger: 'Grow sessions panel',
  resizeContextSmaller: 'Shrink context panel',
  resizeContextLarger: 'Grow context panel',
  previousSession: 'Previous session',
  nextSession: 'Next session',
  scrollPageUp: 'Scroll messages up',
  scrollPageDown: 'Scroll messages down',
  scrollToTop: 'Jump to first message',
  scrollToBottom: 'Jump to latest message',
  scrollMessageUp: 'Scroll up one message',
  scrollMessageDown: 'Scroll down one message',
};

const KNOWN_ACTIONS: ReadonlySet<string> = new Set(DEFAULT_BINDINGS.map((b) => b.action));

const KEY_LABELS: Record<string, string> = {
  left: '\u2190',
  right: '\u2192',
  up: '\u2191',
  down: '\u2193',
  tab: 'Tab',
  escape: 'Esc',
  pageup: 'PgUp',
  pagedown: 'PgDn',
  home: 'Home',
  end: 'End',
};

export function formatBinding(binding: KeyBinding): string {
  const modifier = binding.modifier ?? 'none';
  const parts: string[] = [];
  if (modifier.includes('ctrl')) parts.push('Ctrl');
  if (modifier.includes('meta') || modifier.includes('alt')) parts.push('Alt');
  if (modifier.includes('shift')) parts.push('Shift');
  const key =
    KEY_LABELS[binding.key] ?? (binding.key.length === 1 ? binding.key.toUpperCase() : binding.key);
  parts.push(key);
  return parts.join('+');
}

export function keybindingsConfigPath(): string {
  return path.join(defaultConfigDir(), 'keybindings.json');
}

export function createKeyBindingRegistry(): KeyBindingRegistry {
  let overrides: KeyBindingOverrides = {};
  let cachedBindings: KeyBinding[] | null = null;
  const warnedCollisions = new Set<string>();

  function buildBindings(): KeyBinding[] {
    if (cachedBindings) return cachedBindings;
    cachedBindings = DEFAULT_BINDINGS.map((base) => {
      const override = overrides[base.action];
      if (!override) return { ...base };
      const parsed = parseOverride(override);
      return { ...base, key: parsed.key, modifier: parsed.modifier };
    });
    return cachedBindings;
  }

  function warnCollisions(): void {
    const seen = new Map<string, string>();
    for (const binding of buildBindings()) {
      const chord = `${binding.modifier ?? 'none'}+${binding.key}`;
      const owner = seen.get(chord);
      if (!owner) {
        seen.set(chord, binding.action);
      } else if (owner !== binding.action && !warnedCollisions.has(chord)) {
        warnedCollisions.add(chord);
        console.warn(
          `[keybindings] ${formatBinding(binding)} is bound to both "${owner}" and "${binding.action}"; only "${owner}" fires`,
        );
      }
    }
  }

  const registry: KeyBindingRegistry = {
    bindings() {
      return buildBindings();
    },

    resolve(input, key) {
      const active = buildBindings();
      const isEscape = key.escape === true;
      const ctrlPressed = key.ctrl ?? false;
      // Ink reports meta=true for bare Escape; Escape chords are modifier-free.
      const metaPressed = (key.meta ?? false) && !isEscape;
      const shiftPressed = key.shift ?? false;
      for (const binding of active) {
        const mods = binding.modifier ?? 'none';
        if (mods.includes('ctrl') !== ctrlPressed) continue;
        const wantsMeta = mods.includes('meta') || mods.includes('alt');
        if (wantsMeta !== metaPressed) continue;
        if (mods.includes('shift') !== shiftPressed) continue;
        if (binding.key === 'left' && key.leftArrow) return binding.action;
        if (binding.key === 'right' && key.rightArrow) return binding.action;
        if (binding.key === 'up' && key.upArrow) return binding.action;
        if (binding.key === 'down' && key.downArrow) return binding.action;
        if (binding.key === 'pageup' && key.pageUp) return binding.action;
        if (binding.key === 'pagedown' && key.pageDown) return binding.action;
        if (binding.key === 'home' && key.home) return binding.action;
        if (binding.key === 'end' && key.end) return binding.action;
        if (binding.key === 'tab' && (key.tab ?? false)) return binding.action;
        if (binding.key === 'escape' && isEscape) return binding.action;
        if (input === binding.key) return binding.action;
      }
      return null;
    },

    override(action, key, modifier = 'none') {
      overrides[action] = modifier === 'none' ? key : `${modifier}+${key}`;
      cachedBindings = null;
      warnCollisions();
    },

    reset() {
      overrides = {};
      cachedBindings = null;
    },

    export() {
      return { ...overrides };
    },
  };

  return registry;
}

const MODIFIER_WORDS = new Set(['ctrl', 'meta', 'alt', 'shift']);

function parseOverride(value: string): { key: string; modifier: Modifier } {
  const parts = value.split('+');
  if (parts.length === 1) return { key: parts[0]!, modifier: 'none' };
  // Consume every leading modifier word so multi-modifier chords from
  // keybindings.json ("ctrl+shift+n") resolve as written.
  let i = 0;
  while (i < parts.length - 1 && MODIFIER_WORDS.has(parts[i]!)) i += 1;
  if (i === 0) return { key: parts.slice(1).join('+'), modifier: 'none' };
  const combo = parts.slice(0, i).join('+');
  // Combos beyond the Modifier union (e.g. ctrl+alt) still work at runtime:
  // resolve()/formatBinding() test the string with includes().
  const modifier = combo as Modifier;
  return { key: parts.slice(i).join('+'), modifier };
}

export async function loadKeyBindings(registry: KeyBindingRegistry): Promise<void> {
  try {
    const raw = await fsp.readFile(keybindingsConfigPath(), 'utf-8');
    const config = JSON.parse(raw) as Record<string, unknown>;
    for (const [action, key] of Object.entries(config)) {
      if (typeof key !== 'string') continue;
      if (!KNOWN_ACTIONS.has(action)) {
        console.warn(`[keybindings] unknown action "${action}" in keybindings.json \u2014 ignored`);
        continue;
      }
      const parsed = parseOverride(key);
      registry.override(action, parsed.key, parsed.modifier);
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

export { ACTION_LABELS, KNOWN_ACTIONS };
