import path from 'node:path';
import { Box, Text, useStdout } from 'ink';
import { useEffect, useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import { formatRelativeTime, truncate } from '../lib/format.js';
import { InputBox } from './input-box.jsx';

export type WelcomeSession = { id: string; title: string; updatedAt: number };

export type WelcomePanelProps = {
  cwd: string;
  sessionId: string;
  branch?: string;
  toolsCount?: number;
  agentsCount?: number;
  recentSessions?: readonly WelcomeSession[];
  disabled?: boolean;
  placeholder?: string;
};

export const PLACEHOLDERS = [
  'Describe your mission...',
  'Build an autonomous recommendation system...',
  'Review this repository...',
  'Design a distributed architecture...',
  'Create a production-ready backend...',
  'Generate a RAG pipeline...',
  'Train an XGBoost model...',
] as const;

const MAX_WIDTH = 84;
const MAX_SESSIONS = 4;
const NARROW_COLUMNS = 72;

export function WelcomePanel({
  cwd,
  sessionId,
  branch,
  toolsCount = 0,
  agentsCount = 4,
  recentSessions = [],
  disabled = false,
  placeholder,
}: WelcomePanelProps): React.ReactElement {
  const theme = useTheme();
  const { stdout } = useStdout();
  const project = path.basename(cwd) || cwd;
  const columns = stdout.columns ?? MAX_WIDTH;
  const panelWidth = Math.max(20, Math.min(MAX_WIDTH, columns - 4));
  // Below ~72 columns the two-column Workspace/Sessions row would overflow,
  // so stack it vertically instead.
  const sessions = recentSessions.filter((session) => session.id !== sessionId);
  const shownSessions = sessions.slice(0, MAX_SESSIONS);
  const hiddenSessions = sessions.length - shownSessions.length;
  const [rotatingPlaceholder, setRotatingPlaceholder] = useState<string>(PLACEHOLDERS[0]);

  useEffect(() => {
    if (placeholder) return;
    const timer = setInterval(() => {
      setRotatingPlaceholder((current) => {
        const index = (PLACEHOLDERS as readonly string[]).indexOf(current);
        return PLACEHOLDERS[(index + 1) % PLACEHOLDERS.length] ?? PLACEHOLDERS[0];
      });
    }, 3500);
    return () => clearInterval(timer);
  }, [placeholder]);

  return (
    <Box flexDirection="column" flexGrow={1} paddingX={3} paddingY={1}>
      <Box flexDirection="column" flexGrow={1} justifyContent="center" alignItems="center">
        <HelionLogo />
        <Box width={panelWidth} marginTop={2}>
          <InputBox disabled={disabled} welcome placeholder={placeholder ?? rotatingPlaceholder} />
        </Box>

        <Box
          flexDirection={columns < NARROW_COLUMNS ? 'column' : 'row'}
          width={panelWidth}
          marginTop={2}
        >
          <Box flexDirection="column" width={columns < NARROW_COLUMNS ? panelWidth : 38}>
            <Text color={theme.textPrimary('')} bold>
              Workspace
            </Text>
            <ContextRow label="Project" value={project} />
            <ContextRow label="Branch" value={branch ?? '\u2014'} />
            <ContextRow label="Agents" value={String(agentsCount)} />
            <ContextRow label="Tools" value={String(toolsCount)} />
            <ContextRow label="Memory" value="Ready" />
          </Box>
          <Box
            flexDirection="column"
            flexGrow={1}
            marginLeft={columns < NARROW_COLUMNS ? 0 : 8}
            marginTop={columns < NARROW_COLUMNS ? 1 : 0}
          >
            <Text color={theme.textPrimary('')} bold>
              Sessions
            </Text>
            {shownSessions.length > 0 ? (
              <>
                {shownSessions.map((session) => (
                  <Text key={session.id}>
                    <Text color={theme.textSecondary('')}>{truncate(session.title, 24)}</Text>
                    <Text color={theme.textMuted('')}>
                      {' \u00B7 '}
                      {formatRelativeTime(session.updatedAt)}
                    </Text>
                  </Text>
                ))}
                {hiddenSessions > 0 && (
                  <Text color={theme.textMuted('')}>
                    {'\u2026and '}
                    {hiddenSessions}
                    {' more (use /sessions)'}
                  </Text>
                )}
              </>
            ) : (
              <Text color={theme.textMuted('')}>No previous chats yet</Text>
            )}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

function ContextRow({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return (
    <Text>
      <Text color={theme.textMuted('')}>{label.padEnd(12)}</Text>
      <Text color={theme.textSecondary('')}>{value}</Text>
    </Text>
  );
}

// Half-block geometric wordmark — "hel" (muted) + "ion" (bold), with
// logo.
//
// Drawn as two halves — "hel" (muted) + "ion" (bright, bold) against
// background, with the same mark encoding as the logo.tsx
// uses: `_` = recessed interior (space on a tinted background), `^` = raised
// lid (`▀` on the tinted background), `~` = shadow-only `▀` for depth. Each
// letter is one of the exact glyphs where it exists
// (e, o, n are verbatim; h, l, i are drawn to match). The single `▄` above
// the last letter is the logo accent.
const HELION_LOGO = {
  left: ['              ', '█▄▄█ █▀▀█ _█__', '█__█ █^^^ _█__', '▀__▀ ▀▀▀▀ _▀▀_'],
  right: ['             ▄', '_▀__ █▀▀█ █▀▀█', '_█__ █__█ █__█', '_▀▀_ ▀▀▀▀ ▀__▀'],
} as const;

const LOGO_BG = '#0a0a0a';
const LOGO_MUTED = '#808080';
const LOGO_TEXT = '#eeeeee';

function mixChannel(bg: string, fg: string, ratio: number): string {
  const a = Number.parseInt(bg.slice(1, 3), 16);
  const b = Number.parseInt(fg.slice(1, 3), 16);
  return Math.round(b * ratio + a * (1 - ratio))
    .toString(16)
    .padStart(2, '0');
}

function tint(bg: string, fg: string, ratio: number): string {
  return `#${mixChannel(bg, fg, ratio)}${mixChannel(bg, fg, ratio)}${mixChannel(bg, fg, ratio)}`;
}

function renderLogoLine(line: string, fg: string, shadow: string): React.ReactElement[] {
  const cells: React.ReactElement[] = [];
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;
    let content: React.ReactNode;
    let color: string | undefined;
    let backgroundColor: string | undefined;
    if (char === '_') {
      content = ' ';
      backgroundColor = shadow;
    } else if (char === '^') {
      content = '\u2580';
      color = fg;
      backgroundColor = shadow;
    } else {
      content = char;
    }
    const cellProps: { color?: string; backgroundColor?: string } = {};
    if (color !== undefined) cellProps.color = color;
    if (backgroundColor !== undefined) cellProps.backgroundColor = backgroundColor;
    cells.push(
      <Text key={i} {...cellProps}>
        {content}
      </Text>,
    );
  }
  return cells;
}

function HelionLogo(): React.ReactElement {
  const mutedShadow = tint(LOGO_BG, LOGO_MUTED, 0.25);
  const textShadow = tint(LOGO_BG, LOGO_TEXT, 0.25);
  return (
    <Box flexDirection="column">
      {HELION_LOGO.left.map((leftLine, index) => (
        <Box key={leftLine} flexDirection="row">
          <Box flexDirection="row">
            <Text color={LOGO_MUTED}>{renderLogoLine(leftLine, LOGO_MUTED, mutedShadow)}</Text>
          </Box>
          <Box flexDirection="row" marginLeft={1}>
            <Text bold color={LOGO_TEXT}>
              {renderLogoLine(HELION_LOGO.right[index] ?? '', LOGO_TEXT, textShadow)}
            </Text>
          </Box>
        </Box>
      ))}
    </Box>
  );
}
