import { Box, Text } from 'ink';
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
  return (
    <Box
      paddingX={welcome ? 1 : 0}
      paddingY={welcome ? 1 : 0}
      marginTop={1}
      marginBottom={1}
      width="100%"
    >
      <Text color="#eeeeee" bold>
        {'\u276F'}{' '}
      </Text>
      {input.length === 0 ? (
        placeholder ? (
          <Text color="#555555" dimColor>
            {placeholder}
          </Text>
        ) : (
          <Text color="#555555">/ commands · @ agents · # context</Text>
        )
      ) : (
        <Text color="#eeeeee">{input}</Text>
      )}
      {!disabled && showCursor && <Text color="#ef6f2e">{'\u2588'}</Text>}
      {disabled && <Text color="#555555"> [working]</Text>}
    </Box>
  );
}

export function readInputValue(): string {
  return useCliStore.getState().input;
}

export function clearInputValue(): void {
  useCliStore.getState().setInput('');
}
