import { Box, Text } from 'ink';
import { useCliStore } from '../state/store.js';

export type SessionsPanelProps = {
  width?: number;
};

export function SessionsPanel({ width = 28 }: SessionsPanelProps) {
  const sessionId = useCliStore((s) => s.sessionId);
  const model = useCliStore((s) => s.model);
  const stats = useCliStore((s) => s.stats);

  return (
    <Box width={width} flexDirection="column" borderStyle="single" borderColor="gray" paddingX={1}>
      <Text color="cyan" bold>
        Sessions
      </Text>
      <Box marginTop={1}>
        <Text color="gray" dimColor>
          filter:
        </Text>
        <Text> {'\u2026'}</Text>
      </Box>
      <Box marginTop={1} flexDirection="column">
        <SessionRow id={sessionId} label="current" model={model} active />
        <SessionRow id="prev_abc123" label="previous" model={model} />
        <SessionRow id="prev_def456" label="archived" model={model} />
      </Box>
      <Box marginTop={1}>
        <Text color="gray" dimColor>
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
  return (
    <Box>
      <Text color={active ? 'cyan' : 'gray'} bold={active}>
        {active ? '\u25CF' : '\u25CB'} {label}
      </Text>
      <Text color="gray" dimColor>
        {' '}
        {id.slice(0, 12)}
      </Text>
    </Box>
  );
}
