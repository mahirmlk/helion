import { Box, Text } from 'ink';
import { useTheme } from '../hooks/use-theme.js';
import { formatCost, formatTokens } from '../lib/format.js';
import { useCliStore } from '../state/store.js';

export type ContextPanelProps = {
  width?: number;
};

export function ContextPanel({ width = 28 }: ContextPanelProps) {
  const theme = useTheme();
  const model = useCliStore((s) => s.model);
  const providerId = useCliStore((s) => s.providerId);
  const stats = useCliStore((s) => s.stats);
  const running = useCliStore((s) => s.running);
  const pendingToolCalls = useCliStore((s) => s.pendingToolCalls);

  const toolCount = pendingToolCalls.size;

  return (
    <Box width={width} flexDirection="column" borderStyle="single" borderColor="gray" paddingX={1}>
      <Text color="cyan" bold>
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
          <Text color={running ? 'yellow' : 'green'}>
            {running ? '\u25CF running' : '\u25CB idle'}
          </Text>
        </ContextSection>
        <ContextSection label="Tokens">
          <Text>
            <Text color="cyan">{formatTokens(stats.inputTokens)}</Text>
            <Text color="gray"> in / </Text>
            <Text color="green">{formatTokens(stats.outputTokens)}</Text>
            <Text color="gray"> out</Text>
          </Text>
        </ContextSection>
        <ContextSection label="Cost">
          <Text color="yellow">{formatCost(stats.costUsd)}</Text>
        </ContextSection>
        <ContextSection label="Steps">
          <Text>{stats.steps}</Text>
        </ContextSection>
        {toolCount > 0 && (
          <ContextSection label="Tools">
            <Text color="magenta">{toolCount} active</Text>
          </ContextSection>
        )}
      </Box>
      <Box marginTop={1}>
        <Text color="gray" dimColor>
          Ctrl+] close
        </Text>
      </Box>
    </Box>
  );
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
      <Text color="gray" dimColor>
        {label.padEnd(10)}
      </Text>
      {children}
    </Box>
  );
}
