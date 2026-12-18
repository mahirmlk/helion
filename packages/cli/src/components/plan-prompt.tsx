import type { PlanStep } from '@helion/agent-core';
import { Box, Text, useInput } from 'ink';
import { useEffect, useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import { useCliStore } from '../state/store.js';

export type PlanPromptProps = {
  onApprove?: (steps: PlanStep[]) => void;
  onReject?: () => void;
};

export function PlanPrompt({ onApprove, onReject }: PlanPromptProps) {
  const theme = useTheme();
  const pendingPlan = useCliStore((s) => s.pendingPlan);
  const [selected, setSelected] = useState<0 | 1>(0);

  useInput((raw, key) => {
    if (!pendingPlan) return;
    const keyChar = raw.toLowerCase();
    if (keyChar === 'y') return approve();
    if (keyChar === 'n') return reject();
    if (keyChar === 'j' || key.downArrow) setSelected(1);
    if (keyChar === 'k' || key.upArrow) setSelected(0);
    if (key.return || raw === '\r' || raw === '\n') {
      if (selected === 0) return approve();
      return reject();
    }
  });

  useEffect(() => {
    if (!pendingPlan) setSelected(0);
  }, [pendingPlan]);

  if (!pendingPlan) return null;

  const options = [{ label: 'Approve plan' }, { label: 'Reject plan' }];

  return (
    <Box flexDirection="column" paddingX={1} marginY={1}>
      <Text color={theme.ink.accent} bold>
        Plan ready — approve to execute
      </Text>
      <Box marginTop={1} flexDirection="column">
        {pendingPlan.map((step, i) => (
          <Text key={step.id}>
            <Text color={theme.ink.textMuted}>{String(i + 1).padStart(2, ' ')}</Text>{' '}
            <Text color={theme.ink.textPrimary} bold>
              {step.tool}
            </Text>{' '}
            <Text color={theme.ink.textMuted} dimColor>
              {step.rationale}
            </Text>
          </Text>
        ))}
      </Box>
      <Box marginTop={1} flexDirection="column">
        {options.map((opt, i) => (
          <Text key={opt.label}>
            <Text
              {...(i === selected
                ? { color: theme.ink.accent as string }
                : { color: theme.ink.textMuted as string })}
              inverse={i === selected}
            >
              {' '}
              [{i === 0 ? 'y' : 'n'}]{' '}
            </Text>
            {i === selected ? (
              <Text color={theme.ink.textPrimary}> {opt.label}</Text>
            ) : (
              <Text color={theme.ink.textSecondary}> {opt.label}</Text>
            )}
          </Text>
        ))}
      </Box>
      <Box marginTop={1}>
        <Text color={theme.ink.textMuted} dimColor>
          keyboard: y = approve · n = reject · ↑/↓ to select · enter to confirm
        </Text>
      </Box>
    </Box>
  );

  function approve() {
    if (!pendingPlan || pendingPlan.length === 0) return;
    const steps = [...pendingPlan];
    useCliStore.getState().setPendingPlan(null);
    useCliStore.getState().setExecutingPlan(true);
    if (onApprove) onApprove(steps);
  }

  function reject() {
    useCliStore.getState().setPendingPlan(null);
    if (onReject) onReject();
  }
}
