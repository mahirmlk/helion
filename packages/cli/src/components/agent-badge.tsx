import { Box, Text } from 'ink';

export type AgentStatus = 'idle' | 'running' | 'waiting' | 'complete' | 'failed';

const STATUS_DISPLAY: Record<AgentStatus, { icon: string; color: string; label: string }> = {
  idle: { icon: '\u25CB', color: 'gray', label: 'Idle' },
  running: { icon: '\u26A1', color: 'yellow', label: 'Running' },
  waiting: { icon: '\u231B', color: 'yellow', label: 'Waiting' },
  complete: { icon: '\u2713', color: 'green', label: 'Complete' },
  failed: { icon: '\u2717', color: 'red', label: 'Failed' },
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
      {name ? <Text color="gray"> {name}</Text> : null}
      <Text color={display.color}> {display.label}</Text>
    </Box>
  );
}
