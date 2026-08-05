import { formatTokens } from '@helion/ui';
import { Box, Text } from 'ink';
import { useFooterHints } from '../hooks/use-keybindings.js';
import { useTheme } from '../hooks/use-theme.js';
import { useCliStore } from '../state/store.js';

export function Footer(): React.ReactElement {
  const theme = useTheme();
  const model = useCliStore((s) => s.model);
  const stats = useCliStore((s) => s.stats);
  const running = useCliStore((s) => s.running);
  const planMode = useCliStore((s) => s.planMode);
  const hints = useFooterHints();

  const totalTokens = stats.inputTokens + stats.outputTokens;

  return (
    <Box
      borderStyle="single"
      borderColor={theme.border('')}
      paddingX={1}
      flexDirection="row"
      justifyContent="space-between"
    >
      <Box flexDirection="row">
        <Text color={theme.accent('')}>{model}</Text>
        <Text color={theme.dim('')}> {'\u2502'} </Text>
        <Text color={theme.dim('')}>{formatTokens(totalTokens)} Tokens</Text>
        <Text color={theme.dim('')}> {'\u2502'} </Text>
        <Text color={running ? 'yellow' : planMode ? 'cyan' : 'green'}>
          {running ? '\u26A1 Running' : planMode ? '\u{1F4CB} Planner' : '\u2713 Idle'}
        </Text>
      </Box>
      <Box flexDirection="row">
        {hints.map((h, i) => (
          <Text key={h} color={theme.dim('')}>
            {i > 0 ? ` {'\u2502'} ` : ''}
            {h}
          </Text>
        ))}
      </Box>
    </Box>
  );
}
