import { formatTokens } from '@helion/ui';
import { Box, Text, useStdout } from 'ink';
import { useFooterHints } from '../hooks/use-keybindings.js';
import { useTheme } from '../hooks/use-theme.js';
import { displayWidth, truncateToWidth } from '../lib/display-cells.js';
import { usePulse } from '../render/hooks.js';
import { useCliStore } from '../state/store.js';

export function Footer(): React.ReactElement {
  const { ink } = useTheme();
  const stats = useCliStore((s) => s.stats);
  const running = useCliStore((s) => s.running);
  const planMode = useCliStore((s) => s.planMode);
  const model = useCliStore((s) => s.model);
  const queuedCount = useCliStore((s) => s.queuedInputs.length);
  const hints = useFooterHints();
  const totalTokens = stats.inputTokens + stats.outputTokens;
  const pulse = usePulse(1400, running);
  const noModel = !model || model === 'none' || model === 'unknown';
  const status = running ? 'Running' : planMode ? 'Planning' : noModel ? 'Draft' : 'Ready';
  const dot = running ? (PULSE_FRAMES[Math.floor(pulse * PULSE_FRAMES.length)] ?? '●') : '●';
  const { stdout } = useStdout();
  const width = Math.max(1, (stdout.columns ?? 80) - 2);
  const activity = `${dot} ${status}${queuedCount > 0 ? ` · ${queuedCount} queued` : ''}`;
  let available = width - displayWidth(activity);
  const visibleHints: string[] = [];
  function takeHint(hint: string): void {
    const cells = displayWidth(hint) + 3;
    if (cells > available) return;
    visibleHints.push(hint);
    available -= cells;
  }
  if (hints[0]) takeHint(hints[0]);
  const tokens = totalTokens > 0 ? ` · ${formatTokens(totalTokens)} tokens` : '';
  const usage = displayWidth(tokens) <= available ? tokens : '';
  available -= displayWidth(usage);
  const label =
    !noModel && available > 9 ? ` · ${truncateToWidth(model, Math.min(32, available - 3))}` : '';
  available -= displayWidth(label);
  for (const hint of hints.slice(1)) takeHint(hint);

  return (
    <Box paddingX={1} justifyContent="space-between">
      <Text color={ink.textMuted} wrap="truncate-end">
        <Text color={running || planMode ? ink.accent : ink.textSecondary}>
          {truncateToWidth(activity, width)}
        </Text>
        {label}
        {usage}
      </Text>
      <Box>
        {visibleHints.map((hint, i) => {
          const split = hint.indexOf(' ');
          return (
            <Text key={hint} color={ink.textMuted}>
              {i > 0 ? '   ' : ''}
              <Text color={ink.footerAccent}>{hint.slice(0, split)}</Text>
              {hint.slice(split)}
            </Text>
          );
        })}
      </Box>
    </Box>
  );
}

const PULSE_FRAMES = ['⠁', '⠃', '⠇', '⠏', '⠟', '⠿'];
