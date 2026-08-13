import { Box, Text, useInput, useStdout } from 'ink';
import { memo, useMemo, useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import {
  computeMessageWindow,
  estimateMessageHeights,
  maxScrollOffset,
  pageScrollRows,
} from '../lib/message-window.js';
import { type DisplayMessage, useCliStore } from '../state/store.js';
import { Markdown } from './markdown.jsx';
import { Spinner } from './spinner.jsx';
import { ToolCallView } from './tool-call.jsx';

export type MessageStreamProps = {
  maxVisible?: number;
};

// Fixed rows consumed around the message list: agent badge + header + input
// box (with border + margins) + footer.
const OVERHEAD_ROWS = 6;
// Render a few extra rows past the viewport so estimation drift never clips
// the tail of the stream.
const BUFFER_ROWS = 4;

export function MessageStream({ maxVisible = 200 }: MessageStreamProps) {
  const messages = useCliStore((s) => s.messages);
  const showSessions = useCliStore((s) => s.showSessions);
  const sessionsWidth = useCliStore((s) => s.sessionsWidth);
  const showContext = useCliStore((s) => s.showContext);
  const contextWidth = useCliStore((s) => s.contextWidth);
  const overlay = useCliStore((s) => s.overlay);
  const pendingPermission = useCliStore((s) => s.pendingPermission);
  const { stdout } = useStdout();

  const [scrollOffset, setScrollOffset] = useState(0);

  const columns = stdout.columns ?? 80;
  const rows = stdout.rows ?? 40;
  const sidePanels = (showSessions ? sessionsWidth : 0) + (showContext ? contextWidth : 0);
  const contentWidth = Math.max(20, columns - sidePanels - 4);
  const viewportRows = Math.max(8, rows - OVERHEAD_ROWS);

  const heights = useMemo(
    () => estimateMessageHeights(messages, contentWidth),
    [messages, contentWidth],
  );
  const maxScroll = useMemo(() => maxScrollOffset(heights, viewportRows), [heights, viewportRows]);
  const offset = Math.min(scrollOffset, maxScroll);

  const window = useMemo(
    () =>
      computeMessageWindow(heights, {
        scrollOffset: offset,
        viewportRows,
        bufferRows: BUFFER_ROWS,
      }),
    [heights, offset, viewportRows],
  );

  useInput(
    (_input, key) => {
      const page = pageScrollRows(viewportRows);
      if (key.pageUp) setScrollOffset((o) => Math.min(maxScroll, o + page));
      else if (key.pageDown) setScrollOffset((o) => Math.max(0, o - page));
    },
    { isActive: overlay === 'none' && !pendingPermission },
  );

  if (!window) {
    return <Box flexDirection="column" flexGrow={1} />;
  }

  const atTail = offset <= 0;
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
    </Box>
  );
}

const MessageRow = memo(function MessageRow({ message }: { message: DisplayMessage }) {
  const theme = useTheme();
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
          <Text color="red">error: {message.message}</Text>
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
            {message.text}
          </Text>
        </Box>
      );

    case 'thinking':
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
