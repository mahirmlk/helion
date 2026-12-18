import { defaultSessionTitle } from '@helion/sessions';
import { Box, Text, useStdout } from 'ink';
import { useTheme } from '../hooks/use-theme.js';
import { padToWidth, shortenBranch, truncateToWidth } from '../lib/display-cells.js';
import { formatRelativeTime } from '../lib/format.js';
import { layoutTier, usableCenterWidth } from '../lib/terminal-layout.js';
import { version } from '../version.js';
import { LionMark } from './brand/lion-mark.jsx';
import { InputBox } from './input-box.jsx';

export type WelcomeSession = { id: string; title: string; updatedAt: number };

export type LogoMode = 'auto' | 'text' | 'off';

export type WelcomePanelProps = {
  cwd: string;
  sessionId: string;
  branch?: string;
  toolsCount?: number;
  agentsCount?: number;
  recentSessions?: readonly WelcomeSession[];
  disabled?: boolean;
  placeholder?: string;
  model?: string;
  providerId?: string;
  /** Logo preference; 'auto' shows the lion only when the tier fits it. */
  logoMode?: LogoMode;
  /** Allocated center width in cells (test seam; defaults to stdout). */
  width?: number;
  /** Terminal rows (test seam; defaults to stdout). */
  rows?: number;
  /** Slash menu open on Home: substitute the compact header so the menu
   *  and prompt keep one row budget (HELION_TUI §3 home allocation). */
  compactHeader?: boolean;
};

/** One stable placeholder — no timed rotation (HELION_TUI.md §3). */
export const PLACEHOLDERS = ['Ask Helion to do something…'] as const;

const STABLE_PLACEHOLDER = PLACEHOLDERS[0]!;
const MAX_SESSIONS = 3;

function sessionLabel(session: WelcomeSession, maxWidth: number): string {
  const title = session.title.trim();
  if (title.length > 0 && title !== 'Untitled session') return truncateToWidth(title, maxWidth);
  return truncateToWidth(defaultSessionTitle(session.id, new Date(session.updatedAt)), maxWidth);
}

