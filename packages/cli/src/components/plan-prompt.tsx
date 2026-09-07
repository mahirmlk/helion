import type { PlanStep } from '@helion/agent-core';
import { Box, Text, useInput } from 'ink';
import { useEffect, useState } from 'react';
import { useCliStore } from '../state/store.js';

export type PlanPromptProps = {
  onApprove?: (steps: PlanStep[]) => void;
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
      <Text color="#ef6f2e" bold>
        Plan ready \u2014 approve to execute
      </Text>
      <Box marginTop={1} flexDirection="column">
        {pendingPlan.map((step, i) => (
          <Text key={step.id}>
            <Text color="#555555">{String(i + 1).padStart(2, ' ')}.</Text>{' '}
            <Text color="#eeeeee" bold>
              {step.tool}
            </Text>{' '}
            <Text color="#555555" dimColor>
              {step.rationale}
            </Text>
          </Text>
        ))}
      </Box>
      <Box marginTop={1} flexDirection="column">
        {options.map((opt, i) => (
          <Text key={opt.label}>
            <Text
              {...(i === selected ? { color: '#ef6f2e' as const } : { color: '#555555' as const })}
              inverse={i === selected}
            >
              {' '}
              [{i === 0 ? 'y' : 'n'}]{' '}
            </Text>
            {i === selected ? (
              <Text color="#eeeeee"> {opt.label}</Text>
            ) : (
              <Text color="#999999"> {opt.label}</Text>
            )}
          </Text>
        ))}
      </Box>
      <Box marginTop={1}>
        <Text color="#555555" dimColor>
          keyboard: y = approve \u00B7 n = reject \u00B7 \u2191/\u2193 to select \u00B7 enter to
          confirm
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
