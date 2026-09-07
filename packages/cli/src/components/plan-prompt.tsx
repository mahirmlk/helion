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
      <Text color="#ef6f2e" bold>
        Plan ready — approve to execute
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
