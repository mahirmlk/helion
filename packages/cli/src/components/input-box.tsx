import { Box, Text, useStdout } from 'ink';
import { useTheme } from '../hooks/use-theme.js';
import { useCliStore } from '../state/store.js';

export type InputBoxProps = {
  disabled?: boolean;
  placeholder?: string;
  showCursor?: boolean;
  welcome?: boolean;
};

export function InputBox({
  disabled,
  placeholder,
  showCursor = true,
  welcome = false,
}: InputBoxProps) {
  const theme = useTheme();
  const input = useCliStore((s) => s.input);
  const cursorPos = useCliStore((s) => s.cursorPos);
  const queued = useCliStore((s) => s.queuedInputs.length);
  const { stdout } = useStdout();
  const chars = Array.from(input);
  const cursor = Math.min(Math.max(cursorPos, 0), chars.length);
  // Horizontal window: long lines scroll instead of wrapping and pushing the
  // transcript off-screen. The cursor is always kept visible.
  const avail = Math.max(10, (stdout.columns ?? 80) - 8);
  let start = 0;
  if (chars.length > avail) {
    start = Math.min(Math.max(0, cursor - avail + 1), chars.length - avail);
  }
  const windowed = chars.slice(start, start + avail);
  const wCursor = cursor - start;
  const before = windowed.slice(0, wCursor).join('');
  const atCursor = wCursor < windowed.length ? windowed[wCursor]! : '';
  const after = wCursor < windowed.length ? windowed.slice(wCursor + 1).join('') : '';
  const clippedLeft = start > 0;
  const clippedRight = start + avail < chars.length;
  const showCursorCell = !disabled && showCursor;

  return (
    <Box
      paddingX={welcome ? 1 : 0}
      paddingY={welcome ? 1 : 0}
      marginTop={1}
      marginBottom={1}
      width="100%"
    >
      <Text color={theme.textPrimary('')} bold>
        {'\u276F'}{' '}
      </Text>
      {input.length === 0 ? (
        placeholder ? (
          <Text color={theme.textMuted('')} dimColor>
            {placeholder}
          </Text>
        ) : (
          <Text color={theme.textMuted('')}>{'/ commands · @ agents & files'}</Text>
        )
      ) : (
        <Text color={theme.textPrimary('')}>
          {clippedLeft ? '…' : ''}
          {before}
          {atCursor ? (
            <Text
              color={theme.textPrimary('')}
              {...(showCursorCell ? { backgroundColor: theme.accent('') } : {})}
            >
              {atCursor}
            </Text>
          ) : null}
          {after}
          {clippedRight ? '…' : ''}
        </Text>
      )}
      {showCursorCell && !atCursor && <Text color={theme.accent('')}>{'\u2588'}</Text>}
      {disabled && (
        <Text color={theme.textMuted('')}>[working{queued > 0 ? ` · ${queued} queued` : ''}]</Text>
      )}
    </Box>
  );
}

export function readInputValue(): string {
  return useCliStore.getState().input;
}

export function clearInputValue(): void {
  useCliStore.getState().setInput('');
}
