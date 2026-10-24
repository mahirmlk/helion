import { formatTokens } from '@helion/ui';
import { Box, Text, useStdout } from 'ink';
import { useFooterHints } from '../hooks/use-keybindings.js';
import { useTheme } from '../hooks/use-theme.js';
import { usePulse } from '../render/hooks.js';
import { useCliStore } from '../state/store.js';

export function Footer(): React.ReactElement {
  const theme = useTheme();
  const stats = useCliStore((s) => s.stats);
  const running = useCliStore((s) => s.running);
  const planMode = useCliStore((s) => s.planMode);
  const model = useCliStore((s) => s.model);
  const queuedCount = useCliStore((s) => s.queuedInputs.length);
  const hints = useFooterHints();
  const totalTokens = stats.inputTokens + stats.outputTokens;
  const active = running || planMode;
  // The pulse only subscribes to the AnimationLoop while a run is active;
  // when idle the dot is static so the loop can shut down.
  const pulse = usePulse(1400, active);
  const statusText = running ? 'running' : planMode ? 'planner active' : 'idle';
  const pulseDot = active ? (PULSE_FRAMES[Math.floor(pulse * PULSE_FRAMES.length)] ?? '●') : '●';
  const statusColor = active ? theme.accent('') : theme.dim('');
  // Drop right-side hints that don't fit instead of wrapping the footer.
  const { stdout } = useStdout();
  const columns = stdout.columns ?? 80;
  let used = model.length + formatTokens(totalTokens).length + statusText.length + 10;
  const visibleHints: string[] = [];
  for (const h of hints) {
    if (used + h.length + 3 > columns) break;
    visibleHints.push(h);
    used += h.length + 3;
  }

  return (
    <Box paddingX={1} flexDirection="row" justifyContent="space-between">
      <Box flexDirection="row">
        <Text color={theme.brand('')}>{model}</Text>
        <Text color={theme.dim('')}> · </Text>
        <Text color={theme.dim('')}>{formatTokens(totalTokens)} Tokens</Text>
        {queuedCount > 0 && <Text color={theme.accent('')}> · {queuedCount} queued</Text>}
        <Text color={theme.dim('')}> · </Text>
        <Text color={statusColor}>
          {pulseDot} {statusText}
        </Text>
      </Box>
      <Box flexDirection="row">
        {visibleHints.map((h, i) => (
          <Text key={h} color={theme.dim('')}>
            {i > 0 ? ' · ' : ''}
            <Text color={theme.accent('')}>{h.split(' ')[0]}</Text>
            {` ${h.split(' ').slice(1).join(' ')}`}
          </Text>
        ))}
      </Box>
    </Box>
  );
}

const PULSE_FRAMES = ['⠁', '⠃', '⠇', '⠏', '⠟', '⠿'];
