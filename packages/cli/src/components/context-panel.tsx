import { Box, Text } from 'ink';
import { useTheme } from '../hooks/use-theme.js';
import { formatCost, formatRelativeTime, formatTokens } from '../lib/format.js';
import { type DisplayMessage, useCliStore } from '../state/store.js';

export type ContextPanelProps = {
  width?: number;
};

export function ContextPanel({ width = 28 }: ContextPanelProps) {
  const theme = useTheme();
  const model = useCliStore((s) => s.model);
  const providerId = useCliStore((s) => s.providerId);
  const stats = useCliStore((s) => s.stats);
  const running = useCliStore((s) => s.running);
  const phase = useCliStore((s) => s.phase);
  const bgCount = useCliStore((s) => s.bgCount);
  const messages = useCliStore((s) => s.messages);
  const pendingToolCalls = useCliStore((s) => s.pendingToolCalls);

  const toolCount = pendingToolCalls.size;

  return (
    <Box width={width} flexDirection="column" paddingX={1}>
      <Text color={theme.brand('')} bold>
        Context
      </Text>
      <Box marginTop={1} flexDirection="column">
        <ContextSection label="Model">
          <Text color={theme.accent('')}>{model}</Text>
        </ContextSection>
        <ContextSection label="Provider">
          <Text>{providerId}</Text>
        </ContextSection>
        <ContextSection label="Status">
          <Text color={running ? theme.accent('') : theme.dim('')}>
            {running ? '\u25CF running' : '\u25CB idle'}
          </Text>
        </ContextSection>
        <ContextSection label="Tokens">
          <Text>
            <Text color={theme.accent('')}>{formatTokens(stats.inputTokens)}</Text>
            <Text color={theme.dim('')}> in / </Text>
            <Text color={theme.accent('')}>{formatTokens(stats.outputTokens)}</Text>
            <Text color={theme.dim('')}> out</Text>
          </Text>
        </ContextSection>
        <ContextSection label="Cost">
          <Text color={theme.accent('')}>{formatCost(stats.costUsd)}</Text>
        </ContextSection>
        <ContextSection label="Steps">
          <Text>{stats.steps}</Text>
        </ContextSection>
        {toolCount > 0 && (
          <ContextSection label="Tools">
            <Text color={theme.accent('')}>{toolCount} active</Text>
          </ContextSection>
        )}
        <Box marginTop={1} flexDirection="column">
          <Text color={theme.dim('')}>Agent activity</Text>
          <ActivityRow name="orchestrator" status={running ? phase : 'idle'} />
          <ActivityRow name="tool runner" status={toolCount > 0 ? 'active' : 'ready'} />
          <ActivityRow name="background" status={bgCount > 0 ? `${bgCount} running` : 'idle'} />
        </Box>
        {messages.length > 0 && (
          <Box marginTop={1} flexDirection="column">
            <Text color={theme.dim('')}>Timeline</Text>
            {messages.slice(-4).map((message) => (
              <Text key={message.id}>
                <Text color={theme.dim('')}>{formatRelativeTime(message.at).padEnd(8)}</Text>
                <Text>{messageLabel(message)}</Text>
              </Text>
            ))}
          </Box>
        )}
      </Box>
      <Box marginTop={1}>
        <Text color={theme.dim('')} dimColor>
          Ctrl+] close
        </Text>
      </Box>
    </Box>
  );
}

function ActivityRow({ name, status }: { name: string; status: string }) {
  const theme = useTheme();
  const active = status !== 'idle' && status !== 'ready';
  return (
    <Text>
      <Text color={theme.dim('')}>{name.padEnd(14)}</Text>
      <Text color={active ? theme.accent('') : theme.dim('')}>{status}</Text>
    </Text>
  );
}

function messageLabel(message: DisplayMessage): string {
  switch (message.kind) {
    case 'user':
      return 'prompt';
    case 'assistant-streaming':
      return 'thinking';
    case 'assistant-complete':
      return 'response';
    case 'tool-call':
      return `${message.name} ${message.status}`;
    case 'error':
      return 'error';
    case 'compaction':
      return 'context compacted';
    case 'plan':
      return 'plan proposed';
    case 'info':
      return 'system update';
    case 'thinking':
      return 'thinking';
  }
}

function ContextSection({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <Box>
      <Text color={theme.dim('')} dimColor>
        {label.padEnd(10)}
      </Text>
      {children}
    </Box>
  );
}
