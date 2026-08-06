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
    if (this.buffer.length > this.maxLineLength && !this.buffer.includes('\n')) {
      throw new Error('daemon line exceeds maximum allowed size');
    }
    const lines: string[] = [];
    let idx = this.buffer.indexOf('\n');
    while (idx >= 0) {
      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 1);
      const trimmed = line.trim();
      if (trimmed.length > 0) lines.push(trimmed);
      idx = this.buffer.indexOf('\n');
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
  if (!Array.isArray(value)) throw new Error('missing or invalid param "messages"');
  return value as Message[];
}

export function asStdinLine(value: unknown): DaemonStdinLine {
  if (typeof value !== 'object' || value === null) {
    throw new Error('missing or invalid param "line"');
  }
  return value as DaemonStdinLine;
}

export function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
