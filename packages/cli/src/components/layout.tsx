import { Box, useStdout } from 'ink';
import { useAnimatedWidth } from '../render/hooks.js';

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

  const animatedSessions = useAnimatedWidth(sessionsState === 'expanded', sessionsWidth);
  const animatedContext = useAnimatedWidth(contextState === 'expanded', contextWidth);
  const sessionsOpen = animatedSessions > 0.5;
  const contextOpen = animatedContext > 0.5;
  // Never force a taller frame than the terminal: minHeight 20 overflows
  // short terminals and pushes content off-screen.
  const { stdout } = useStdout();
  const frameHeight = Math.max(8, Math.min(20, stdout.rows ?? 24));

  return (
    <Box flexDirection="column" minHeight={frameHeight}>
      <Box flexDirection="column" flexGrow={1} display={overlay ? 'none' : 'flex'}>
        <Box flexDirection="row" flexGrow={1}>
          {sessionsOpen ? (
            <Box
              width={Math.max(1, Math.round(animatedSessions))}
              flexShrink={0}
              flexDirection="column"
            >
              {sessions}
            </Box>
          ) : null}
          <Box flexDirection="column" flexGrow={1}>
            {chat}
          </Box>
          {contextOpen ? (
            <Box
              width={Math.max(1, Math.round(animatedContext))}
              flexShrink={0}
              flexDirection="column"
            >
              {context}
            </Box>
          ) : null}
        </Box>
        {footer}
      </Box>
      {overlay && (
        <Box flexGrow={1} width="100%" justifyContent="center" alignItems="center">
          {overlay}
        </Box>
      )}
    </Box>
  );
}
