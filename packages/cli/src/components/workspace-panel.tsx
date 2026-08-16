import { Box, Text, useInput } from 'ink';
import { useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import { useCliStore } from '../state/store.js';

export type WorkspacePanelProps = {
  onDismiss: () => void;
};

type Workspace = {
  id: string;
  name: string;
  sessionsWidth: number;
  contextWidth: number;
  createdAt: number;
};

const MOCK_WORKSPACES: Workspace[] = [
  { id: 'default', name: 'Default', sessionsWidth: 22, contextWidth: 30, createdAt: Date.now() - 86400000 },
  { id: 'wide-sessions', name: 'Wide Sessions', sessionsWidth: 35, contextWidth: 25, createdAt: Date.now() - 172800000 },
  { id: 'minimal', name: 'Minimal', sessionsWidth: 18, contextWidth: 22, createdAt: Date.now() - 259200000 },
];

export function WorkspacePanel({ onDismiss }: WorkspacePanelProps): React.ReactElement {
  const theme = useTheme();
  const [selectedIdx, setSelectedIdx] = useState(0);
  const sessionsWidth = useCliStore((s) => s.sessionsWidth);
  const contextWidth = useCliStore((s) => s.contextWidth);

  useInput((input, key) => {
    if (key.escape) {
      onDismiss();
      return;
    }
    if (key.upArrow) {
      setSelectedIdx((i) => (i > 0 ? i - 1 : MOCK_WORKSPACES.length - 1));
    }
    if (key.downArrow) {
      setSelectedIdx((i) => (i < MOCK_WORKSPACES.length - 1 ? i + 1 : 0));
    }
    if (key.return) {
      // TODO: Apply workspace layout
      onDismiss();
    }
  });

  return (
    <Box flexDirection="column" padding={1} width="100%">
      <Box marginBottom={1}>
        <Text color={theme.brand('')} bold>
          Workspaces
        </Text>
      </Box>

      <Box marginBottom={1}>
        <Text color={theme.dim('')} dimColor>
          Current: {sessionsWidth}x{contextWidth}
        </Text>
      </Box>

      <Box flexDirection="column" gap={1}>
        {MOCK_WORKSPACES.map((ws, i) => (
          <WorkspaceRow
            key={ws.id}
            workspace={ws}
            selected={i === selectedIdx}
            active={i === 0}
            theme={theme}
          />
        ))}
      </Box>

      <Box marginTop={1}>
        <Text color={theme.dim('')} dimColor>
          Enter to load | Esc to close
        </Text>
      </Box>
    </Box>
  );
}

function WorkspaceRow({
  workspace,
  selected,
  active,
  theme,
}: {
  workspace: Workspace;
  selected: boolean;
  active: boolean;
  theme: ReturnType<typeof useTheme>;
}): React.ReactElement {
  return (
    <Box>
      <Text color={selected ? theme.accent('') : theme.dim('')} bold={selected}>
        {selected ? '\u25B6 ' : '  '}
      </Text>
      <Text color={active ? theme.brand('') : theme.dim('')} bold={active}>
        {workspace.name}
      </Text>
      <Text color={theme.dim('')} dimColor>
        {' '}
        {workspace.sessionsWidth}x{workspace.contextWidth}
      </Text>
      {active && (
        <Text color={theme.brand('')} dimColor>
          {' '}
          (active)
        </Text>
      )}
    </Box>
  );
}
