import { Box, Text } from 'ink';
import { useFooterHints } from '../hooks/use-keybindings.js';
import { formatTokens } from '../lib/format.js';
import { useCliStore } from '../state/store.js';

export type StatusBarProps = {
  initialStart?: number;
};

export function StatusBar({ initialStart }: StatusBarProps) {
  const hints = useFooterHints();
  const stats = useCliStore((s) => s.stats);
  const running = useCliStore((s) => s.running);
  const bgCount = useCliStore((s) => s.bgCount);
  const _start = stats.startTime || initialStart || Date.now();

  return (
    <Box paddingX={1} flexDirection="row" justifyContent="space-between">
      <Box>
        <Text color={running ? '#ef6f2e' : '#999999'} bold>
          {stats.steps > 0 ? `${stats.steps} steps` : 'idle'}
        </Text>
        <Text color="#555555"> | </Text>
        <Text>
          <Text color="#999999">{formatTokens(stats.inputTokens + stats.outputTokens)}</Text>
          <Text color="#555555"> Tokens</Text>
        </Text>
        {running && (
          <>
            <Text color="#555555"> | </Text>
            <Text color="#ef6f2e">Running</Text>
          </>
        )}
        {bgCount > 0 && (
          <>
            <Text color="#555555"> | </Text>
            <Text color="#ef6f2e">● {bgCount} bg</Text>
          </>
        )}
      </Box>
      <Box>
        {hints.map((hint, i) => (
          <Text key={hint}>
            {i > 0 && <Text color="#555555"> · </Text>}
            <Text color="#555555">{hint}</Text>
          </Text>
        ))}
      </Box>
    </Box>
  );
}
