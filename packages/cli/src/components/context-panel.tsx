import { Box, Text } from 'ink';
import { formatCost, formatRelativeTime, formatTokens } from '../lib/format.js';
import { type DisplayMessage, useCliStore } from '../state/store.js';

export type ContextPanelProps = {
  width?: number;
};

export function ContextPanel({ width = 28 }: ContextPanelProps) {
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
      <Text color="#eeeeee" bold>
        Context
      </Text>
      <Box marginTop={1} flexDirection="column">
        <ContextSection label="Model">
          <Text color="#999999">{model}</Text>
        </ContextSection>
        <ContextSection label="Provider">
          <Text color="#999999">{providerId}</Text>
        </ContextSection>
        <ContextSection label="Status">
          <Text color={running ? '#ef6f2e' : '#555555'}>
            {running ? '\u25CF running' : '\u25CB idle'}
          </Text>
        </ContextSection>
        <ContextSection label="Tokens">
          <Text>
            <Text color="#999999">{formatTokens(stats.inputTokens)}</Text>
            <Text color="#555555"> in / </Text>
            <Text color="#999999">{formatTokens(stats.outputTokens)}</Text>
            <Text color="#555555"> out</Text>
          </Text>
        </ContextSection>
        <ContextSection label="Cost">
          <Text color="#999999">{formatCost(stats.costUsd)}</Text>
        </ContextSection>
        <ContextSection label="Steps">
          <Text color="#999999">{stats.steps}</Text>
        </ContextSection>
        {toolCount > 0 && (
          <ContextSection label="Tools">
            <Text color="#ef6f2e">{toolCount} active</Text>
          </ContextSection>
        )}
        <Box marginTop={1} flexDirection="column">
          <Text color="#555555">Agent activity</Text>
          <ActivityRow name="orchestrator" status={running ? phase : 'idle'} />
          <ActivityRow name="tool runner" status={toolCount > 0 ? 'active' : 'ready'} />
          <ActivityRow name="background" status={bgCount > 0 ? `${bgCount} running` : 'idle'} />
        </Box>
        {messages.length > 0 && (
          <Box marginTop={1} flexDirection="column">
            <Text color="#555555">Timeline</Text>
            {messages.slice(-4).map((message) => (
              <Text key={message.id}>
                <Text color="#555555">{formatRelativeTime(message.at).padEnd(8)}</Text>
                <Text color="#999999">{messageLabel(message)}</Text>
              </Text>
            ))}
          </Box>
        )}
      </Box>
      <Box marginTop={1}>
        <Text color="#555555" dimColor>
          Ctrl+] close
        </Text>
      </Box>
    </Box>
  );
}

function ActivityRow({ name, status }: { name: string; status: string }) {
  const active = status !== 'idle' && status !== 'ready';
  return (
    <Text>
      <Text color="#555555">{name.padEnd(14)}</Text>
      <Text color={active ? '#ef6f2e' : '#555555'}>{status}</Text>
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
  return (
    <Box>
      <Text color="#555555" dimColor>
        {label.padEnd(10)}
      </Text>
      {children}
    </Box>
  );
}
