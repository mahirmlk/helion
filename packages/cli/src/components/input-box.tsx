import { Box, Text, useStdout } from 'ink';
import { useTheme } from '../hooks/use-theme.js';
import { codePointWidth, truncateToWidth } from '../lib/display-cells.js';
import { useCliStore } from '../state/store.js';

export type InputBoxProps = {
  disabled?: boolean;
  placeholder?: string;
  showCursor?: boolean;
  welcome?: boolean;
  /** Allocated pane width in cells; defaults to the full terminal width. */
  width?: number;
};

const STABLE_PLACEHOLDER = 'Ask Helion to do something…';

export function InputBox({
  disabled,
  placeholder,
  showCursor = true,
  welcome = false,
  width,
}: InputBoxProps) {
  const theme = useTheme();
  const ink = theme.ink;
  const input = useCliStore((s) => s.input);
  const cursorPos = useCliStore((s) => s.cursorPos);
  const { stdout } = useStdout();
  const chars = Array.from(input);
  const cursor = Math.min(Math.max(cursorPos, 0), chars.length);
  // Horizontal window in display cells (not code points): long lines
  // scroll inside the allocated pane instead of wrapping, and the cursor
  // cell is always kept visible.
  const paneWidth = width ?? stdout.columns ?? 80;
  const avail = Math.max(2, paneWidth - 7);
  const widths = chars.map((ch) => Math.max(1, codePointWidth(ch)));
  let start = 0;
  let end = chars.length;
  const totalWidth = widths.reduce((sum, w) => sum + w, 0);
  if (totalWidth > avail) {
    let windowWidth = 0;
    start = cursor;
    while (start > 0 && windowWidth + widths[start - 1]! <= avail) {
      start -= 1;
      windowWidth += widths[start]!;
    }
    end = start;
    windowWidth = 0;
    while (end < chars.length && windowWidth + widths[end]! <= avail) {
      windowWidth += widths[end]!;
      end += 1;
    }
    if (cursor >= end) {
      end = Math.min(chars.length, cursor + 1);
      start = end;
      windowWidth = 0;
      while (start > 0 && windowWidth + widths[start - 1]! <= avail) {
        start -= 1;
        windowWidth += widths[start]!;
      }
    }
  }
  const windowed = chars.slice(start, end);
  const before = windowed.slice(0, cursor - start).join('');
  const atCursor = cursor < end ? chars[cursor]! : '';
  const after = cursor < end ? windowed.slice(cursor - start + 1).join('') : '';
  const clippedLeft = start > 0;
  const clippedRight = end < chars.length;
  const showCursorCell = !disabled && showCursor;
  const shownPlaceholder = disabled
    ? 'Waiting for a decision…'
    : (placeholder ?? STABLE_PLACEHOLDER);

  return (
    <Box
      paddingX={welcome ? 1 : 0}
      marginTop={1}
      width={paneWidth}
      {...(welcome
        ? {
            borderStyle: 'single' as const,
            borderLeft: false,
            borderRight: false,
            borderColor: ink.border,
          }
        : {})}
    >
      <Text color={ink.accent} bold>
        {'❯ '}
      </Text>
      {input.length === 0 ? (
        <>
          {/* The caret sits at the first editable cell, before the example. */}
          {showCursorCell && <Text color={ink.accent}>{'█'}</Text>}
          <Text color={ink.textMuted}>
            {truncateToWidth(` ${shownPlaceholder}`, paneWidth - 5)}
          </Text>
        </>
      ) : (
        <Text color={ink.textPrimary}>
          {clippedLeft ? '…' : ''}
          {before}
          {atCursor ? (
            <Text color={ink.accent} inverse={showCursorCell}>
              {atCursor}
            </Text>
          ) : null}
          {after}
          {clippedRight ? '…' : ''}
        </Text>
      )}
      {showCursorCell && input.length > 0 && !atCursor && <Text color={ink.accent}>{'█'}</Text>}
    </Box>
  );
}

export function readInputValue(): string {
  return useCliStore.getState().input;
}

export function clearInputValue(): void {
  useCliStore.getState().setInput('');
}
