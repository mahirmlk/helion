import { Box, Text, useInput, useStdin, useStdout } from 'ink';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { getKeyBindingRegistry } from '../hooks/use-keybindings.js';
import { useTheme } from '../hooks/use-theme.js';
import { clampPanelWidths } from '../lib/layout.js';
import {
  INFO_MAX_LINES,
  type ScrollPosition,
  countMessagesBelow,
  estimateMessageHeights,
  movePosition,
  movePositionByMessage,
  pageScrollRows,
  windowForPosition,
} from '../lib/message-window.js';
import { type DisplayMessage, useCliStore } from '../state/store.js';
import { Markdown } from './markdown.jsx';
import { Spinner } from './spinner.jsx';
import { ToolCallView } from './tool-call.jsx';

export type MessageStreamProps = {
  maxVisible?: number;
};

// Fixed rows consumed around the message list inside the chat pane (see
// ChatApp's chatPane layout): AgentBadge 1 + Header 1 + InputBox 1 row with
// marginTop 1 + marginBottom 1 + Footer 1 = 6.
const OVERHEAD_ROWS = 6;
// Render a few extra rows past the viewport so estimation drift never clips
// the tail of the stream.
const BUFFER_ROWS = 4;
// Cap for long info/error text; the height estimator mirrors this value.
const INFO_CAP_LINES = INFO_MAX_LINES;

// Raw escape sequences some terminals send for Home/End; Ink's useInput
// reduces both to an empty input string, so they are detected from stdin.
const HOME_SEQUENCES = ['\u001B[H', '\u001BOH', '\u001B[1~', '\u001B[7~', '\u001B[1;1H'];
const END_SEQUENCES = ['\u001B[F', '\u001BOF', '\u001B[4~', '\u001B[8~', '\u001B[1;1F'];

