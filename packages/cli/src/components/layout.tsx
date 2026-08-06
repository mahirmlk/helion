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
  overlay?: React.ReactNode;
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
    overlay,
  } = props;
  return (
    <Box flexDirection="column" minHeight={20}>
      <Box flexDirection="row" flexGrow={1}>
        {sessionsState === 'expanded' ? (
          <Box width={sessionsWidth} flexShrink={0} flexDirection="column">
            {sessions}
          </Box>
        ) : null}
        <Box flexDirection="column" flexGrow={1}>
          {chat}
        </Box>
        {contextState === 'expanded' ? (
          <Box width={contextWidth} flexShrink={0} flexDirection="column">
            {context}
          </Box>
        ) : null}
      </Box>
      {footer}
      {overlay && (
        <Box
          position="absolute"
          width="100%"
          height="100%"
          justifyContent="center"
          alignItems="center"
        >
          {overlay}
        </Box>
      )}
    </Box>
  );
}
