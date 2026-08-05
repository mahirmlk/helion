import { Box, Text, useInput } from 'ink';
import { useCallback, useMemo, useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import { type SearchResult, fuzzyMatch, rankResults } from '../search/fuzzy.js';

type Props = {
  sessions: Array<{ id: string; title: string; updatedAt: number }>;
  commands: Array<{ name: string; description: string }>;
  onSelectSession: (id: string) => void;
  onSelectCommand: (name: string) => void;
  onDismiss: () => void;
};

export function GlobalSearch({
  sessions,
  commands,
  onSelectSession,
  onSelectCommand,
  onDismiss,
}: Props): React.ReactElement {
  const _theme = useTheme();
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

  const TYPE_ICON: Record<string, string> = {
    session: '\u{1F4C4}',
    command: '\u276F',
    file: '\u{1F4C1}',
    prompt: '\u{1F4DD}',
    action: '\u26A1',
  };

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="magenta" paddingX={1} marginY={1}>
      <Box marginBottom={1}>
        <Text color="magenta" bold>
          {'\u256D'} Global Search {'\u256F'}
        </Text>
        <Text color="gray"> — sessions, commands</Text>
      </Box>
      <Box marginBottom={1}>
        <Text color="white">{'\u276F '}</Text>
        <Text color="white">{query}</Text>
        <Text color="magenta">{'\u258C'}</Text>
      </Box>
      {results.length === 0 ? (
        <Text color="gray"> no matches</Text>
      ) : (
        <Box flexDirection="column">
          {results.slice(0, 15).map((r, i) => {
            const selected = i === selectedIdx;
            return (
              <Box key={r.id} paddingLeft={1}>
                <Text color={selected ? 'magenta' : 'gray'}>{selected ? '\u25B8 ' : '  '}</Text>
                <Text color={selected ? 'white' : 'gray'}>
                  {TYPE_ICON[r.type] ?? '?'} {r.label}
                </Text>
                <Text color="gray" dimColor>
                  {' \u2014 '}
                  {r.detail}
                </Text>
              </Box>
            );
          })}
        </Box>
      )}
      <Box marginTop={1}>
        <Text color="gray" dimColor>
          {' '}
          \u2191\u2193 navigate \u00B7 enter select \u00B7 esc dismiss
        </Text>
      </Box>
    </Box>
  );
}

function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}
