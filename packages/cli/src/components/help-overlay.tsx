import { Box, Text, useInput } from 'ink';
import { useState } from 'react';
import { COMMANDS } from '../commands/slash.js';
import { getKeyBindingRegistry } from '../hooks/use-keybindings.js';
import { useTheme } from '../hooks/use-theme.js';
import { truncateToWidth } from '../lib/display-cells.js';
import { ACTION_LABELS, formatBinding } from '../lib/keybinding-registry.js';
import { useCliStore } from '../state/store.js';

type Shortcut = { key: string; action: string };

type HelpOverlayProps = {
  onDismiss: () => void;
};

const DISMISS_ROW: Shortcut = { key: '? / Esc / q', action: 'Toggle / dismiss this help' };

const BASICS: Shortcut[] = [
  { key: 'Type a message', action: 'Chat with the agent' },
  { key: 'Enter', action: 'Send message' },
  { key: 'Tab', action: 'Accept suggestion / autocomplete' },
  { key: 'Up/Down', action: 'Navigate history / suggestions' },
  { key: 'Esc', action: 'Interrupt run / peel back a queued prompt' },
  { key: '@file', action: 'Attach a file to the prompt' },
  { key: 'While running', action: 'Prompts are queued and sent when the turn ends' },
  { key: 'Esc', action: 'Cancel / close overlay' },
  DISMISS_ROW,
];

const AUTONOMY_LEVELS: { level: string; desc: string }[] = [
  { level: 'off', desc: 'You control all actions' },
  { level: 'low', desc: 'Allow file edits and read-only tools' },
  { level: 'medium', desc: 'Allow reversible commands' },
  { level: 'high', desc: 'Allow all actions including irreversible' },
];

function registryShortcuts(): Shortcut[] {
  const bindings = getKeyBindingRegistry().bindings();
  return bindings.map((binding) => ({
    key: formatBinding(binding),
    action: ACTION_LABELS[binding.action] ?? binding.action,
  }));
}

function ShortcutRow({
  shortcut,
  width,
}: { shortcut: Shortcut; width: number }): React.ReactElement {
  const theme = useTheme();
  return (
    <Box>
      <Text color={theme.ink.textMuted}> {shortcut.key.padEnd(width)}</Text>
      <Text color={theme.ink.textSecondary}>{shortcut.action}</Text>
    </Box>
  );
}

export function HelpOverlay({ onDismiss }: HelpOverlayProps): React.ReactElement {
  const theme = useTheme();
  const autonomy = useCliStore((s) => s.autonomy);
  const [query, setQuery] = useState('');

  useInput((input, key) => {
    if (key.escape) {
      onDismiss();
      return;
    }
    // With an empty filter, ?/q dismiss as before; otherwise they type.
    if (query.length === 0 && (input === '?' || input.toLowerCase() === 'q')) {
      onDismiss();
      return;
    }
    if (key.backspace || key.delete) {
      setQuery((q) => q.slice(0, -1));
      return;
    }
    if (input.length === 1 && !key.ctrl && !key.meta) setQuery((q) => q + input);
  });

  const commandMatches = COMMANDS.filter((c) => {
    const q = query.trim().toLowerCase();
    if (q.length === 0) return true;
    return (
      c.name.includes(q) ||
      c.description.toLowerCase().includes(q) ||
      (c.aliases ?? []).some((a) => a.includes(q))
    );
  }).slice(0, query.trim().length > 0 ? 12 : 6);

  const shortcuts = registryShortcuts();
  const keyWidth = Math.min(
    22,
    Math.max(...[...BASICS, ...shortcuts].map((s) => s.key.length)) + 2,
  );
  const mid = Math.ceil(shortcuts.length / 2);
  const leftShortcuts = shortcuts.slice(0, mid);
  const rightShortcuts = shortcuts.slice(mid);
  const autonomyBinding = getKeyBindingRegistry()
    .bindings()
    .find((b) => b.action === 'cycleAutonomy');
  const autonomyHint = autonomyBinding
    ? `${formatBinding(autonomyBinding)} to cycle`
    : 'cycleAutonomy is unbound';

  return (
    <Box flexDirection="row" gap={2} paddingX={1}>
      <Box flexDirection="column" width="50%">
        <Section title="Basics">
          {BASICS.map((s) => (
            <ShortcutRow key={`${s.key}-${s.action}`} shortcut={s} width={keyWidth} />
          ))}
        </Section>
        <Section title="Shortcuts" marginTop={1}>
          {leftShortcuts.map((s) => (
            <ShortcutRow key={s.key} shortcut={s} width={keyWidth} />
          ))}
        </Section>
        <Section title="Commands — type to filter" marginTop={1}>
          <Box>
            <Text color={theme.ink.textMuted}>filter: </Text>
            <Text color={theme.ink.textPrimary}>{query}</Text>
            <Text color={theme.ink.accent}>{'█'}</Text>
          </Box>
          {commandMatches.map((c) => (
            <Box key={c.name}>
              <Text color={theme.ink.textPrimary}>
                {`/${c.name}${c.args ? ` ${c.args}` : ''}`.padEnd(26)}
              </Text>
              <Text color={theme.ink.textSecondary}>{truncateToWidth(c.description, 40)}</Text>
            </Box>
          ))}
          {commandMatches.length === 0 && (
            <Text color={theme.ink.textMuted}>No matching commands</Text>
          )}
        </Section>
      </Box>

      <Box flexDirection="column" width="50%">
        <Section title="Shortcuts (cont.)">
          {rightShortcuts.map((s) => (
            <ShortcutRow key={s.key} shortcut={s} width={keyWidth} />
          ))}
        </Section>
        <Section title="Autonomy Level" marginTop={1}>
          {AUTONOMY_LEVELS.map((l) => (
            <Box key={l.level}>
              <Text color={l.level === autonomy ? theme.ink.accent : theme.ink.textMuted}>
                {l.level === autonomy ? '● ' : '○ '}
              </Text>
              <Text color={l.level === autonomy ? theme.ink.textPrimary : theme.ink.textSecondary}>
                {l.level.padEnd(10)}
              </Text>
              <Text color={theme.ink.textMuted}>{l.desc}</Text>
            </Box>
          ))}
          <Box marginTop={1}>
            <Text color={theme.ink.textMuted}> {autonomyHint}</Text>
          </Box>
        </Section>
        <Section title="Tips" marginTop={1}>
          <Box>
            <Text color={theme.ink.textSecondary}>Type </Text>
            <Text color={theme.ink.textPrimary}>/</Text>
            <Text color={theme.ink.textSecondary}> for commands, </Text>
            <Text color={theme.ink.textPrimary}>@</Text>
            <Text color={theme.ink.textSecondary}> for agents</Text>
          </Box>
          <Box>
            <Text color={theme.ink.textSecondary}>Press </Text>
            <Text color={theme.ink.textPrimary}>?</Text>
            <Text color={theme.ink.textSecondary}> to toggle this help</Text>
          </Box>
        </Section>
      </Box>
    </Box>
  );
}

function Section({
  title,
  children,
  marginTop = 0,
}: {
  title: string;
  children: React.ReactNode;
  marginTop?: number;
}): React.ReactElement {
  const theme = useTheme();
  return (
    <Box flexDirection="column" marginTop={marginTop}>
      <Text color={theme.ink.textPrimary} bold>
        {title}
      </Text>
      <Box marginTop={1} flexDirection="column">
        {children}
      </Box>
    </Box>
  );
}
