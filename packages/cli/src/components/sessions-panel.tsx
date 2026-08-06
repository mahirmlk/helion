import { Box, Text } from 'ink';
import { useTheme } from '../hooks/use-theme.js';
import { useCliStore } from '../state/store.js';

export type SessionsPanelProps = {
  width?: number;
};

export function SessionsPanel({ width = 28 }: SessionsPanelProps) {
  const sessionId = useCliStore((s) => s.sessionId);
  const model = useCliStore((s) => s.model);
  const stats = useCliStore((s) => s.stats);
  const theme = useTheme();

  return (
    <Box width={width} flexDirection="column" paddingX={1}>
      <Text color={theme.brand('')} bold>
        Workspace
      </Text>
      <Box marginTop={1}>
        <Text color={theme.dim('')} dimColor>
          filter:
        </Text>
        <Text> {'\u2026'}</Text>
      </Box>
      <Box marginTop={1} flexDirection="column">
        <SessionRow id={sessionId} label="current session" model={model} active />
        <SessionRow id="prev_abc123" label="previous" model={model} />
        <SessionRow id="prev_def456" label="archived" model={model} />
      </Box>
      <Box marginTop={1}>
        <Text color={theme.dim('')} dimColor>
          {stats.steps} steps \u00B7 {stats.inputTokens + stats.outputTokens} tokens
        </Text>
      </Box>
    </Box>
  );
}

function SessionRow({
  id,
  label,
  model: _model,
  active = false,
}: {
  id: string;
  label: string;
  model: string;
  active?: boolean;
}) {
  const theme = useTheme();
  return (
    <Box>
      <Text color={active ? theme.accent('') : theme.dim('')} bold={active}>
        {active ? '\u25CF' : '\u25CB'} {label}
      </Text>
      <Text color={theme.dim('')} dimColor>
        {' '}
        {id.slice(0, 12)}
      </Text>
    </Box>
  );
}
