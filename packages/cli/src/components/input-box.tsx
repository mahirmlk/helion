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
  const input = useCliStore((s) => s.input);
  const theme = useTheme();
  return (
    <Box
      paddingX={welcome ? 1 : 0}
      paddingY={welcome ? 1 : 0}
      marginTop={1}
      marginBottom={1}
      width="100%"
    >
      <Text color={theme.accent('')} bold>
        {'❯'}{' '}
      </Text>
      {input.length === 0 ? (
        placeholder ? (
          <Text color={theme.dim('')} dimColor>
            {placeholder}
          </Text>
        ) : (
          <Text> </Text>
        )
      ) : (
        <Text>{input}</Text>
      )}
      {!disabled && showCursor && <Text color={theme.accent('')}>▍</Text>}
      {disabled && <Text color={theme.dim('')}> [working]</Text>}
    </Box>
  );
}

export function readInputValue(): string {
  return useCliStore.getState().input;
}

export function clearInputValue(): void {
  useCliStore.getState().setInput('');
}
