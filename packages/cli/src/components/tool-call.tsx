import { Box, Text, useInput } from 'ink';
import { useTheme } from '../hooks/use-theme.js';
import { formatDuration, indent } from '../lib/format.js';
import { EXPANDED_TOOL_LINES } from '../lib/message-window.js';
import { type DisplayMessage, useCliStore } from '../state/store.js';
import { Spinner } from './spinner.jsx';

export type ToolCallViewProps = {
  call: Extract<DisplayMessage, { kind: 'tool-call' }>;
};

const STATUS_ICON: Record<'running' | 'done' | 'error', string> = {
  running: '\u23F3',
  done: '\u2713',
  error: '\u2717',
};

type ToolColorKey = 'read' | 'write' | 'shell' | 'network' | 'tool';

const TOOL_NAMES: Record<string, ToolColorKey> = {
  read: 'read',
  glob: 'read',
  grep: 'read',
  write: 'write',
  edit: 'write',
  bash: 'shell',
  shell: 'shell',
  network: 'network',
};

const EXPANDED_PREVIEW_LINES = EXPANDED_TOOL_LINES;

export function ToolCallView({ call }: ToolCallViewProps) {
  const theme = useTheme();
  // Expansion lives in the store so it survives virtualization and scroll.
  const expanded = useCliStore((s) => s.expandedToolCalls.has(call.id));
  const toggleExpandedToolCall = useCliStore((s) => s.toggleExpandedToolCall);
  const isLatestTool = useCliStore((s) => {
    for (let i = s.messages.length - 1; i >= 0; i--) {
      const message = s.messages[i];
      if (message?.kind === 'tool-call') return message.id === call.id;
    }
    return false;
  });
  const inputEmpty = useCliStore((s) => s.input.length === 0);
  const overlayOpen = useCliStore((s) => s.overlay !== 'none');

  useInput(
    (_input, key) => {
      if (key.return) toggleExpandedToolCall(call.id);
    },
    { isActive: isLatestTool && inputEmpty && !overlayOpen },
  );

  const colorKey = TOOL_NAMES[call.name] ?? 'tool';
  const colorFn = theme[colorKey];
  const statusColor =
    call.status === 'running'
      ? theme.warn('')
      : call.status === 'error'
        ? theme.error('')
        : theme.success('');

  const argsText = stringifyArgs(call.parsedArgs ?? call.args);
  const resultText = call.output ?? '';
  const dur = call.durationMs ? ` · ${formatDuration(call.durationMs)}` : '';

  return (
    <Box flexDirection="column" marginLeft={2} marginTop={1}>
      <Box>
        {call.status === 'running' ? (
          <Spinner frames={theme.spinners} fps={12} color={statusColor} />
        ) : (
          <Text color={statusColor}>{STATUS_ICON[call.status]} </Text>
        )}
        <Text color={colorFn(theme.toolTag)}>{theme.toolTag} </Text>
        <Text bold color={colorFn('')}>
          {call.name}
        </Text>
        <Text color="gray" dimColor>
          {dur}
        </Text>
      </Box>
      <Box marginLeft={3} flexDirection="column">
        {expanded ? (
          <>
            <Text color={theme.dim('')} dimColor>
              {expandedPreview(argsText)}
            </Text>
            {call.output !== undefined &&
              (call.status === 'error' ? (
                <Text color={theme.error('')}>{expandedPreview(resultText)}</Text>
              ) : (
                <Text>{expandedPreview(resultText)}</Text>
              ))}
          </>
        ) : (
          <Text color={call.status === 'error' ? theme.error('') : theme.dim('')} dimColor>
            {call.status === 'running' ? 'working…' : resultText.split('\n')[0] || 'completed'}
          </Text>
        )}
        {!expanded && isLatestTool && (argsText.length > 0 || resultText.length > 0) && (
          <Text color={theme.accent('')} dimColor>
            press <Text bold>enter</Text> to inspect
          </Text>
        )}
      </Box>
    </Box>
  );
}

function stringifyArgs(args: unknown): string {
  if (typeof args === 'string') return args;
  try {
    const json = JSON.stringify(args, null, 2);
    return json ?? '';
  } catch {
    return String(args);
  }
}

/** Full expanded view, bounded at EXPANDED_PREVIEW_LINES rows per block with
 *  a '… more lines hidden' suffix matching the markdown truncation copy. */
function expandedPreview(text: string): string {
  if (text.length === 0) return '';
  const lines = text.split('\n');
  if (lines.length <= EXPANDED_PREVIEW_LINES) return indent(text, '');
  return `${lines.slice(0, EXPANDED_PREVIEW_LINES).join('\n')}\n… (${(
    lines.length - EXPANDED_PREVIEW_LINES
  ).toString()} more lines hidden)`;
}
