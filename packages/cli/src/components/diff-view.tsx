import { type DiffLine, computeUnifiedDiff } from '@helion/ui';
import { Box, Text, useInput, useStdout } from 'ink';
import { useMemo, useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import { type DiffEntry, useCliStore } from '../state/store.js';

export type DiffViewProps = {
  entry: DiffEntry;
  /** When true, Enter toggles expansion (the interactive overlay passes this). */
  interactive?: boolean;
};

const CONTEXT = 3;

function DiffLineRow({ line }: { line: DiffLine }) {
  const theme = useTheme();
  if (line.kind === 'add') {
    return <Text color="green">+ {line.text}</Text>;
  }
  if (line.kind === 'del') {
    return <Text color="red">- {line.text}</Text>;
  }
  return <Text>{theme.dim(line.kind === 'context' ? `  ${line.text}` : line.text)}</Text>;
}

export function DiffView({ entry, interactive = false }: DiffViewProps) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState(false);
  const { stdout } = useStdout();
  // Default cap follows the terminal height so a huge diff doesn't push the
  // prompt off-screen; Enter expands to the full hunk list.
  const defaultCap = Math.max(10, (stdout.rows ?? 40) - 10);
  const lines = useMemo(
    () => trimContext(computeUnifiedDiff(entry.before, entry.after), CONTEXT),
    [entry],
  );

  useInput(
    (_input, key) => {
      if (key.return) setExpanded((v) => !v);
    },
    { isActive: interactive },
  );

  return (
    <Box flexDirection="column">
      <Box flexDirection="row">
        <Text color="cyan" bold>
          diff --git {entry.path}
        </Text>
        {lines.length > defaultCap && (
          <Text>{theme.dim(` · enter to expand (${lines.length} lines)`)}</Text>
        )}
      </Box>
      {lines.length === 0 && <Text>{theme.dim('(no line-level changes)')}</Text>}
      {lines.slice(0, expanded ? lines.length : defaultCap).map((l, i) => (
        <DiffLineRow key={`${l.kind}-${l.oldLine ?? 'x'}-${l.newLine ?? 'x'}-${i}`} line={l} />
      ))}
    </Box>
  );
}

/**
 * Collapse unchanged regions to `context` lines around each change block.
 * Each context line is emitted at most once (hunk ranges are clamped against
 * the previous hunk), and the '⋯' separator only appears when lines were
 * actually elided between emitted ranges.
 */
function trimContext(lines: DiffLine[], context: number): DiffLine[] {
  if (lines.every((l) => l.kind === 'context')) return lines;

  const out: DiffLine[] = [];
  let lastEnd = 0;
  let i = 0;
  while (i < lines.length) {
    if (lines[i]!.kind === 'context') {
      i++;
      continue;
    }
    let j = i;
    while (j < lines.length && lines[j]!.kind !== 'context') j++;
    const start = Math.max(lastEnd, i - context);
    const end = Math.min(lines.length, j + context);
    let k = j;
    while (k < lines.length && lines[k]!.kind === 'context') k++;
    const nextStart = k < lines.length ? Math.max(0, k - context) : lines.length;
    for (let n = start; n < end; n++) {
      out.push(lines[n]!);
    }
    if (end < nextStart) {
      out.push({ kind: 'context', text: '\u22EE' });
    }
    lastEnd = end;
    i = j;
  }
  return out;
}

export function DiffOverlay({ onDismiss }: { onDismiss: () => void }) {
  const theme = useTheme();
  const diffEntries = useCliStore((s) => s.diffEntries);
  const [index, setIndex] = useState(() => Math.max(0, diffEntries.length - 1));

  useInput((input, key) => {
    if (key.escape) {
      onDismiss();
      return;
    }
    if (input === 'q' || (input === 'c' && key.ctrl)) {
      onDismiss();
      return;
    }
    if (diffEntries.length === 0) return;
    if (key.upArrow || input === 'k') {
      setIndex((v) => (v - 1 + diffEntries.length) % diffEntries.length);
    } else if (key.downArrow || input === 'j') {
      setIndex((v) => (v + 1) % diffEntries.length);
    }
  });

  const entry = diffEntries[index];

  return (
    <Box flexDirection="column" paddingX={1} marginY={1}>
      <Text color="cyan" bold>
        Diffs
      </Text>
      {diffEntries.length === 0 && <Text>{theme.dim('no diffs captured yet')}</Text>}
      {entry && <DiffView entry={entry} interactive />}
      {diffEntries.length > 1 && (
        <Text>
          {theme.dim(`${index + 1}/${diffEntries.length} · j/k navigate · q or esc to close`)}
        </Text>
      )}
      {diffEntries.length <= 1 && <Text>{theme.dim('q or esc to close')}</Text>}
    </Box>
  );
}
