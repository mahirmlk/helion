import { Box, Text } from 'ink';
import { useInput } from 'ink';
import { useState } from 'react';
import { useTheme } from '../hooks/use-theme.js';
import { formatDuration, indent, truncate } from '../lib/format.js';
import type { DisplayMessage } from '../state/store.js';

export type ToolCallViewProps = {
  call: Extract<DisplayMessage, { kind: 'tool-call' }>;
};

const STATUS_ICON: Record<'running' | 'done' | 'error', string> = {
  running: '\u23F3',
  done: '\u2713',
  error: '\u2717',
};

type ToolStatus = 'running' | 'done' | 'error';

function statusName(s: ToolStatus): ToolStatus {
  return s;
}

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

const ARGS_PREVIEW_LINES = 3;
const RESULT_PREVIEW_LINES = 10;

export function ToolCallView({ call }: ToolCallViewProps) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState(false);

  useInput((_input, key) => {
    if (!key.return) return;
    const focusable = (call as unknown as { focused?: boolean }).focused;
    if (focusable) setExpanded((v) => !v);
  });

  const colorKey = TOOL_NAMES[call.name] ?? 'tool';
  const colorFn = theme[colorKey];
  const statusColor =
    call.status === 'running' ? 'yellow' : call.status === 'error' ? 'red' : 'green';
  const statusIcon = STATUS_ICON[statusName(call.status)];

  const argsText = stringifyArgs(call.parsedArgs ?? call.args);
  const resultText = call.output ?? '';
  const dur = call.durationMs ? ` · ${formatDuration(call.durationMs)}` : '';

  return (
    <Box flexDirection="column" marginLeft={2} marginTop={1}>
      <Box>
        <Text color={statusColor}>{statusIcon} </Text>
        <Text color={colorFn(theme.toolTag)}>{theme.toolTag} </Text>
        <Text bold color={colorFn('')}>
          {call.name}
        </Text>
        <Text color="gray" dimColor>
          {dur}
        </Text>
      </Box>
      <Box marginLeft={3} flexDirection="column">
        <Text color="gray" dimColor>
          {previewLines(argsText, ARGS_PREVIEW_LINES, expanded)}
        </Text>
        {call.output !== undefined &&
          (call.status === 'error' ? (
            <Text color="red">{previewLines(resultText, RESULT_PREVIEW_LINES, expanded)}</Text>
          ) : (
            <Text>{previewLines(resultText, RESULT_PREVIEW_LINES, expanded)}</Text>
          ))}
        {!expanded &&
          (countLines(argsText) > ARGS_PREVIEW_LINES ||
            countLines(resultText) > RESULT_PREVIEW_LINES) && (
            <Text color="cyan" dimColor>
              press <Text bold>enter</Text> to expand
            </Text>
          )}
      </Box>
    </Box>
  );
}

function stringifyArgs(args: unknown): string {
  if (typeof args === 'string') return args;
  try {
    return JSON.stringify(args, null, 2);
  } catch {
    return String(args);
  }
}

function countLines(s: string): number {
  if (s.length === 0) return 0;
  return s.split('\n').length;
}

function previewLines(text: string, max: number, expanded: boolean): string {
  if (expanded) return indent(text, '');
  if (text.length === 0) return '';
  const lines = text.split('\n');
  if (lines.length <= max) return text;
  const visible = lines.slice(0, max);
  return visible.join('\n');
}

void truncate;
