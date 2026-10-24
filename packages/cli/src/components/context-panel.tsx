import { Box, Text } from 'ink';
import { getKeyBindingRegistry } from '../hooks/use-keybindings.js';
import { useTheme } from '../hooks/use-theme.js';
import { formatCost, formatRelativeTime, formatTokens, truncate } from '../lib/format.js';
import { formatBinding } from '../lib/keybinding-registry.js';
import { type DisplayMessage, useCliStore } from '../state/store.js';

export type ContextPanelProps = {
  width?: number;
};

/** The latest plan message, with its live step statuses — the plan messages
 *  in the stream are updated in place by `plan_step_status` events. */
function latestPlan(messages: DisplayMessage[]): Extract<DisplayMessage, { kind: 'plan' }> | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.kind === 'plan') return m;
  }
  return null;
}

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
  const plan = useCliStore((s) => latestPlan(s.messages));

  const toolCount = pendingToolCalls.size;

  return (
    <Box width={width} flexDirection="column" paddingX={1}>
      <Text color={theme.textPrimary('')} bold>
        Context
      </Text>
      <Box marginTop={1} flexDirection="column">
        <ContextSection label="Model">
          <Text color={theme.textSecondary('')}>{model}</Text>
        </ContextSection>
        <ContextSection label="Provider">
          <Text color={theme.textSecondary('')}>{providerId}</Text>
        </ContextSection>
        <ContextSection label="Status">
          <Text color={running ? theme.accent('') : theme.textMuted('')}>
            {running ? '\u25CF running' : '\u25CB idle'}
          </Text>
        </ContextSection>
        <ContextSection label="Tokens">
          <Text>
            <Text color={theme.textSecondary('')}>{formatTokens(stats.inputTokens)}</Text>
            <Text color={theme.textMuted('')}> in / </Text>
            <Text color={theme.textSecondary('')}>{formatTokens(stats.outputTokens)}</Text>
            <Text color={theme.textMuted('')}> out</Text>
          </Text>
        </ContextSection>
        <ContextSection label="Cost">
          <Text color={theme.textSecondary('')}>{formatCost(stats.costUsd)}</Text>
        </ContextSection>
        <ContextSection label="Steps">
          <Text color={theme.textSecondary('')}>{stats.steps}</Text>
        </ContextSection>
        {toolCount > 0 && (
          <ContextSection label="Tools">
            <Text color={theme.accent('')}>{toolCount} active</Text>
          </ContextSection>
        )}
        <Box marginTop={1} flexDirection="column">
          <Text color={theme.textMuted('')}>Agent activity</Text>
          <ActivityRow name="orchestrator" status={running ? phase : 'idle'} />
          <ActivityRow name="tool runner" status={toolCount > 0 ? 'active' : 'ready'} />
          <ActivityRow name="background" status={bgCount > 0 ? `${bgCount} running` : 'idle'} />
        </Box>
        {plan && plan.steps.length > 0 && <PlanSection plan={plan} width={width} />}
        {messages.length > 0 && (
          <Box marginTop={1} flexDirection="column">
            <Text color={theme.textMuted('')}>Timeline</Text>
            {messages.slice(-4).map((message) => (
              <Text key={message.id}>
                <Text color={theme.textMuted('')}>{formatRelativeTime(message.at).padEnd(8)}</Text>
                <Text color={theme.textSecondary('')}>{messageLabel(message)}</Text>
              </Text>
            ))}
          </Box>
        )}
      </Box>
      <Box marginTop={1}>
        <Text color={theme.textMuted('')} dimColor>
          {toggleHint()} close
        </Text>
      </Box>
    </Box>
  );
}

function toggleHint(): string {
  const binding = getKeyBindingRegistry()
    .bindings()
    .find((b) => b.action === 'toggleContext');
  return binding ? formatBinding(binding) : 'Ctrl+T';
}

function ActivityRow({ name, status }: { name: string; status: string }) {
  const theme = useTheme();
  const active = status !== 'idle' && status !== 'ready';
  return (
    <Text>
      <Text color={theme.textMuted('')}>{name.padEnd(14)}</Text>
      <Text color={active ? theme.accent('') : theme.textMuted('')}>{status}</Text>
    </Text>
  );
}

function PlanSection({
  plan,
  width,
}: {
  plan: Extract<DisplayMessage, { kind: 'plan' }>;
  width: number;
}): React.ReactElement {
  const theme = useTheme();
  const done = plan.steps.filter((s) => s.status === 'done').length;
  return (
    <Box marginTop={1} flexDirection="column">
      <Text color={theme.textMuted('')}>
        Plan · {done}/{plan.steps.length}
      </Text>
      {plan.steps.map((step) => {
        const status = step.status ?? 'pending';
        return (
          <Text key={step.id}>
            <Text color={stepColor(theme, status)}>{PLAN_MARKS[status]} </Text>
            <Text color={theme.textSecondary('')}>{step.tool}</Text>
            <Text color={theme.textMuted('')}>
              {' '}
              — {truncate(step.rationale, Math.max(10, width - 10))}
            </Text>
          </Text>
        );
      })}
    </Box>
  );
}

type PlanStepStatus = 'pending' | 'running' | 'done' | 'error';

const PLAN_MARKS: Record<PlanStepStatus, string> = {
  pending: '·',
  running: '◐',
  done: '✓',
  error: '✗',
};

function stepColor(theme: ReturnType<typeof useTheme>, status: PlanStepStatus): string {
  switch (status) {
    case 'running':
      return theme.accent('');
    case 'done':
      return theme.success('');
    case 'error':
      return theme.error('');
    default:
      return theme.textMuted('');
  }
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
      <Text color={theme.textMuted('')} dimColor>
        {label.padEnd(10)}
      </Text>
      {children}
    </Box>
  );
}
