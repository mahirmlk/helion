import { Box, Text } from 'ink';

export type AgentStatus = 'idle' | 'running' | 'waiting' | 'complete' | 'failed';

const STATUS_DISPLAY: Record<AgentStatus, { icon: string; color: string; label: string }> = {
  idle: { icon: '\u25CB', color: '#555555', label: 'Idle' },
  running: { icon: '\u25CF', color: '#ef6f2e', label: 'Running' },
  waiting: { icon: '\u231B', color: '#999999', label: 'Waiting' },
  complete: { icon: '\u2713', color: '#999999', label: 'Complete' },
  failed: { icon: '\u2717', color: '#999999', label: 'Failed' },
};

type Props = {
  status: AgentStatus;
  name?: string;
};

export function AgentBadge({ status, name }: Props): React.ReactElement {
  const display = STATUS_DISPLAY[status];
  return (
    <Box flexDirection="row">
      <Text color={display.color}>{display.icon}</Text>
      {name ? <Text color="#999999"> {name}</Text> : null}
      <Text color={display.color}> {display.label}</Text>
    </Box>
  );
}
