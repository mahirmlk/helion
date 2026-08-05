import { type DiffLine, computeUnifiedDiff } from '@helion/ui';
import { Box, Text, useInput } from 'ink';
import { useMemo, useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import { type DiffEntry, useCliStore } from '../state/store.js';

export type DiffViewProps = {
  entry: DiffEntry;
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

export function DiffView({ entry }: DiffViewProps) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState(false);
  const lines = useMemo(
    () => trimContext(computeUnifiedDiff(entry.before, entry.after), CONTEXT),
    [entry],
  );

  useInput((_input, key) => {
    if (key.return) setExpanded((v) => !v);
  });

  return (
    <Box flexDirection="column">
      <Box flexDirection="row">
        <Text color="cyan" bold>
          diff --git {entry.path}
        </Text>
        {lines.length > 200 && (
          <Text>{theme.dim(` · enter to expand (${lines.length} lines)`)}</Text>
        )}
      </Box>
      {lines.length === 0 && <Text>{theme.dim('(no line-level changes)')}</Text>}
      {lines.slice(0, expanded ? lines.length : 200).map((l, i) => (
        <DiffLineRow key={`${l.kind}-${l.oldLine ?? 'x'}-${l.newLine ?? 'x'}-${i}`} line={l} />
      ))}
    </Box>
  );
}

function trimContext(lines: DiffLine[], context: number): DiffLine[] {
  const out: DiffLine[] = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i]!;
    if (cur.kind === 'context') {
      out.push(cur);
      i++;
      continue;
    }
    let j = i;
    while (j < lines.length && lines[j]!.kind !== 'context') j++;
    const start = Math.max(0, i - context);
    const end = Math.min(lines.length, j + context);
    for (let k = start; k < end; k++) {
      out.push(lines[k]!);
    }
    i = j;
    if (i < lines.length) {
      out.push({ kind: 'context', text: '\u22EE' });
    }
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
    <Box borderStyle="round" borderColor="cyan" flexDirection="column" paddingX={1} marginY={1}>
      <Text color="cyan" bold>
        Diffs
      </Text>
      {diffEntries.length === 0 && <Text>{theme.dim('no diffs captured yet')}</Text>}
      {entry && <DiffView entry={entry} />}
      {diffEntries.length > 1 && (
        <Text>
          {theme.dim(`${index + 1}/${diffEntries.length} · j/k navigate · q or esc to close`)}
        </Text>
      )}
      {diffEntries.length <= 1 && <Text>{theme.dim('q or esc to close')}</Text>}
    </Box>
  );
}
