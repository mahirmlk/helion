import { Box, Text, useInput } from 'ink';
import { useEffect, useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import { useCliStore } from '../state/store.js';

export type PermissionPromptProps = {
  onResolved?: () => void;
};

export function permissionIndexForShortcut(shortcut: string): 0 | 1 | 2 | 3 | null {
  switch (shortcut.toLowerCase()) {
    case 'y':
      return 0;
    case 's':
      return 1;
    case 'n':
      return 2;
    case 'a':
      return 3;
    default:
      return null;
  }
}

export function PermissionPrompt({ onResolved }: PermissionPromptProps) {
  const theme = useTheme();
  const pending = useCliStore((s) => s.pendingPermission);
  const resolve = useCliStore((s) => s.resolvePermission);
  // Deny (index 2) is the pre-selected choice: a buffered Enter from the
  // previous screen must never approve anything by default.
  const [selected, setSelected] = useState<0 | 1 | 2 | 3>(2);

  useInput((raw, key) => {
    if (!pending) return;
    if (key.escape) return resolveDecision(2);
    const keyChar = raw.toLowerCase();
    const shortcutIndex = permissionIndexForShortcut(keyChar);
    if (shortcutIndex !== null) return resolveDecision(shortcutIndex);
    if (keyChar === 'j' || key.downArrow) setSelected((s) => ((s + 1) % 4) as 0 | 1 | 2 | 3);
    if (keyChar === 'k' || key.upArrow) setSelected((s) => ((s + 3) % 4) as 0 | 1 | 2 | 3);
    if (key.return || raw === '\r' || raw === '\n') return resolveDecision(selected);
  });

  useEffect(() => {
    if (!pending && onResolved) onResolved();
  }, [pending, onResolved]);

  const pendingId = pending?.id;
  useEffect(() => {
    if (pendingId !== undefined) setSelected(2);
  }, [pendingId]);

  if (!pending) return null;

  const options = [
    { key: 'Y', label: 'Allow once', value: 'allow' as const },
    { key: 'S', label: 'Allow for session', value: 'allow_session' as const },
    { key: 'N', label: 'Deny', value: 'deny' as const },
    {
      key: 'A',
      label: 'Always for this exact action in this project',
      value: 'allow_always' as const,
    },
  ];

  return (
    <Box flexDirection="column" paddingX={1} marginY={1}>
      <Text color={theme.ink.accent} bold>
        {'\u26A0'} Permission required
      </Text>
      <Box marginTop={1} flexDirection="column">
        <Text>
          <Text color={theme.ink.textMuted}>Tool: </Text>
          <Text color={theme.ink.textPrimary} bold>
            {pending.tool}
          </Text>
        </Text>
        <Text>
          <Text color={theme.ink.textMuted}>Action: </Text>
          <Text color={theme.ink.textPrimary}>{pending.detail}</Text>
        </Text>
        {pending.cwd && (
          <Text>
            <Text color={theme.ink.textMuted}>Cwd: </Text>
            <Text color={theme.ink.textPrimary}>{pending.cwd}</Text>
          </Text>
        )}
        {pending.workspace && (
          <Text>
            <Text color={theme.ink.textMuted}>Project: </Text>
            <Text color={theme.ink.textPrimary}>{pending.workspace}</Text>
          </Text>
        )}
      </Box>
      {pending.argsJson !== undefined && (
        <Box marginTop={1} flexDirection="column">
          <Text color={theme.ink.textMuted}>Full tool arguments:</Text>
          <Text color={theme.ink.textSecondary}>{pending.argsJson}</Text>
        </Box>
      )}
      <Box marginTop={1} flexDirection="column">
        {options.map((opt, i) => (
          <Text key={opt.key}>
            <Text
              {...(i === selected
                ? { color: theme.ink.accent as string }
                : { color: theme.ink.textMuted as string })}
              inverse={i === selected}
            >
              {' '}
              [{opt.key}]{' '}
            </Text>
            {i === selected ? (
              <Text color={theme.ink.textPrimary}> {opt.label}</Text>
            ) : (
              <Text color={theme.ink.textSecondary}> {opt.label}</Text>
            )}
          </Text>
        ))}
      </Box>
      <Box marginTop={1}>
        <Text color={theme.ink.textMuted} dimColor>
          keyboard: y / n / s / a · j/k or ↑/↓ to select · enter to confirm
        </Text>
      </Box>
    </Box>
  );

  function resolveDecision(idx: number) {
    if (!pending) return;
    const choice = options[idx];
    if (!choice) return;
    resolve(pending.id, choice.value);
  }
}
