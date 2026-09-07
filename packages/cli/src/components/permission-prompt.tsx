import { Box, Text, useInput } from 'ink';
import { useEffect, useState } from 'react';
import { useCliStore } from '../state/store.js';

export type PermissionPromptProps = {
  onResolved?: () => void;
};

export function PermissionPrompt({ onResolved }: PermissionPromptProps) {
  const pending = useCliStore((s) => s.pendingPermission);
  const resolve = useCliStore((s) => s.resolvePermission);
  const [selected, setSelected] = useState<0 | 1 | 2 | 3>(0);

  useInput((input) => {
    if (!pending) return;
    const key = input.toLowerCase();
    if (key === 'y') return resolveDecision(0);
    if (key === 'n') return resolveDecision(1);
    if (key === 's') return resolveDecision(2);
    if (key === 'a') return resolveDecision(3);
    if (key === 'j' || input === '\u001b[B') setSelected((s) => ((s + 1) % 4) as 0 | 1 | 2 | 3);
    if (key === 'k' || input === '\u001b[A') setSelected((s) => ((s + 3) % 4) as 0 | 1 | 2 | 3);
    if (input === '\r' || input === '\n') return resolveDecision(selected);
  });

  useEffect(() => {
    if (!pending && onResolved) onResolved();
  }, [pending, onResolved]);

  if (!pending) return null;

  const options = [
    { key: 'Y', label: 'Allow once', value: 'allow' as const },
    { key: 'S', label: 'Allow for session', value: 'allow_session' as const },
    { key: 'A', label: 'Allow all', value: 'allow_always' as const },
    { key: 'N', label: 'Deny', value: 'deny' as const },
  ];

  return (
    <Box flexDirection="column" paddingX={1} marginY={1}>
      <Text color="#ef6f2e" bold>
        {'\u26A0'} Permission required
      </Text>
      <Box marginTop={1} flexDirection="column">
        <Text>
          <Text color="#555555">Tool: </Text>
          <Text color="#eeeeee" bold>
            {pending.tool}
          </Text>
        </Text>
        <Text>
          <Text color="#555555">Action: </Text>
          <Text color="#eeeeee">{pending.detail}</Text>
        </Text>
        {pending.cwd && (
          <Text>
            <Text color="#555555">Cwd: </Text>
            <Text color="#eeeeee">{pending.cwd}</Text>
          </Text>
        )}
      </Box>
      <Box marginTop={1} flexDirection="column">
        {options.map((opt, i) => (
          <Text key={opt.key}>
            <Text
              {...(i === selected ? { color: '#ef6f2e' as const } : { color: '#555555' as const })}
              inverse={i === selected}
            >
              {' '}
              [{opt.key}]{' '}
            </Text>
            {i === selected ? (
              <Text color="#eeeeee"> {opt.label}</Text>
            ) : (
              <Text color="#999999"> {opt.label}</Text>
            )}
          </Text>
        ))}
      </Box>
      <Box marginTop={1}>
        <Text color="#555555" dimColor>
          keyboard: y / n / s / a \u00B7 j/k or \u2191/\u2193 to select \u00B7 enter to confirm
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
