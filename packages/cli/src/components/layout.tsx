import { Box } from 'ink';

export type PanelState = 'expanded' | 'collapsed';

type Props = {
  sessions: React.ReactNode;
  chat: React.ReactNode;
  context: React.ReactNode;
  footer: React.ReactNode;
  sessionsState: PanelState;
  contextState: PanelState;
  sessionsWidth: number;
  contextWidth: number;
};

export function ThreePanelLayout(props: Props): React.ReactElement {
  const {
    sessions,
    chat,
    context,
    footer,
    sessionsState,
    contextState,
    sessionsWidth,
    contextWidth,
  } = props;

  return (
    <Box flexDirection="column" minHeight={20}>
      <Box flexDirection="row" flexGrow={1}>
        {sessionsState === 'expanded' && (
          <Box width={sessionsWidth} flexShrink={0} flexDirection="column">
            {sessions}
          </Box>
        )}
        <Box flexDirection="column" flexGrow={1}>
          {chat}
        </Box>
        {contextState === 'expanded' && (
          <Box width={contextWidth} flexShrink={0} flexDirection="column">
            {context}
          </Box>
        )}
      </Box>
      {footer}
    </Box>
  );
}
