import { formatRelativeTime } from '@helion/ui';
import { Box, Text, useInput } from 'ink';
import { useCallback, useMemo, useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import { type SearchResult, fuzzyMatch, rankResults } from '../search/fuzzy.js';

type Props = {
  sessions: readonly { id: string; title: string; updatedAt: number }[];
  commands: Array<{ name: string; description: string }>;
  onSelectSession: (id: string) => void;
  onSelectCommand: (name: string) => void;
  onDismiss: () => void;
};

const VISIBLE_RESULTS = 15;

const TYPE_ICON: Record<string, string> = {
  session: '\u{1F4C4}',
  command: '\u276F',
};

export function GlobalSearch({
  sessions,
  commands,
  onSelectSession,
  onSelectCommand,
  onDismiss,
}: Props): React.ReactElement {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);

  const results = useMemo(() => {
    const items: SearchResult[] = [];

    for (const s of sessions) {
      const m = fuzzyMatch(query, s.title);
      if (query === '' || m.match) {
        items.push({
          id: `session:${s.id}`,
          type: 'session',
          label: s.title,
          detail: formatRelativeTime(s.updatedAt),
          score: query ? m.score : 10,
          action: () => onSelectSession(s.id),
        });
      }
    }

    for (const c of commands) {
      const m = fuzzyMatch(query, `/${c.name}`);
      const dm = fuzzyMatch(query, c.description);
      const best = m.score <= dm.score ? m : dm;
      if (query === '' || best.match) {
        items.push({
          id: `cmd:${c.name}`,
          type: 'command',
          label: `/${c.name}`,
          detail: c.description,
          score: query ? best.score : 20,
          action: () => onSelectCommand(c.name),
        });
      }
    }

    return rankResults(items);
  }, [query, sessions, commands, onSelectSession, onSelectCommand]);

  useInput(
    useCallback(
      (inputChar, key) => {
        if (key.escape) {
          onDismiss();
          return;
        }
        if (key.return) {
          const item = results[selectedIdx];
          if (item) item.action();
          return;
        }
        if (key.upArrow) {
          setSelectedIdx((i) => Math.max(0, i - 1));
          return;
        }
        if (key.downArrow) {
          setSelectedIdx((i) => Math.min(results.length - 1, i + 1));
          return;
        }
        if (key.backspace || key.delete) {
          setQuery((q) => q.slice(0, -1));
          setSelectedIdx(0);
          return;
        }
        if (inputChar && !key.ctrl && !key.meta) {
          setQuery((q) => q + inputChar);
          setSelectedIdx(0);
        }
      },
      [results, selectedIdx, onDismiss],
    ),
  );

  const windowStart = Math.max(
    0,
    Math.min(selectedIdx - (VISIBLE_RESULTS - 1), Math.max(0, results.length - VISIBLE_RESULTS)),
  );
  const visibleResults = results.slice(windowStart, windowStart + VISIBLE_RESULTS);

  return (
    <Box flexDirection="column" paddingX={1} marginY={1}>
      <Box marginBottom={1}>
        <Text color={theme.ink.textPrimary} bold>
          {'\u256D'} Global Search {'\u256F'}
        </Text>
        <Text color={theme.ink.textMuted}> {'\u2014'} sessions, commands</Text>
      </Box>
      <Box marginBottom={1}>
        <Text color={theme.ink.textPrimary}>{'\u276F '}</Text>
        <Text color={theme.ink.textPrimary}>{query}</Text>
        <Text color={theme.ink.accent}>{'\u258C'}</Text>
      </Box>
      {results.length === 0 ? (
        <Text color={theme.ink.textMuted}> no matches</Text>
      ) : (
        <Box flexDirection="column">
          {visibleResults.map((r, i) => {
            const selected = windowStart + i === selectedIdx;
            return (
              <Box key={r.id} paddingLeft={1}>
                <Text color={selected ? theme.ink.accent : theme.ink.textMuted}>
                  {selected ? '\u25B8 ' : '  '}
                </Text>
                <Text color={selected ? theme.ink.textPrimary : theme.ink.textSecondary}>
                  {TYPE_ICON[r.type] ?? '?'} {r.label}
                </Text>
                <Text color={theme.ink.textMuted} dimColor>
                  {' '}
                  {'\u2014'} {r.detail}
                </Text>
              </Box>
            );
          })}
        </Box>
      )}
      <Box marginTop={1}>
        <Text color={theme.ink.textMuted} dimColor>
          {' '}
          {'\u2191\u2193 navigate \u00B7 enter select \u00B7 esc dismiss'}
        </Text>
      </Box>
    </Box>
  );
}
