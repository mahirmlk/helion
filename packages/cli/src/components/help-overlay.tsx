import { Box, Text, useInput } from 'ink';
import { getKeyBindingRegistry } from '../hooks/use-keybindings.js';
import { useTheme } from '../hooks/use-theme.js';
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
      <Text color={theme.textMuted('')}> {shortcut.key.padEnd(width)}</Text>
      <Text color={theme.textSecondary('')}>{shortcut.action}</Text>
    </Box>
  );
}

export function HelpOverlay({ onDismiss }: HelpOverlayProps): React.ReactElement {
  const theme = useTheme();
  const autonomy = useCliStore((s) => s.autonomy);

  useInput((input, key) => {
    if (key.escape || input === '?' || input.toLowerCase() === 'q') onDismiss();
  });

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
              <Text color={l.level === autonomy ? theme.accent('') : theme.textMuted('')}>
                {l.level === autonomy ? '● ' : '○ '}
              </Text>
              <Text color={l.level === autonomy ? theme.textPrimary('') : theme.textSecondary('')}>
                {l.level.padEnd(10)}
              </Text>
              <Text color={theme.textMuted('')}>{l.desc}</Text>
            </Box>
          ))}
          <Box marginTop={1}>
            <Text color={theme.textMuted('')}> {autonomyHint}</Text>
          </Box>
        </Section>
        <Section title="Tips" marginTop={1}>
          <Box>
            <Text color={theme.textSecondary('')}>Type </Text>
            <Text color={theme.textPrimary('')}>/</Text>
            <Text color={theme.textSecondary('')}> for commands, </Text>
            <Text color={theme.textPrimary('')}>@</Text>
            <Text color={theme.textSecondary('')}> for agents</Text>
          </Box>
          <Box>
            <Text color={theme.textSecondary('')}>Press </Text>
            <Text color={theme.textPrimary('')}>?</Text>
            <Text color={theme.textSecondary('')}> to toggle this help</Text>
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
      <Text color={theme.textPrimary('')} bold>
        {title}
      </Text>
      <Box marginTop={1} flexDirection="column">
        {children}
      </Box>
    </Box>
  );
}
