import { isSensitivePath, redactSecrets } from '@helion/security';
import type { SessionRecord } from '@helion/sessions';

export function redactSessionMessages(
  messages: SessionRecord['messages'],
  options: { includeSystem?: boolean } = {},
): SessionRecord['messages'] {
  const sensitiveToolCalls = new Set(
    messages.flatMap((message) =>
      message.role === 'assistant'
        ? (message.tool_calls ?? [])
            .filter((call) => isSensitivePath(toolPath(call.arguments)))
            .map((call) => call.id)
        : [],
    ),
  );
  const safe: SessionRecord['messages'] = [];
  for (const message of messages) {
    if (message.role === 'system') {
      if (options.includeSystem) {
        safe.push({ ...message, content: redactSecrets(message.content).text });
      }
      continue;
    }
    if (message.role === 'user') {
      safe.push({
        ...message,
        content:
          typeof message.content === 'string'
            ? redactSecrets(message.content).text
            : message.content.map((block) =>
                block.type === 'text'
                  ? { ...block, text: redactSecrets(block.text).text }
                  : { type: 'text', text: '[redacted:image attachment]' },
              ),
      });
      continue;
    }
    if (message.role === 'assistant') {
      safe.push({
        ...message,
        content: redactSecrets(message.content).text,
        ...(message.tool_calls !== undefined
          ? {
              tool_calls: message.tool_calls.map((call) => ({
                ...call,
                arguments: redactUnknown(call.arguments),
              })),
            }
          : {}),
      });
      continue;
    }
    safe.push({
      ...message,
      content: sensitiveToolCalls.has(message.tool_call_id)
        ? '[redacted:sensitive file output]'
        : redactSecrets(message.content).text,
    });
  }
  return safe;
}

export function redactUnknown(value: unknown): unknown {
  if (typeof value === 'string') return redactSecrets(value).text;
  if (Array.isArray(value)) return value.map(redactUnknown);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, redactUnknown(item)]),
    );
  }
  return value;
}

function toolPath(argumentsValue: unknown): string {
  let args = argumentsValue;
  if (typeof args === 'string') {
    try {
      args = JSON.parse(args) as unknown;
    } catch {
      return '';
    }
  }
  if (typeof args !== 'object' || args === null || !('path' in args)) return '';
  return typeof args.path === 'string' ? args.path : '';
}
