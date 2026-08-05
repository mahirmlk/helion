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
    <Box
      borderStyle="single"
      borderColor="gray"
      paddingX={1}
      flexDirection="row"
      justifyContent="space-between"
    >
      <Box>
        <Text color="cyan" bold>
          {stats.steps > 0 ? `${stats.steps} steps` : 'idle'}
        </Text>
        <Text color="gray"> | </Text>
        <Text>
          <Text color="cyan">{formatTokens(stats.inputTokens + stats.outputTokens)}</Text>
          <Text color="gray"> Tokens</Text>
        </Text>
        {running && (
          <>
            <Text color="gray"> | </Text>
            <Text color="yellow">Planner Active</Text>
          </>
        )}
        {bgCount > 0 && (
          <>
            <Text color="gray"> | </Text>
            <Text color="magenta">● {bgCount} bg</Text>
          </>
        )}
      </Box>
      <Box>
        {hints.map((hint, i) => (
          <Text key={hint}>
            {i > 0 && <Text color="gray"> · </Text>}
            <Text color="gray">{hint}</Text>
          </Text>
        ))}
      </Box>
    </Box>
  );
}
