import type { AgentEvent, Message } from '@helion/agent-core';

// JSON-lines RPC protocol between a Helion daemon and its clients.
//
// Clients send one `DaemonRequest` per line; the daemon replies with
// `DaemonResponse` objects. Events for a subscribed session are streamed to
// every connected socket subscribed to that session as `event` envelopes.

export type DaemonStdinLine =
  | { type: 'user_message'; content: string }
  | { type: 'abort' }
  | { type: 'permission_decision'; request_id: string; decision: 'allow' | 'deny' };

export type DaemonRequest = {
  /** Auth token that gates access to the daemon. */
  token?: string;
  id: string;
  method: string;
  params?: Record<string, unknown>;
};

export type DaemonResponse =
  | { type: 'ok'; id: string; data?: Record<string, unknown> }
  | { type: 'error'; id: string; error: { message: string; code?: string } }
  | { type: 'event'; session_id: string; event: AgentEvent };

const DAEMON_METHODS = new Set([
  'ping',
  'list',
  'subscribe',
  'unsubscribe',
  'start',
  'send',
  'abort',
  'snapshot',
  'shutdown',
]);
const METHOD_PARAMS: Readonly<Record<string, readonly string[]>> = {
  ping: [],
  list: [],
  subscribe: ['session_id'],
  unsubscribe: ['session_id'],
  start: ['session_id', 'cwd', 'messages'],
  send: ['session_id', 'line'],
  abort: ['session_id'],
  snapshot: ['session_id'],
  shutdown: [],
};
const MAX_START_MESSAGES = 1_000;
const MAX_USER_MESSAGE_BYTES = 256 * 1024;

export function parseDaemonRequest(value: unknown): DaemonRequest | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const request = value as Record<string, unknown>;
  if (
    typeof request.id !== 'string' ||
    request.id.length === 0 ||
    request.id.length > 128 ||
    typeof request.method !== 'string' ||
    !DAEMON_METHODS.has(request.method) ||
    typeof request.token !== 'string' ||
    request.token.length > 512 ||
    (request.params !== undefined &&
      (typeof request.params !== 'object' ||
        request.params === null ||
        Array.isArray(request.params)))
  ) {
    return null;
  }
  const params = request.params as Record<string, unknown> | undefined;
  const allowedParams = METHOD_PARAMS[request.method];
  if (
    !allowedParams ||
    (params !== undefined && Object.keys(params).some((key) => !allowedParams.includes(key)))
  ) {
    return null;
  }
  return {
    id: request.id,
    method: request.method,
    token: request.token,
    ...(request.params !== undefined ? { params: request.params as Record<string, unknown> } : {}),
  };
}

export function encodeLine(obj: unknown): string {
  return `${JSON.stringify(obj)}\n`;
}

export class LineDecoder {
  private buffer = '';
  private readonly maxLineLength: number;

  constructor(maxLineLength = 1_048_576) {
    this.maxLineLength = maxLineLength;
  }

  push(chunk: string): string[] {
    this.buffer += chunk;
    const lines: string[] = [];
    let idx = this.buffer.indexOf('\n');
    while (idx >= 0) {
      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 1);
      if (Buffer.byteLength(line, 'utf8') > this.maxLineLength) {
        this.buffer = '';
        throw new Error('daemon line exceeds maximum allowed size');
      }
      const trimmed = line.trim();
      if (trimmed.length > 0) lines.push(trimmed);
      idx = this.buffer.indexOf('\n');
    }
    if (Buffer.byteLength(this.buffer, 'utf8') > this.maxLineLength) {
      this.buffer = '';
      throw new Error('daemon line exceeds maximum allowed size');
    }
    return lines;
  }
}

export function asStringParams<const K extends string>(
  params: Record<string, unknown> | undefined,
  keys: readonly K[],
): { [P in K]: string } {
  const out = {} as { [P in K]: string };
  for (const key of keys) {
    const value = params?.[key];
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error(`missing or invalid param "${key}"`);
    }
    out[key] = value;
  }
  return out;
}

export function asMessages(value: unknown): Message[] {
  if (!Array.isArray(value) || value.length > MAX_START_MESSAGES) {
    throw new Error('missing or invalid param "messages"');
  }
  if (!value.every(isDaemonMessage)) throw new Error('invalid message in param "messages"');
  return value;
}

export function asStdinLine(value: unknown): DaemonStdinLine {
  if (!isRecord(value)) throw new Error('missing or invalid param "line"');
  if (
    value.type === 'user_message' &&
    hasExactKeys(value, ['type', 'content']) &&
    typeof value.content === 'string' &&
    Buffer.byteLength(value.content, 'utf8') <= MAX_USER_MESSAGE_BYTES
  ) {
    return { type: 'user_message', content: value.content };
  }
  if (value.type === 'abort' && hasExactKeys(value, ['type'])) return { type: 'abort' };
  if (
    value.type === 'permission_decision' &&
    hasExactKeys(value, ['type', 'request_id', 'decision']) &&
    typeof value.request_id === 'string' &&
    value.request_id.length > 0 &&
    value.request_id.length <= 128 &&
    (value.decision === 'allow' || value.decision === 'deny')
  ) {
    return {
      type: 'permission_decision',
      request_id: value.request_id,
      decision: value.decision,
    };
  }
  throw new Error('invalid param "line"');
}

function isDaemonMessage(value: unknown): value is Message {
  if (!isRecord(value)) return false;
  if (value.role === 'system') return typeof value.content === 'string';
  if (value.role === 'user') {
    return (
      typeof value.content === 'string' ||
      (Array.isArray(value.content) && value.content.every(isContentBlock))
    );
  }
  if (value.role === 'assistant') {
    return (
      typeof value.content === 'string' &&
      typeof value.finish_reason === 'string' &&
      (value.tool_calls === undefined ||
        (Array.isArray(value.tool_calls) && value.tool_calls.every(isToolCall)))
    );
  }
  return (
    value.role === 'tool' &&
    typeof value.tool_call_id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.content === 'string'
  );
}

function isContentBlock(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.type === 'text') {
    return hasExactKeys(value, ['type', 'text']) && typeof value.text === 'string';
  }
  if (
    value.type !== 'image' ||
    !hasExactKeys(value, ['type', 'source']) ||
    !isRecord(value.source) ||
    !hasExactKeys(value.source, ['kind', 'data', 'mime_type'])
  ) {
    return false;
  }
  return (
    (value.source.kind === 'base64' || value.source.kind === 'url') &&
    typeof value.source.data === 'string' &&
    typeof value.source.mime_type === 'string'
  );
}

function isToolCall(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    'arguments' in value
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((key) => key in value);
}

export function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
