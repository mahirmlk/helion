import { Box, Text, useInput } from 'ink';
import { useEffect, useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import { DEFAULT_LAYOUT, type WorkspaceLayout, loadWorkspaces } from '../lib/layout.js';
import { useCliStore } from '../state/store.js';

export type WorkspacePanelProps = {
  onDismiss: () => void;
};

const BUILT_IN_DEFAULT: WorkspaceLayout = {
  id: 'default',
  name: 'Default',
  sessionsWidth: DEFAULT_LAYOUT.sessionsWidth,
  contextWidth: DEFAULT_LAYOUT.contextWidth,
  createdAt: 0,
};

export function WorkspacePanel({ onDismiss }: WorkspacePanelProps): React.ReactElement {
  const theme = useTheme();
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [workspaces, setWorkspaces] = useState<WorkspaceLayout[]>([BUILT_IN_DEFAULT]);
  const sessionsWidth = useCliStore((s) => s.sessionsWidth);
  const contextWidth = useCliStore((s) => s.contextWidth);

  useEffect(() => {
    void loadWorkspaces().then((saved) => {
      if (saved.length > 0) setWorkspaces([BUILT_IN_DEFAULT, ...saved]);
    });
  }, []);

  useInput((_input, key) => {
    if (key.escape) {
      onDismiss();
      return;
    }
    if (key.upArrow) {
      setSelectedIdx((i) => (i > 0 ? i - 1 : workspaces.length - 1));
    }
    if (key.downArrow) {
      setSelectedIdx((i) => (i < workspaces.length - 1 ? i + 1 : 0));
    }
    if (key.return) {
      const ws = workspaces[selectedIdx];
      if (ws) {
        useCliStore.getState().setSessionsWidth(ws.sessionsWidth);
        useCliStore.getState().setContextWidth(ws.contextWidth);
      }
      onDismiss();
    }
  });

  return (
    <Box flexDirection="column" padding={1} width="100%">
      <Box marginBottom={1}>
        <Text color={theme.ink.brand} bold>
          Workspaces
        </Text>
      </Box>

      <Box marginBottom={1}>
        <Text color={theme.ink.dim} dimColor>
          Current: {sessionsWidth}x{contextWidth}
        </Text>
      </Box>

      <Box flexDirection="column" gap={1}>
        {workspaces.map((ws, i) => (
          <WorkspaceRow
            key={ws.id}
            workspace={ws}
            selected={i === selectedIdx}
            active={ws.sessionsWidth === sessionsWidth && ws.contextWidth === contextWidth}
            theme={theme}
          />
        ))}
      </Box>

      <Box marginTop={1}>
        <Text color={theme.ink.dim} dimColor>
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
  workspace: WorkspaceLayout;
  selected: boolean;
  active: boolean;
  theme: ReturnType<typeof useTheme>;
}): React.ReactElement {
  return (
    <Box>
      <Text color={selected ? theme.ink.accent : theme.ink.dim} bold={selected}>
        {selected ? '\u25B6 ' : '  '}
      </Text>
      <Text color={active ? theme.ink.brand : theme.ink.dim} bold={active}>
        {workspace.name}
      </Text>
      <Text color={theme.ink.dim} dimColor>
        {' '}
        {workspace.sessionsWidth}x{workspace.contextWidth}
      </Text>
      {active && (
        <Text color={theme.ink.brand} dimColor>
          {' '}
          (active)
        </Text>
      )}
    </Box>
  );
}
