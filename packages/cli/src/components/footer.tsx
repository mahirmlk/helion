import { formatTokens } from '@helion/ui';
import { Box, Text } from 'ink';
import { useFooterHints } from '../hooks/use-keybindings.js';
import { useTheme } from '../hooks/use-theme.js';
import { useCliStore } from '../state/store.js';

export function Footer(): React.ReactElement {
  const theme = useTheme();
  const stats = useCliStore((s) => s.stats);
  const running = useCliStore((s) => s.running);
  const planMode = useCliStore((s) => s.planMode);
  const model = useCliStore((s) => s.model);
  const hints = useFooterHints();

  const totalTokens = stats.inputTokens + stats.outputTokens;

  return (
    <Box paddingX={1} flexDirection="row" justifyContent="space-between">
      <Box flexDirection="row">
        <Text color={theme.brand('')}>{model}</Text>
        <Text color={theme.dim('')}> · </Text>
        <Text color={theme.dim('')}>{formatTokens(totalTokens)} Tokens</Text>
        <Text color={theme.dim('')}> · </Text>
        <Text color={running || planMode ? theme.accent('') : theme.dim('')}>
          {running ? 'running' : planMode ? 'planner active' : 'idle'}
        </Text>
      </Box>
      <Box flexDirection="row">
        {hints.map((h, i) => (
          <Text key={h} color={theme.dim('')}>
            {i > 0 ? ' · ' : ''}
            <Text color={theme.accent('')}>{h.split(' ')[0]}</Text>
            {` ${h.split(' ').slice(1).join(' ')}`}
          </Text>
        ))}
      </Box>
    </Box>
  );
}
