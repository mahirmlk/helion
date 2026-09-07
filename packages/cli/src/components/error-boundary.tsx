import { Box, Text } from 'ink';
import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = { children: ReactNode };
type State = { error: Error | null };

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(error, info.componentStack);
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <Box flexDirection="column" paddingX={1} marginY={1}>
        <Text color="red" dimColor>
          something went wrong rendering the chat pane: {error.message}
        </Text>
        <Text color="gray" dimColor>
          press Ctrl+C to exit and restart helion
        </Text>
      </Box>
    );
  }
}
