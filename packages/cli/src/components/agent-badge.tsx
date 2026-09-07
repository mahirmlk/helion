import { Box, Text } from 'ink';
import { useTheme } from '../hooks/use-theme.js';

export type AgentStatus = 'idle' | 'running' | 'waiting' | 'complete' | 'failed';

const STATUS_ICON: Record<AgentStatus, string> = {
  idle: '\u25CB',
  running: '\u25CF',
  waiting: '\u231B',
  complete: '\u2713',
  failed: '\u2717',
};

const STATUS_LABEL: Record<AgentStatus, string> = {
  idle: 'Idle',
  running: 'Running',
  waiting: 'Waiting',
  complete: 'Complete',
  failed: 'Failed',
};

type Props = {
  status: AgentStatus;
  name?: string;
};

export function AgentBadge({ status, name }: Props): React.ReactElement {
  const theme = useTheme();
  const statusColor: Record<AgentStatus, (s: string) => string> = {
    idle: theme.textMuted,
    running: theme.accent,
    waiting: theme.warn,
    complete: theme.success,
    failed: theme.error,
  };
  const color = statusColor[status]('');
  return (
    <Box flexDirection="row">
      <Text color={color}>{STATUS_ICON[status]}</Text>
      {name ? <Text color={theme.textSecondary('')}> {name}</Text> : null}
      <Text color={color}> {STATUS_LABEL[status]}</Text>
    </Box>
  );
}
