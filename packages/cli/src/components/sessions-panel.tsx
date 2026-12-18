import { truncate } from '@helion/ui';
import { Box, Text, useInput, useStdout } from 'ink';
import { useMemo, useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import { useCliStore } from '../state/store.js';

export type SessionsPanelSession = {
  id: string;
  title: string;
  updatedAt: number;
  pinned?: boolean | undefined;
};

export type SessionsPanelProps = {
  width?: number;
  sessions?: readonly SessionsPanelSession[];
  /** True when the last list read failed: shown distinctly from empty. */
  sessionsError?: boolean;
  /** Panel owns ↑/↓/Enter/p/d while the composer is empty (ChatApp gates). */
  focused?: boolean;
  onResume?: (id: string) => void;
  onTogglePin?: (id: string, pinned: boolean) => void;
  onDelete?: (id: string) => void;
};

export function SessionsPanel({
  width = 28,
  sessions,
  sessionsError = false,
  focused = false,
  onResume,
  onTogglePin,
  onDelete,
}: SessionsPanelProps) {
  const sessionId = useCliStore((s) => s.sessionId);
  const stats = useCliStore((s) => s.stats);
  const theme = useTheme();
  const { stdout } = useStdout();
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const rows = useMemo(() => {
    const all = sessions ?? [];
    const others = all.filter((session) => session.id !== sessionId);
    const current: SessionsPanelSession = all.find((session) => session.id === sessionId) ?? {
      id: sessionId,
      title: 'current session',
      updatedAt: 0,
    };
    return [current, ...others];
  }, [sessions, sessionId]);

  const selected = rows[Math.min(selectedIdx, Math.max(0, rows.length - 1))];
  const maxVisible = Math.max(5, (stdout.rows ?? 24) - 10);
  const winStart = Math.max(0, Math.min(selectedIdx - 2, Math.max(0, rows.length - maxVisible)));
  const visible = rows.slice(winStart, winStart + maxVisible);

  useInput(
    (input, key) => {
      // Typing belongs to the composer as soon as it is non-empty.
      if (useCliStore.getState().input.length > 0) return;
      if (confirmDeleteId !== null) {
        if (key.escape) setConfirmDeleteId(null);
        else if (input === 'y' || input === 'Y') {
          onDelete?.(confirmDeleteId);
          setConfirmDeleteId(null);
        } else if (input === 'n' || input === 'N') {
          setConfirmDeleteId(null);
        }
        return;
      }
      if (key.upArrow || input === 'k') {
        setSelectedIdx((idx) => (idx - 1 + rows.length) % Math.max(1, rows.length));
        return;
      }
      if (key.downArrow || input === 'j') {
        setSelectedIdx((idx) => (idx + 1) % Math.max(1, rows.length));
        return;
      }
      if (!selected) return;
      if (key.return) onResume?.(selected.id);
      else if (input === 'p' || input === 'P')
        onTogglePin?.(selected.id, !(selected.pinned ?? false));
      else if (input === 'd' || input === 'D') {
        if (selected.id !== sessionId) setConfirmDeleteId(selected.id);
      }
    },
    { isActive: focused },
  );

  return (
    <Box width={width} flexDirection="column" paddingX={1}>
      <Text color={theme.ink.brand} bold>
        Sessions
      </Text>
      <Box marginTop={1} flexDirection="column">
        {sessionsError && rows.length <= 1 ? (
          <Text color={theme.ink.error}>Could not read sessions — see /sessions</Text>
        ) : rows.length <= 1 ? (
          <Text color={theme.ink.textMuted}>No sessions yet — saved automatically</Text>
        ) : (
          <>
            {winStart > 0 && <Text color={theme.ink.textMuted}>{`⋮ ${winStart} above`}</Text>}
            {visible.map((session) => {
              const active = session.id === sessionId;
              const isSelected = focused && selected?.id === session.id;
              return (
                <Box key={session.id}>
                  <Text
                    color={
                      isSelected
                        ? theme.ink.accent
                        : active
                          ? theme.ink.accent
                          : theme.ink.textSecondary
                    }
                    bold={active || isSelected}
                    inverse={isSelected}
                  >
                    {`${isSelected ? '› ' : '  '}${active ? '●' : '○'} ${truncate(
                      session.pinned ? `[pinned] ${session.title}` : session.title,
                      Math.max(6, width - 8),
                    )}`}
                  </Text>
                </Box>
              );
            })}
            {winStart + visible.length < rows.length && (
              <Text
                color={theme.ink.textMuted}
              >{`⋮ ${rows.length - winStart - visible.length} below`}</Text>
            )}
          </>
        )}
      </Box>
      {confirmDeleteId !== null ? (
        <Box marginTop={1}>
          <Text color={theme.ink.error}>{`Delete ${confirmDeleteId.slice(0, 12)}? y/n `}</Text>
        </Box>
      ) : (
        <Box marginTop={1}>
          <Text color={theme.ink.textMuted} dimColor>
            {focused
              ? '↑↓ move · Enter resume · p pin · d delete'
              : 'Ctrl+B sessions · Ctrl+K search'}
          </Text>
        </Box>
      )}
      <Box marginTop={1}>
        <Text color={theme.ink.textMuted} dimColor>
          {`${stats.steps} steps · ${stats.inputTokens + stats.outputTokens} tokens`}
        </Text>
      </Box>
    </Box>
  );
}
