import { type Dirent, readdirSync } from 'node:fs';
import path from 'node:path';
import { Box, Text, useInput, useStdout } from 'ink';
import { useMemo, useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';

type ExplorerEntry = { name: string; fullPath: string; isDirectory: boolean; depth: number };

export type ExplorerPanelProps = { cwd: string; width?: number; interactive?: boolean };

const MAX_ENTRIES = 80;

export function ExplorerPanel({
  cwd,
  width = 28,
  interactive = false,
}: ExplorerPanelProps): React.ReactElement {
  const theme = useTheme();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState(0);
  const entries = useMemo(() => readTree(cwd, expanded), [cwd, expanded]);
  const project = path.basename(cwd) || cwd;
  // Cap rows to the terminal height; the window follows the selection.
  const { stdout } = useStdout();
  const maxVisible = Math.max(8, (stdout.rows ?? 40) - 8);
  const winStart = Math.max(0, Math.min(selected - 2, Math.max(0, entries.length - maxVisible)));
  const visible = entries.slice(winStart, winStart + maxVisible);

  useInput(
    (_input, key) => {
      if (key.upArrow) setSelected((index) => Math.max(0, index - 1));
      if (key.downArrow) setSelected((index) => Math.min(entries.length - 1, index + 1));
      if (key.return) {
        const entry = entries[selected];
        if (entry?.isDirectory) {
          setExpanded((current) => {
            const next = new Set(current);
            if (next.has(entry.fullPath)) next.delete(entry.fullPath);
            else next.add(entry.fullPath);
            return next;
          });
        }
      }
    },
    { isActive: interactive },
  );

  return (
    <Box
      width={width}
      flexDirection="column"
      paddingX={1}
      paddingY={1}
      borderStyle="round"
      borderColor={theme.ink.border}
    >
      <Box justifyContent="space-between">
        <Text color={theme.ink.brand} bold>
          Explorer
        </Text>
        <Text color={theme.ink.dim}>•••</Text>
      </Box>
      <Box marginTop={1}>
        <Text color={theme.ink.accent}>⌄ </Text>
        <Text>{project}</Text>
        <Text color={theme.ink.dim}> ＋ ⟳</Text>
      </Box>
      <Box flexDirection="column" marginTop={1}>
        {entries.length > 0 ? (
          <>
            {winStart > 0 && (
              <Text color={theme.ink.dim} dimColor>
                {'\u22EE'} {winStart} more above
              </Text>
            )}
            {visible.map((entry, index) => (
              <ExplorerRow
                key={entry.fullPath}
                entry={entry}
                selected={winStart + index === selected}
                expanded={expanded.has(entry.fullPath)}
              />
            ))}
            {winStart + visible.length < entries.length && (
              <Text color={theme.ink.dim} dimColor>
                {'\u22EE'} {entries.length - winStart - visible.length} more below
              </Text>
            )}
          </>
        ) : (
          <Text color={theme.ink.dim}>No files found</Text>
        )}
      </Box>
      <Text color={theme.ink.dim} dimColor>
        {interactive
          ? '↑↓ navigate · enter expand · typing returns to input'
          : 'clear the input to browse · Ctrl+E toggles'}
      </Text>
    </Box>
  );
}

function ExplorerRow({
  entry,
  selected,
  expanded,
}: { entry: ExplorerEntry; selected: boolean; expanded: boolean }): React.ReactElement {
  const theme = useTheme();
  const icon = entry.isDirectory ? { glyph: '▰', color: 'yellow' } : fileIcon(entry.name);
  return (
    <Text inverse={selected}>
      {' '.repeat(entry.depth * 2)}
      <Text color={theme.ink.dim}>{entry.isDirectory ? (expanded ? '⌄ ' : '› ') : '  '}</Text>
      <Text color={icon.color}>{icon.glyph} </Text>
      {entry.name}
    </Text>
  );
}

function readTree(root: string, expanded: ReadonlySet<string>): ExplorerEntry[] {
  const result: ExplorerEntry[] = [];
  const visit = (directory: string, depth: number) => {
    if (result.length >= MAX_ENTRIES) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries
      .filter((item) => !item.name.startsWith('.') || item.name === '.env.example')
      .sort((left, right) =>
        left.isDirectory() === right.isDirectory()
          ? left.name.localeCompare(right.name)
          : left.isDirectory()
            ? -1
            : 1,
      )) {
      const fullPath = path.join(directory, entry.name);
      result.push({ name: entry.name, fullPath, isDirectory: entry.isDirectory(), depth });
      if (entry.isDirectory() && expanded.has(fullPath)) visit(fullPath, depth + 1);
      if (result.length >= MAX_ENTRIES) return;
    }
  };
  visit(root, 0);
  return result;
}

function fileIcon(name: string): { glyph: string; color: string } {
  const extension = path.extname(name).toLowerCase();
  if (name === 'package.json' || name === 'package-lock.json') return { glyph: '▣', color: 'red' };
  if (name === 'README.md' || extension === '.md') return { glyph: 'M', color: 'yellow' };
  if (extension === '.ts' || extension === '.tsx') return { glyph: 'TS', color: 'cyan' };
  if (extension === '.js' || extension === '.jsx') return { glyph: 'JS', color: 'yellow' };
  if (extension === '.json' || extension === '.yaml' || extension === '.yml')
    return { glyph: '{}', color: 'yellow' };
  if (extension === '.css' || extension === '.scss') return { glyph: '#', color: 'magenta' };
  if (extension === '.rs') return { glyph: 'R', color: 'red' };
  if (extension === '.png' || extension === '.jpg' || extension === '.svg')
    return { glyph: '▧', color: 'magenta' };
  return { glyph: '·', color: 'gray' };
}
