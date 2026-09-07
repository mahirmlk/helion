import { Box, Text } from 'ink';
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
  const chars = Array.from(input);
  const cursor = Math.min(Math.max(cursorPos, 0), chars.length);
  const before = chars.slice(0, cursor).join('');
  const atCursor = cursor < chars.length ? chars[cursor]! : '';
  const after = cursor < chars.length ? chars.slice(cursor + 1).join('') : '';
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
        </Text>
      )}
      {showCursorCell && !atCursor && <Text color={theme.accent('')}>{'\u2588'}</Text>}
      {disabled && <Text color={theme.textMuted('')}> [working]</Text>}
    </Box>
  );
}

export function readInputValue(): string {
  return useCliStore.getState().input;
}

export function clearInputValue(): void {
  useCliStore.getState().setInput('');
}