export function MessageStream({ maxVisible = 200 }: MessageStreamProps) {
  const messages = useCliStore((s) => s.messages);
  const expandedToolCalls = useCliStore((s) => s.expandedToolCalls);
  const showSessions = useCliStore((s) => s.showSessions);
  const showExplorer = useCliStore((s) => s.showExplorer);
  const sessionsWidth = useCliStore((s) => s.sessionsWidth);
  const showContext = useCliStore((s) => s.showContext);
  const contextWidth = useCliStore((s) => s.contextWidth);
  const overlay = useCliStore((s) => s.overlay);
  const pendingPermission = useCliStore((s) => s.pendingPermission);
  const showThinking = useCliStore((s) => s.showThinking);
  const { stdout } = useStdout();
  const { stdin } = useStdin();
  const theme = useTheme();

  // Tail-following while attached; anchored to the top visible message while
  // detached so streaming never pushes the reading position out of view.
  const [position, setPosition] = useState<ScrollPosition>({ mode: 'tail' });

  // One-shot jump (transcript search): anchor on the matched message, then
  // clear the request so ordinary scrolling owns the position again.
  const jumpToMessageId = useCliStore((s) => s.jumpToMessageId);
  useEffect(() => {
    if (jumpToMessageId === null) return;
    if (messages.some((m) => m.id === jumpToMessageId)) {
      setPosition({ mode: 'anchor', anchorId: jumpToMessageId, offsetWithin: 0 });
    }
    useCliStore.getState().requestJumpToMessage(null);
  }, [jumpToMessageId, messages]);

  const columns = stdout.columns ?? 80;
  const rows = stdout.rows ?? 40;
  // Mirror the clamped panel widths from the layout so height estimates use
  // the real chat-column width (the explorer also occupies the side column).
  const panels = clampPanelWidths({
    columns,
    sessionsWidth,
    contextWidth,
    showSessions: showSessions || showExplorer,
    showContext,
  });
  const sidePanels = panels.sessions + panels.context;
  const contentWidth = Math.max(20, columns - sidePanels - 4);
  const viewportRows = Math.max(8, rows - OVERHEAD_ROWS);

  const heights = useMemo(
    () =>
      estimateMessageHeights(messages, contentWidth, {
        expandedToolCallIds: expandedToolCalls,
        showThinking,
      }),
    [messages, contentWidth, expandedToolCalls, showThinking],
  );
  const window = useMemo(
    () => windowForPosition(messages, heights, position, viewportRows, BUFFER_ROWS),
    [messages, heights, position, viewportRows],
  );
  const newBelow = useMemo(
    () => countMessagesBelow(messages, heights, position, viewportRows),
    [messages, heights, position, viewportRows],
  );
  const detached = position.mode === 'anchor';

  const scrollRef = useRef({ messages, heights, viewportRows });
  scrollRef.current = { messages, heights, viewportRows };

  const scrollBy = (rowsUp: number): void => {
    setPosition((p) => movePosition(messages, heights, p, rowsUp, viewportRows));
  };
  const scrollByMessage = (direction: 'up' | 'down'): void => {
    setPosition((p) => movePositionByMessage(messages, heights, p, direction, viewportRows));
  };

  const registry = getKeyBindingRegistry();
  useInput(
    (input, key) => {
      const action = registry.resolve(input, {
        ctrl: key.ctrl,
        meta: key.meta,
        shift: key.shift,
        leftArrow: key.leftArrow,
        rightArrow: key.rightArrow,
        upArrow: key.upArrow,
        downArrow: key.downArrow,
        tab: key.tab,
        escape: key.escape,
        pageUp: key.pageUp,
        pageDown: key.pageDown,
      });
      const page = pageScrollRows(viewportRows);
      switch (action) {
        case 'scrollPageUp':
          scrollBy(page);
          break;
        case 'scrollPageDown':
          scrollBy(-page);
          break;
        case 'scrollMessageUp':
          scrollByMessage('up');
          break;
        case 'scrollMessageDown':
          scrollByMessage('down');
          break;
        case 'scrollToTop': {
          const first = scrollRef.current.messages[0];
          setPosition(
            first ? { mode: 'anchor', anchorId: first.id, offsetWithin: 0 } : { mode: 'tail' },
          );
          break;
        }
        case 'scrollToBottom':
          setPosition({ mode: 'tail' });
          break;
      }
    },
    { isActive: overlay === 'none' && !pendingPermission },
  );

  // Home/End arrive at useInput as an indistinguishable empty input, so they
  // are resolved from the raw stdin sequences instead.
  useEffect(() => {
    const onData = (data: string | Buffer): void => {
      const seq = String(data);
      // Multi-byte chunks are pastes (or terminal reports), not key presses;
      // Home/End sequences are at most 6 bytes. Skip pastes so a bracketed
      // paste containing `\u001B[H` doesn't scroll the transcript.
      if (seq.length > 8) return;
      const st = useCliStore.getState();
      if (st.overlay !== 'none' || st.pendingPermission) return;
      const cur = scrollRef.current;
      if (HOME_SEQUENCES.some((s) => seq.includes(s))) {
        const first = cur.messages[0];
        setPosition(
          first ? { mode: 'anchor', anchorId: first.id, offsetWithin: 0 } : { mode: 'tail' },
        );
      } else if (END_SEQUENCES.some((s) => seq.includes(s))) {
        setPosition({ mode: 'tail' });
      }
    };
    stdin?.on('data', onData);
    return () => {
      stdin?.off('data', onData);
    };
  }, [stdin]);

  if (messages.length === 0) {
    return (
      <Box flexDirection="column" flexGrow={1} justifyContent="center" alignItems="center">
        <Text color={theme.ink.dim} dimColor>
          No messages yet
        </Text>
      </Box>
    );
  }

  if (!window) {
    return <Box flexDirection="column" flexGrow={1} />;
  }

  const atTail = !detached;
  const shown = messages.slice(window.first, window.last + 1);
  const capped = shown.slice(-maxVisible);
  const firstShown = window.first + (shown.length - capped.length);

  return (
    <Box flexDirection="column" flexGrow={1} justifyContent={atTail ? 'flex-end' : 'flex-start'}>
      {firstShown > 0 && (
        <Box marginLeft={2} marginTop={1}>
          <Text color="gray" dimColor>
            ⋯ {firstShown} earlier message{firstShown === 1 ? '' : 's'} hidden — PageUp/PageDown to
            scroll
          </Text>
        </Box>
      )}
      {window.topPad > 0 && <Box height={window.topPad} />}
      {capped.map((m) => (
        <MessageRow key={m.id} message={m} />
      ))}
      {detached && newBelow > 0 && (
        <Box marginLeft={2}>
          <Text color={theme.ink.accent} dimColor>
            ↓ {newBelow} new · End to jump
          </Text>
        </Box>
      )}
    </Box>
  );
}