export function WelcomePanel({
  cwd,
  sessionId,
  branch,
  toolsCount = 0,
  agentsCount = 0,
  recentSessions = [],
  disabled = false,
  placeholder,
  model,
  providerId,
  logoMode = 'auto',
  width,
  rows,
  compactHeader = false,
}: WelcomePanelProps): React.ReactElement {
  const theme = useTheme();
  const ink = theme.ink;
  const { stdout } = useStdout();
  const columns = width ?? usableCenterWidth(stdout.columns ?? 80);
  const rowCount = rows ?? stdout.rows ?? 24;
  const naturalTier = layoutTier(columns, rowCount);
  const tier = compactHeader && naturalTier === 'full' ? 'compact' : naturalTier;
  const sessions = recentSessions.filter((session) => session.id !== sessionId);
  const shownSessions = sessions.slice(0, MAX_SESSIONS);
  const noProvider = model === undefined || model === 'none' || model === 'unknown';
  const modelLabel = noProvider ? 'No provider' : model;
  const showLion = logoMode === 'auto' && tier === 'full';

  const sessionRows = (rowWidth: number): React.ReactElement[] =>
    shownSessions.map((session) => (
      <Box key={session.id} flexDirection="row" justifyContent="space-between" width={rowWidth}>
        <Text color={ink.textPrimary}>{sessionLabel(session, Math.max(10, rowWidth - 12))}</Text>
        <Text color={ink.textMuted}>{formatRelativeTime(session.updatedAt)}</Text>
      </Box>
    ));

  const recentsBlock = (rowWidth: number): React.ReactElement =>
    shownSessions.length > 0 ? (
      <Box flexDirection="column" width={rowWidth}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text color={ink.textPrimary} bold>
            Recent sessions
          </Text>
          <Text color={ink.accent}>Ctrl+B Browse</Text>
        </Box>
        {sessionRows(rowWidth)}
      </Box>
    ) : (
      <Box flexDirection="column" width={rowWidth}>
        <Text color={ink.textPrimary} bold>
          Get started
        </Text>
        <Text color={ink.textSecondary}>/models — connect a model</Text>
        <Text color={ink.textSecondary}>/help — commands and shortcuts</Text>
        <Text color={ink.textSecondary}>@ — attach files and agents</Text>
        <Text color={ink.textMuted}>Saved sessions will appear here.</Text>
      </Box>
    );

  const providerWarning =
    noProvider && tier !== 'minimal' ? (
      <Text color={ink.warn}>
        No provider configured — draft stays editable. /models to configure · /doctor to diagnose.
      </Text>
    ) : null;

  const prompt = (
    <InputBox
      disabled={disabled}
      welcome
      placeholder={placeholder ?? STABLE_PLACEHOLDER}
      width={columns}
    />
  );

  if (tier === 'minimal') {
    return (
      <Box flexDirection="column" paddingX={1}>
        <Text color={ink.textPrimary} bold>
          Helion
        </Text>
        {prompt}
      </Box>
    );
  }

  if (tier === 'plain') {
    return (
      <Box flexDirection="column" paddingX={1}>
        <Text>
          <Text color={ink.accent} bold>
            Helion
          </Text>
          <Text
            color={ink.textMuted}
          >{`  ${truncateToWidth(cwd, Math.max(10, columns - 10))}`}</Text>
        </Text>
        {providerWarning}
        <Box marginTop={1}>{recentsBlock(columns - 2)}</Box>
        {prompt}
        <Text color={ink.textMuted}>/ commands · @ attach · ? help</Text>
      </Box>
    );
  }

  if (tier === 'compact') {
    return (
      <Box flexDirection="column" paddingX={1}>
        <Text>
          <Text color={ink.accent} bold>
            Helion
          </Text>
          <Text color={ink.textMuted}>{` v${version} · `}</Text>
          <Text color={ink.textPrimary}>{modelLabel}</Text>
          {noProvider ? null : <Text color={ink.textMuted}>{` (${providerId ?? ''})`}</Text>}
        </Text>
        <Text>
          <Text color={ink.textMuted}>{'Workspace  '}</Text>
          <Text color={ink.textPrimary}>{truncateToWidth(cwd, Math.max(10, columns - 14))}</Text>
        </Text>
        {branch ? (
          <Text>
            <Text color={ink.textMuted}>{'Branch     '}</Text>
            <Text color={ink.textSecondary}>
              {shortenBranch(branch, Math.max(10, columns - 14))}
            </Text>
          </Text>
        ) : null}
        {providerWarning}
        <Box marginTop={1}>{recentsBlock(columns - 2)}</Box>
        {prompt}
      </Box>
    );
  }

  // Full tier: lion left, live workspace + recents right, prompt below.
  const frameWidth = Math.min(columns, 108);
  const rightWidth = frameWidth - 34;
  return (
    <Box flexDirection="column" paddingX={1}>
      <Box flexDirection="row" width={frameWidth}>
        <Box flexDirection="column" width={32} alignItems="center">
          {showLion ? (
            <LionMark />
          ) : logoMode === 'off' ? null : (
            <Text color={ink.accent} bold>
              Helion
            </Text>
          )}
          <Text color={ink.textPrimary} bold>
            {modelLabel}
          </Text>
          {noProvider ? null : <Text color={ink.textMuted}>{providerId ?? ''}</Text>}
        </Box>
        <Box
          flexDirection="column"
          flexGrow={1}
          borderStyle="single"
          borderLeft
          borderTop={false}
          borderBottom={false}
          borderRight={false}
          borderColor={ink.border}
          paddingLeft={2}
        >
          <Text color={ink.accent} bold>
            {shownSessions.length > 0 ? 'Welcome back' : 'Welcome'}
          </Text>
          <Box marginTop={1} flexDirection="column">
            <ContextRow
              label="Workspace"
              value={truncateToWidth(cwd, Math.max(10, rightWidth - 14))}
            />
            {branch ? (
              <ContextRow
                label="Branch"
                value={shortenBranch(branch, Math.max(10, rightWidth - 14))}
              />
            ) : null}
            <ContextRow label="Available" value={`${agentsCount} agents · ${toolsCount} tools`} />
          </Box>
          {providerWarning}
          <Box marginTop={1}>{recentsBlock(rightWidth - 2)}</Box>
        </Box>
      </Box>
      <Box width={frameWidth} marginTop={1}>
        {prompt}
      </Box>
    </Box>
  );
}

function ContextRow({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return (
    <Text>
      <Text color={theme.ink.textMuted}>{padToWidth(label, 12)}</Text>
      <Text color={theme.ink.textPrimary}>{value}</Text>
    </Text>
  );
}
