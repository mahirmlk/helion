import { Box, Text, useInput } from 'ink';
import { useCallback, useMemo, useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import { type SearchResult, fuzzyMatch, rankResults } from '../search/fuzzy.js';

export type PaletteItem = {
  id: string;
  label: string;
  description: string;
  category: string;
  action: () => void;
};

type Props = {
  items: PaletteItem[];
  onSelect: (item: PaletteItem) => void;
  onDismiss: () => void;
};

export function CommandPalette({ items, onSelect, onDismiss }: Props): React.ReactElement {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);

  const filtered = useMemo(() => {
    if (!query) return items;
    const results: SearchResult[] = items.map((item) => {
      const labelMatch = fuzzyMatch(query, item.label);
      const descMatch = fuzzyMatch(query, item.description);
      const best = labelMatch.score <= descMatch.score ? labelMatch : descMatch;
      return {
        id: item.id,
        type: 'action' as const,
        label: item.label,
        detail: item.description,
        score: best.match ? best.score : Number.POSITIVE_INFINITY,
        action: () => onSelect(item),
      };
    });
    return rankResults(results)
      .map((r) => items.find((i) => i.id === r.id)!)
      .filter(Boolean);
  }, [query, items, onSelect]);

  useInput(
    useCallback(
      (inputChar, key) => {
        if (key.escape) {
          onDismiss();
          return;
        }
        if (key.return) {
          const item = filtered[selectedIdx];
          if (item) onSelect(item);
          return;
        }
        if (key.upArrow) {
          setSelectedIdx((i) => Math.max(0, i - 1));
          return;
        }
        if (key.downArrow) {
          setSelectedIdx((i) => Math.min(filtered.length - 1, i + 1));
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
      [filtered, selectedIdx, onSelect, onDismiss],
    ),
  );

  const categories = useMemo(() => {
    const groups = new Map<string, PaletteItem[]>();
    for (const item of filtered) {
      const list = groups.get(item.category) ?? [];
      list.push(item);
      groups.set(item.category, list);
    }
    return groups;
  }, [filtered]);

  return (
    <Box flexDirection="column" paddingX={1} marginY={1}>
      <Box marginBottom={1}>
        <Text color={theme.textPrimary('')} bold>
          {'\u256D'} Command Palette {'\u256F'}
        </Text>
        <Text color={theme.textMuted('')}> {'\u2014'} type to filter</Text>
      </Box>
      <Box marginBottom={1}>
        <Text color={theme.textPrimary('')}>{'\u276F '}</Text>
        <Text color={theme.textPrimary('')}>{query}</Text>
        <Text color={theme.accent('')}>{'\u258C'}</Text>
      </Box>
      {filtered.length === 0 ? (
        <Text color={theme.textMuted('')}> no matches</Text>
      ) : (
        <Box flexDirection="column">
          {[...categories.entries()].map(([cat, catItems]) => (
            <Box key={cat} flexDirection="column">
              <Text color={theme.textMuted('')} dimColor>
                {' '}
                [{cat}]
              </Text>
              {catItems.map((item) => {
                const globalIdx = filtered.indexOf(item);
                const selected = globalIdx === selectedIdx;
                return (
                  <Box key={item.id} paddingLeft={2}>
                    <Text
                      color={selected ? theme.accent('') : theme.textPrimary('')}
                      bold={selected}
                    >
                      {selected ? '\u25B8 ' : '  '}
                      {item.label}
                    </Text>
                    <Text color={theme.textMuted('')}>
                      {' '}
                      {'\u2014'} {item.description}
                    </Text>
                  </Box>
                );
              })}
            </Box>
          ))}
        </Box>
      )}
      <Box marginTop={1}>
        <Text color={theme.textMuted('')} dimColor>
          {' '}
          {'\u2191\u2193 navigate \u00B7 enter select \u00B7 esc dismiss'}
        </Text>
      </Box>
    </Box>
  );
}