/** Long info/error text is capped to keep the stream (and the height
 *  estimator, which mirrors this cap) bounded. */
function capInfoText(text: string): string {
  const lines = text.split('\n');
  if (lines.length <= INFO_CAP_LINES) return text;
  return `${lines.slice(0, INFO_CAP_LINES).join('\n')}\n… (${(
    lines.length - INFO_CAP_LINES
  ).toString()} more lines hidden)`;
}

const MessageRow = memo(function MessageRow({ message }: { message: DisplayMessage }) {
  const theme = useTheme();
  const showThinking = useCliStore((s) => s.showThinking);
  switch (message.kind) {
    case 'user':
      return (
        <Box flexDirection="column" marginTop={1}>
          <Box>
            <Text color="blue">{theme.userTag} </Text>
            <Text color="blue">you</Text>
          </Box>
          <Box marginLeft={2}>
            <Text>{message.text}</Text>
          </Box>
        </Box>
      );

    case 'assistant-streaming':
      return (
        <Box flexDirection="column" marginTop={1}>
          <Box>
            <Text color="green">{theme.assistantTag} </Text>
            <Text color="green">helion</Text>
          </Box>
          <Box marginLeft={2} flexDirection="column">
            {message.text.length === 0 ? (
              <Spinner frames={theme.spinners} fps={12} label="thinking" />
            ) : (
              <Markdown text={message.text} streaming />
            )}
          </Box>
        </Box>
      );

    case 'assistant-complete':
      return (
        <Box flexDirection="column" marginTop={1}>
          <Box>
            <Text color="green">{theme.assistantTag} </Text>
            <Text color="green">helion</Text>
          </Box>
          <Box marginLeft={2} flexDirection="column">
            <Markdown text={message.text || '*(no content)*'} />
            {message.toolCalls.length > 0 && (
              <Text color="gray" dimColor>
                ── {message.toolCalls.length} tool call(s) ──
              </Text>
            )}
          </Box>
        </Box>
      );

    case 'tool-call':
      return <ToolCallView call={message} />;

    case 'error':
      return (
        <Box marginLeft={2} marginTop={1}>
          <Text color="red">error: {capInfoText(message.message)}</Text>
        </Box>
      );

    case 'compaction':
      return (
        <Box marginLeft={2} marginTop={1} flexDirection="column">
          <Text color="cyan" dimColor>
            ⤓ compacted {message.beforeTokens} → {message.afterTokens} tokens
          </Text>
          {message.summary && (
            <Text color="gray" dimColor>
              {message.summary.length > 200 ? `${message.summary.slice(0, 200)}…` : message.summary}
            </Text>
          )}
        </Box>
      );

    case 'plan':
      return (
        <Box marginLeft={2} marginTop={1} flexDirection="column">
          <Text color="magenta" bold>
            plan
          </Text>
          {message.steps.map((step) => (
            <Text key={step.id} color="gray" dimColor>
              {stepStatusMark(step.status)} {step.tool} — {step.rationale}
            </Text>
          ))}
          {message.text && <Text>{message.text}</Text>}
        </Box>
      );

    case 'info':
      return (
        <Box marginLeft={2} marginTop={1}>
          <Text color="gray" dimColor>
            {capInfoText(message.text)}
          </Text>
        </Box>
      );

    case 'thinking':
      if (!showThinking) {
        return (
          <Box marginLeft={2} marginTop={1}>
            <Text color={theme.ink.textMuted} dimColor>
              {'\u{1F4AD}'} thinking hidden — Alt+T to show
            </Text>
          </Box>
        );
      }
      return (
        <Box marginLeft={2} marginTop={1}>
          <Text color="gray" dimColor>
            {message.text.length === 0 ? '⋯' : message.text}
          </Text>
        </Box>
      );
  }
});

function stepStatusMark(status: 'pending' | 'running' | 'done' | 'error' | undefined): string {
  switch (status) {
    case 'running':
      return '◐';
    case 'done':
      return '✓';
    case 'error':
      return '\u2717';
    default:
      return '·';
  }
}
