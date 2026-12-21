import { defaultSessionTitle } from '@helion/sessions';
import { Box, Text, useStdout } from 'ink';
import { shortcutHint } from '../hooks/use-keybindings.js';
import { useTheme } from '../hooks/use-theme.js';
import { displayWidth, padToWidth, shortenBranch, truncateToWidth } from '../lib/display-cells.js';
import { formatRelativeTime } from '../lib/format.js';
import { layoutTier, usableCenterWidth } from '../lib/terminal-layout.js';
import { version } from '../version.js';
import { LionMark } from './brand/lion-mark.jsx';
import { standardLion, tallLion } from './brand/lion.js';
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
  logoMode?: LogoMode;
  width?: number;
  rows?: number;
  compactHeader?: boolean;
  suggestions?: React.ReactNode;
};

export const PLACEHOLDERS = ['Ask Helion to do something…'] as const;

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
  suggestions,
}: WelcomePanelProps): React.ReactElement {
  const { ink } = useTheme();
  const { stdout } = useStdout();
  const columns = width ?? usableCenterWidth(stdout.columns ?? 80);
  const rowCount = rows ?? stdout.rows ?? 24;
  const tier = layoutTier(columns, rowCount);
  const full = tier === 'full' && !compactHeader;
  const lion = rowCount >= 32 ? tallLion : standardLion;
  const showLion = logoMode === 'auto' && full;
  const minimal = tier === 'minimal' || (compactHeader && rowCount < 20);
  const plain = tier === 'plain';
  const frameWidth = Math.min(columns, usableCenterWidth(stdout.columns ?? columns + 2));
  const detailsWidth = frameWidth - (showLion ? lion.width + 6 : 0);
  const valueWidth = detailsWidth - 12;
  const sessions = recentSessions
    .filter((session) => session.id !== sessionId)
    .slice(0, plain ? 1 : 3);
  const noProvider = !model || model === 'none' || model === 'unknown';
  const modelLabel = noProvider ? 'No provider' : model + (providerId ? ` · ${providerId}` : '');
  const browse = shortcutHint('toggleSessions', 'Browse');
  const showRecents = !minimal && (!plain || rowCount >= 12) && (!compactHeader || rowCount >= 24);

  return (
    <Box flexDirection="column" paddingX={1}>
      <Box width={frameWidth} alignItems="center" marginTop={full ? 1 : 0}>
        {showLion && (
          <Box marginX={1}>
            <LionMark lion={lion} />
          </Box>
        )}
        <Box
          flexDirection="column"
          width={showLion ? detailsWidth + 4 : detailsWidth}
          {...(showLion
            ? {
                borderStyle: 'single' as const,
                borderTop: false,
                borderBottom: false,
                borderRight: false,
                borderColor: ink.border,
                paddingLeft: 3,
                height: lion.rows.length,
                justifyContent: 'center' as const,
              }
            : {})}
        >
          <Text wrap="truncate-end">
            <Text color={ink.brand} bold>
              Helion
            </Text>
            {!minimal && <Text color={ink.textMuted}>{`  v${version}`}</Text>}
            {full ? (
              <Text color={ink.textPrimary} bold>
                {sessions.length ? '    Welcome back' : '    Welcome'}
              </Text>
            ) : (
              !minimal && <Text color={ink.textSecondary}>{`   ${plain ? cwd : modelLabel}`}</Text>
            )}
          </Text>
          {!minimal && !plain && (
            <Box marginTop={full ? 1 : 0} flexDirection="column">
              <ContextRow label="Workspace" value={truncateToWidth(cwd, valueWidth)} />
              {branch && <ContextRow label="Branch" value={shortenBranch(branch, valueWidth)} />}
              {full && <ContextRow label="Model" value={truncateToWidth(modelLabel, valueWidth)} />}
              {full && (
                <ContextRow
                  label="Available"
                  value={`${agentsCount} agents · ${toolsCount} tools`}
                />
              )}
            </Box>
          )}
          {noProvider && !minimal && (
            <Box marginTop={full ? 1 : 0}>
              <Text wrap="truncate-end">
                <Text color={ink.accent}>/models</Text>
                <Text color={ink.textSecondary}>
                  {plain ? ' connect   ' : ' connect a model    '}
                </Text>
                <Text color={ink.accent}>/doctor</Text>
                <Text color={ink.textSecondary}> diagnose</Text>
              </Text>
            </Box>
          )}
          {showRecents && (
            <Box marginTop={full ? 2 : 1} flexDirection="column">
              {sessions.length > 0 ? (
                <>
                  <Box justifyContent="space-between">
                    <Text color={ink.textPrimary} bold>
                      Recent sessions
                    </Text>
                    <Text color={ink.accent}>{truncateToWidth(browse, detailsWidth - 17)}</Text>
                  </Box>
                  {sessions.map((session) => {
                    const age = formatRelativeTime(session.updatedAt);
                    return (
                      <Box key={session.id} justifyContent="space-between">
                        <Text color={ink.textSecondary}>
                          {sessionLabel(session, detailsWidth - displayWidth(age) - 2)}
                        </Text>
                        <Text color={ink.textMuted}>{age}</Text>
                      </Box>
                    );
                  })}
                </>
              ) : (
                !plain && (
                  <>
                    <Text color={ink.textPrimary} bold>
                      Get started
                    </Text>
                    {!noProvider && <ContextRow label="/models" value="Choose a model" />}
                    <ContextRow label="/help" value="Commands and shortcuts" />
                    <ContextRow label="@" value="Attach files and agents" />
                    <Text color={ink.textMuted}>Saved sessions will appear here.</Text>
                  </>
                )
              )}
            </Box>
          )}
        </Box>
      </Box>
      {suggestions}
      <InputBox
        disabled={disabled}
        welcome={!minimal}
        placeholder={placeholder ?? PLACEHOLDERS[0]}
        width={frameWidth}
      />
      {plain && !minimal && <Text color={ink.textMuted}>/ commands · @ attach · ? help</Text>}
    </Box>
  );
}

function ContextRow({ label, value }: { label: string; value: string }) {
  const { ink } = useTheme();
  return (
    <Text wrap="truncate-end">
      <Text color={ink.textMuted}>{padToWidth(label, 12)}</Text>
      <Text color={ink.textPrimary}>{value}</Text>
    </Text>
  );
}
