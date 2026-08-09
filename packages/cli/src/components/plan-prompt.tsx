import type { PlanStep } from '@helion/agent-core';
import { Box, Text, useInput } from 'ink';
import { useEffect, useState } from 'react';
import { useCliStore } from '../state/store.js';

export type PlanPromptProps = {
  /** Invoked with the approved steps when the user confirms the plan. */
  onApprove?: (steps: PlanStep[]) => void;
  /** Invoked when the user rejects the plan. */
  onReject?: () => void;
};

export function PlanPrompt({ onApprove, onReject }: PlanPromptProps) {
  const pendingPlan = useCliStore((s) => s.pendingPlan);
  const [selected, setSelected] = useState<0 | 1>(0);

  useInput((input) => {
    if (!pendingPlan) return;
    const key = input.toLowerCase();
    if (key === 'y') return approve();
    if (key === 'n') return reject();
    if (input === '\u001b[B') setSelected(1);
    if (input === '\u001b[A') setSelected(0);
    if (input === '\r' || input === '\n') {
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
      <Text color="magenta" bold>
        Plan ready — approve to execute
      </Text>
      <Box marginTop={1} flexDirection="column">
        {pendingPlan.map((step, i) => (
          <Text key={step.id}>
            <Text color="gray">{String(i + 1).padStart(2, ' ')}.</Text>{' '}
            <Text bold>{step.tool}</Text>{' '}
            <Text color="gray" dimColor>
              {step.rationale}
            </Text>
          </Text>
        ))}
      </Box>
      <Box marginTop={1} flexDirection="column">
        {options.map((opt, i) => (
          <Text key={opt.label}>
            <Text
              {...(i === selected ? { color: 'cyan' as const } : { color: 'gray' as const })}
              inverse={i === selected}
            >
              {' '}
              [{i === 0 ? 'y' : 'n'}]{' '}
            </Text>
            {i === selected ? <Text color="cyan"> {opt.label}</Text> : <Text> {opt.label}</Text>}
          </Text>
        ))}
      </Box>
      <Box marginTop={1}>
        <Text color="gray" dimColor>
          keyboard: y = approve · n = reject · \u2191/\u2193 to select · enter to confirm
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
