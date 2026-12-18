import { Box, Text, useInput, useStdout } from 'ink';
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

type HelpRow = { id: string; node: React.ReactNode };

/**
 * Help is one paged column (COMMAND_QA C01): every row is reachable at any
 * terminal height instead of overflowing the frame. Typing filters the
 * command list; arrows/PgUp/PgDn scroll; Esc/?/q (empty filter) dismiss.
 */
export function HelpOverlay({ onDismiss }: HelpOverlayProps): React.ReactElement {
  const theme = useTheme();
  const ink = theme.ink;
  const autonomy = useCliStore((s) => s.autonomy);
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const { stdout } = useStdout();
  const termRows = stdout.rows ?? 24;
  const pageSize = Math.max(5, termRows - 6);
  const width = Math.min(Math.max(40, (stdout.columns ?? 80) - 8), 92);

  const shortcuts = registryShortcuts();
  const keyWidth = Math.min(
    22,
    Math.max(...[...BASICS, ...shortcuts].map((s) => s.key.length)) + 2,
  );
  const autonomyBinding = getKeyBindingRegistry()
    .bindings()
    .find((b) => b.action === 'cycleAutonomy');
  const autonomyHint = autonomyBinding
    ? `${formatBinding(autonomyBinding)} to cycle`
    : 'cycleAutonomy is unbound';

  const commandMatches = COMMANDS.filter((c) => {
    const q = query.trim().toLowerCase();
    if (q.length === 0) return true;
    return (
      c.name.includes(q) ||
      c.description.toLowerCase().includes(q) ||
      (c.aliases ?? []).some((a) => a.includes(q))
    );
  });

  const shortcutRow = (s: Shortcut, id: string): HelpRow => ({
    id,
    node: (
      <Box key={id}>
        <Text color={ink.textMuted}> {s.key.padEnd(keyWidth)}</Text>
        <Text color={ink.textSecondary}>{s.action}</Text>
      </Box>
    ),
  });
  const headerRow = (title: string, id: string): HelpRow => ({
    id,
    node: (
      <Text key={id} color={ink.textPrimary} bold>
        {title}
      </Text>
    ),
  });

  const rows: HelpRow[] = [
    headerRow('Basics', 'h-basics'),
    ...BASICS.map((s, i) => shortcutRow(s, `b-${i}`)),
    headerRow('Shortcuts', 'h-shortcuts'),
    ...shortcuts.map((s, i) => shortcutRow(s, `s-${i}`)),
    headerRow('Autonomy Level', 'h-autonomy'),
    ...AUTONOMY_LEVELS.map((l, i) => ({
      id: `a-${i}`,
      node: (
        <Box key={`a-${l.level}`}>
          <Text color={l.level === autonomy ? ink.accent : ink.textMuted}>
            {l.level === autonomy ? '● ' : '○ '}
          </Text>
          <Text color={l.level === autonomy ? ink.textPrimary : ink.textSecondary}>
            {l.level.padEnd(10)}
          </Text>
          <Text color={ink.textMuted}>{l.desc}</Text>
        </Box>
      ),
    })),
    {
      id: 'a-hint',
      node: (
        <Text key="a-hint" color={ink.textMuted}>
          {` ${autonomyHint}`}
        </Text>
      ),
    },
    headerRow('Commands — type to filter', 'h-commands'),
    ...(commandMatches.length === 0
      ? [
          {
            id: 'c-none',
            node: (
              <Text key="c-none" color={ink.textMuted}>
                No matching commands
              </Text>
            ),
          },
        ]
      : commandMatches.map((c) => ({
          id: `c-${c.name}`,
          node: (
            <Box key={`c-${c.name}`}>
              <Text color={ink.textPrimary}>
                {`/${c.name}${c.args ? ` ${c.args}` : ''}`.padEnd(26)}
              </Text>
              <Text color={ink.textSecondary}>{truncateToWidth(c.description, 40)}</Text>
            </Box>
          ),
        }))),
    headerRow('Tips', 'h-tips'),
    {
      id: 't-1',
      node: (
        <Box key="t-1">
          <Text color={ink.textSecondary}>Type </Text>
          <Text color={ink.textPrimary}>/</Text>
          <Text color={ink.textSecondary}> for commands, </Text>
          <Text color={ink.textPrimary}>@</Text>
          <Text color={ink.textSecondary}> for agents</Text>
        </Box>
      ),
    },
    {
      id: 't-2',
      node: (
        <Box key="t-2">
          <Text color={ink.textSecondary}>Press </Text>
          <Text color={ink.textPrimary}>?</Text>
          <Text color={ink.textSecondary}> to toggle this help</Text>
        </Box>
      ),
    },
  ];

  const maxOffset = Math.max(0, rows.length - pageSize);
  const start = Math.min(offset, maxOffset);
  const visible = rows.slice(start, start + pageSize);

  useInput((input, key) => {
    if (key.escape) {
      onDismiss();
      return;
    }
    if (query.length === 0 && (input === '?' || input.toLowerCase() === 'q')) {
      onDismiss();
      return;
    }
    if (key.pageDown) {
      setOffset((o) => Math.min(maxOffset, o + pageSize));
      return;
    }
    if (key.pageUp) {
      setOffset((o) => Math.max(0, o - pageSize));
      return;
    }
    if (key.downArrow) {
      setOffset((o) => Math.min(maxOffset, o + 1));
      return;
    }
    if (key.upArrow) {
      setOffset((o) => Math.max(0, o - 1));
      return;
    }
    if (key.backspace || key.delete) {
      setQuery((q) => q.slice(0, -1));
      setOffset(0);
      return;
    }
    if (input.length === 1 && !key.ctrl && !key.meta) {
      setQuery((q) => q + input);
      setOffset(0);
    }
  });

  return (
    <Box flexDirection="column" paddingX={1} width={width}>
      <Box>
        <Text color={ink.textPrimary} bold>
          Help
        </Text>
        <Text color={ink.textMuted}> shortcuts and commands</Text>
      </Box>
      <Box>
        <Text color={ink.textMuted}>filter: </Text>
        <Text color={ink.textPrimary}>{query}</Text>
        <Text color={ink.accent}>{'█'}</Text>
      </Box>
      <Box flexDirection="column" marginTop={1}>
        {visible.map((row) => row.node)}
      </Box>
      <Text color={ink.textMuted}>
        {`↑↓/PgUp/PgDn scroll · Esc close · ${rows.length === 0 ? 0 : start + 1}–${start + visible.length} of ${rows.length}`}
      </Text>
    </Box>
  );
}
