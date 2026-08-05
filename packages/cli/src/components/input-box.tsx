import { Box, Text } from 'ink';
import { useCliStore } from '../state/store.js';

export type InputBoxProps = {
  disabled?: boolean;
  placeholder?: string;
  showCursor?: boolean;
};

export function InputBox({ disabled, placeholder, showCursor = true }: InputBoxProps) {
  const input = useCliStore((s) => s.input);
  return (
    <Box borderStyle="round" borderColor={disabled ? 'gray' : 'cyan'} paddingX={1} marginY={1}>
      <Text color="cyan" bold>
        {'\u276F'}{' '}
      </Text>
      {input.length === 0 ? (
        placeholder ? (
          <Text color="gray" dimColor>
            {placeholder}
          </Text>
        ) : (
          <Text> </Text>
        )
      ) : (
        <Text>{input}</Text>
      )}
      {!disabled && showCursor && <Text color="cyan">▍</Text>}
      {disabled && <Text color="gray"> [busy]</Text>}
    </Box>
  );
}

export function readInputValue(): string {
  return useCliStore.getState().input;
}

export function clearInputValue(): void {
  useCliStore.getState().setInput('');
}
