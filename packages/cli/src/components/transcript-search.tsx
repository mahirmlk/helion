import { Box, Text, useInput } from 'ink';
import { useMemo, useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import { truncateToWidth } from '../lib/display-cells.js';
import type { DisplayMessage } from '../state/store.js';

export type TranscriptSearchProps = {
  messages: readonly DisplayMessage[];
  onDismiss: () => void;
  onSelect: (match: { index: number; total: number; snippet: string; messageId: string }) => void;
};

/** Plain searchable text for one display message (transcript scope only). */
export function messageSearchText(message: DisplayMessage): string {
  switch (message.kind) {
    case 'user':
    case 'assistant-streaming':
    case 'assistant-complete':
    case 'thinking':
    case 'info':
      return message.text;
    case 'error':
      return message.message;
    case 'tool-call':
      return `${message.name} ${message.output ?? ''}`;
    case 'compaction':
      return message.summary;
    case 'plan':
      return message.text;
  }
}

function snippetFor(text: string, query: string): string {
  const at = text.toLowerCase().indexOf(query.toLowerCase());
  const line =
    at === -1
      ? (text.split('\n').find((l) => l.trim().length > 0) ?? text)
      : (text.slice(Math.max(0, at - 30), at + query.length + 50).split('\n')[0] ?? text);
  return truncateToWidth(line.trim(), 84);
}

export function TranscriptSearch({ messages, onDismiss, onSelect }: TranscriptSearchProps) {
  const theme = useTheme();
  const ink = theme.ink;
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length === 0) return [];
    const out: Array<{ message: DisplayMessage; snippet: string }> = [];
    for (const message of messages) {
      const text = messageSearchText(message);
      if (text.toLowerCase().includes(q))
        out.push({ message, snippet: snippetFor(text, query.trim()) });
    }
    return out;
  }, [messages, query]);

  const selected = matches[Math.min(selectedIdx, Math.max(0, matches.length - 1))];
  const winStart = Math.max(0, Math.min(selectedIdx - 2, Math.max(0, matches.length - 8)));
  const visible = matches.slice(winStart, winStart + 8);

  useInput((input, key) => {
    if (key.escape) {
      onDismiss();
      return;
    }
    if (key.upArrow) {
      setSelectedIdx(
        (idx) => (idx - 1 + Math.max(1, matches.length)) % Math.max(1, matches.length),
      );
      return;
    }
    if (key.downArrow) {
      setSelectedIdx((idx) => (idx + 1) % Math.max(1, matches.length));
      return;
    }
    if (key.return) {
      if (selected) {
        onSelect({
          index: matches.indexOf(selected),
          total: matches.length,
          snippet: selected.snippet,
          messageId: selected.message.id,
        });
      }
      return;
    }
    if (key.backspace || key.delete) {
      setQuery((q) => q.slice(0, -1));
      setSelectedIdx(0);
      return;
    }
    if (input.length === 1 && !key.ctrl && !key.meta) {
      setQuery((q) => q + input);
      setSelectedIdx(0);
    }
  });

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={ink.border}
      paddingX={1}
      paddingY={1}
      width={88}
    >
      <Text color={ink.accent} bold>
        Search conversation
      </Text>
      <Text>
        <Text color={ink.textMuted}>{'> '}</Text>
        <Text color={ink.textPrimary}>{query}</Text>
        <Text color={ink.accent}>{'█'}</Text>
      </Text>
      <Text color={ink.textMuted}>
        {query.trim().length === 0
          ? 'Type to search messages and tool output'
          : matches.length === 0
            ? 'No matches'
            : `Match ${Math.min(selectedIdx + 1, matches.length)} of ${matches.length}`}
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {visible.map((match, i) => {
          const globalIdx = winStart + i;
          const isSelected = globalIdx === selectedIdx;
          return (
            <Text
              key={match.message.id}
              color={isSelected ? ink.accent : ink.textSecondary}
              inverse={isSelected}
            >
              {`${isSelected ? '› ' : '  '}${match.snippet}`}
            </Text>
          );
        })}
      </Box>
      <Text color={ink.textMuted} dimColor>
        ↑↓ next/prev · Enter show match · Esc close
      </Text>
    </Box>
  );
}
