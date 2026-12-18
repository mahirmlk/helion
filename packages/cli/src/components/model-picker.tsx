import { Box, Text, useInput } from 'ink';
import { useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import type { ModelCycleEntry } from '../state/store.js';

export type ModelPickerProps = {
  entries: readonly ModelCycleEntry[];
  current: ModelCycleEntry;
  onSelect: (entry: ModelCycleEntry) => void;
  onDismiss: () => void;
};

/** Ctrl+O model picker: configured slots by (provider, model), live marked. */
export function ModelPicker({ entries, current, onSelect, onDismiss }: ModelPickerProps) {
  const theme = useTheme();
  const ink = theme.ink;
  const liveIdx = Math.max(
    0,
    entries.findIndex((e) => e.model === current.model && e.providerId === current.providerId),
  );
  const [selectedIdx, setSelectedIdx] = useState(liveIdx);

  useInput((_, key) => {
    if (key.escape) {
      onDismiss();
      return;
    }
    if (entries.length === 0) return;
    if (key.upArrow) {
      setSelectedIdx((idx) => (idx - 1 + entries.length) % entries.length);
      return;
    }
    if (key.downArrow) {
      setSelectedIdx((idx) => (idx + 1) % entries.length);
      return;
    }
    if (key.return) {
      const entry = entries[Math.min(selectedIdx, entries.length - 1)];
      if (entry) onSelect(entry);
    }
  });

  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      borderColor={ink.border}
      paddingX={1}
      paddingY={1}
      width={64}
    >
      <Text color={ink.accent} bold>
        Switch model
      </Text>
      {entries.length === 0 ? (
        <Text color={ink.textMuted}>No configured models — /models shows configuration.</Text>
      ) : (
        <Box flexDirection="column" marginTop={1}>
          {entries.map((entry, i) => {
            const live = entry.model === current.model && entry.providerId === current.providerId;
            const isSelected = i === selectedIdx;
            return (
              <Text
                key={`${entry.providerId}:${entry.model}`}
                color={isSelected ? ink.accent : ink.textSecondary}
                inverse={isSelected}
              >
                {`${live ? '* ' : '  '}${entry.model} (${entry.providerId})`}
              </Text>
            );
          })}
        </Box>
      )}
      <Text color={ink.textMuted} dimColor>
        ↑↓ move · Enter switch · Esc cancel
      </Text>
    </Box>
  );
}
