import { Box, Text, useInput } from 'ink';
import { useCliStore } from '../state/store.js';

type Shortcut = { key: string; action: string };

type HelpOverlayProps = {
  onDismiss: () => void;
};

const BASICS: Shortcut[] = [
  { key: 'Type a message', action: 'Chat with the agent' },
  { key: 'Enter', action: 'Send message' },
  { key: 'Tab', action: 'Accept suggestion / autocomplete' },
  { key: 'Up/Down', action: 'Navigate history / suggestions' },
  { key: 'Esc', action: 'Cancel / close overlay' },
];

const SHORTCUTS: Shortcut[] = [
  { key: '/', action: 'Commands menu' },
  { key: '@', action: 'Subagent menu' },
  { key: '?', action: 'Toggle this help' },
  { key: 'Ctrl+P', action: 'Command palette' },
  { key: 'Ctrl+K', action: 'Global search' },
  { key: 'Ctrl+W', action: 'Switch workspace' },
  { key: 'Ctrl+F', action: 'Find in conversation' },
  { key: 'Ctrl+G', action: 'Diff overlay' },
  { key: 'Ctrl+T', action: 'Cycle mode (auto / spec)' },
  { key: 'Ctrl+N', action: 'Cycle model' },
  { key: 'Ctrl+Shift+N', action: 'New session' },
  { key: 'Ctrl+L', action: 'Cycle autonomy' },
  { key: 'Ctrl+O', action: 'Toggle detailed view' },
  { key: 'Ctrl+B / Ctrl+E', action: 'Panels (sessions/explorer)' },
  { key: 'Alt+Up/Down', action: 'Scroll transcript one turn' },
  { key: 'Alt+PgUp/PgDn', action: 'Scroll by user turn' },
];

const AUTONOMY_LEVELS: { level: string; desc: string }[] = [
  { level: 'off', desc: 'You control all actions' },
  { level: 'low', desc: 'Allow file edits and read-only tools' },
  { level: 'medium', desc: 'Allow reversible commands' },
  { level: 'high', desc: 'Allow all actions including irreversible' },
];

function ShortcutRow({ shortcut }: { shortcut: Shortcut }): React.ReactElement {
  return (
    <Box>
      <Text color="#555555">  {shortcut.key.padEnd(22)}</Text>
      <Text color="#999999">{shortcut.action}</Text>
    </Box>
  );
}

export function HelpOverlay({ onDismiss }: HelpOverlayProps): React.ReactElement {
  const autonomy = useCliStore((s) => s.autonomy);

  useInput((input, key) => {
    if (key.escape || input === '?' || input.toLowerCase() === 'q') onDismiss();
  });

  return (
    <Box flexDirection="row" gap={2} paddingX={1}>
      <Box flexDirection="column" width="50%">
        <Section title="Basics">
          {BASICS.map((s) => (
            <ShortcutRow key={s.key} shortcut={s} />
          ))}
        </Section>
        <Section title="Shortcuts" marginTop={1}>
          {SHORTCUTS.map((s) => (
            <ShortcutRow key={s.key} shortcut={s} />
          ))}
        </Section>
      </Box>

      <Box flexDirection="column" width="50%">
        <Section title="Autonomy Level">
          {AUTONOMY_LEVELS.map((l) => (
            <Box key={l.level}>
              <Text color={l.level === autonomy ? '#ef6f2e' : '#555555'}>
                {l.level === autonomy ? '● ' : '○ '}
              </Text>
              <Text color={l.level === autonomy ? '#eeeeee' : '#999999'}>
                {l.level.padEnd(10)}
              </Text>
              <Text color="#555555">{l.desc}</Text>
            </Box>
          ))}
          <Box marginTop={1}>
            <Text color="#555555">  Ctrl+L to cycle</Text>
          </Box>
        </Section>
        <Section title="Tips" marginTop={1}>
          <Box>
            <Text color="#555555">  </Text>
            <Text color="#999999">Type </Text>
            <Text color="#eeeeee">/</Text>
            <Text color="#999999"> for commands, </Text>
            <Text color="#eeeeee">@</Text>
            <Text color="#999999"> for agents</Text>
          </Box>
          <Box>
            <Text color="#555555">  </Text>
            <Text color="#999999">Press </Text>
            <Text color="#eeeeee">?</Text>
            <Text color="#999999"> to toggle this help</Text>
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
  return (
    <Box flexDirection="column" marginTop={marginTop}>
      <Text color="#eeeeee" bold>
        {title}
      </Text>
      <Box marginTop={1} flexDirection="column">
        {children}
      </Box>
    </Box>
  );
}
