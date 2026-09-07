import { Box, Text } from 'ink';
import { useTheme } from '../hooks/use-theme.js';
import { useCliStore } from '../state/store.js';

export type SessionsPanelProps = {
  width?: number;
  sessions?: readonly { id: string; title: string; updatedAt: number }[];
};

const MAX_LISTED = 6;

export function SessionsPanel({ width = 28, sessions }: SessionsPanelProps) {
  const sessionId = useCliStore((s) => s.sessionId);
  const stats = useCliStore((s) => s.stats);
  const theme = useTheme();

  const others = (sessions ?? []).filter((session) => session.id !== sessionId);

  return (
    <Box width={width} flexDirection="column" paddingX={1}>
      <Text color={theme.brand('')} bold>
        Sessions
      </Text>
      <Box marginTop={1} flexDirection="column">
        <SessionRow id={sessionId} label="current session" active />
        {others.length === 0 ? (
          <Text color={theme.textMuted('')}>No sessions yet — saved automatically</Text>
        ) : (
          others
            .slice(0, MAX_LISTED)
            .map((session) => (
              <SessionRow key={session.id} id={session.id} label={truncate(session.title, 16)} />
            ))
        )}
      </Box>
      <Box marginTop={1}>
        <Text color={theme.textMuted('')} dimColor>
          {`${stats.steps} steps \u00B7 ${stats.inputTokens + stats.outputTokens} tokens`}
        </Text>
      </Box>
    </Box>
  );
}

function SessionRow({
  id,
  label,
  active = false,
}: {
  id: string;
  label: string;
  active?: boolean;
}) {
  const theme = useTheme();
  return (
    <Box>
      <Text color={active ? theme.accent('') : theme.textSecondary('')} bold={active}>
        {active ? '\u25CF' : '\u25CB'} {label}
      </Text>
      <Text color={theme.textMuted('')} dimColor>
        {' '}
        {id.slice(0, 12)}
      </Text>
    </Box>
  );
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}\u2026` : value;
}
