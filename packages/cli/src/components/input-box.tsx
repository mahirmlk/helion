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
          <Text color={theme.textMuted('')}>/ commands · @ agents · # context</Text>
        )
      ) : (
        <Text color={theme.textPrimary('')}>{input}</Text>
      )}
      {!disabled && showCursor && <Text color={theme.accent('')}>{'\u2588'}</Text>}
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
