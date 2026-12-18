import type { ChatMessageRecord, SessionMetadata } from './types.js';

/**
 * The store's own shape, as the CLI reports it.
 *
 * The session store is the CLI's, so the desktop asks the binary that
 * owns it and adapts what comes back. The names here are the store's:
 * `createdAt`, `tool_calls`, `finish_reason`.
 */
export type StoreMetadata = {
  id: string;
  title: string;
  cwd: string;
  model: string;
  createdAt: number;
  updatedAt: number;
  summary?: string | null;
  lastOutcome?: string | null;
  lastChecks?: string | null;
};

export type StoreToolCall = {
  id: string;
  name: string;
  arguments: unknown;
};

export type StoreMessage = {
  role: string;
  content: unknown;
  tool_calls?: StoreToolCall[] | null;
  tool_call_id?: string | null;
  name?: string | null;
  finish_reason?: string | null;
};

export type StoreRecord = {
  metadata: StoreMetadata;
  messages: StoreMessage[];
};

/** The store's metadata, as the UI reads it. */
export function toSessionMetadata(raw: StoreMetadata): SessionMetadata {
  return {
    id: raw.id,
    title: raw.title,
    cwd: raw.cwd,
    model: raw.model,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    summary: raw.summary ?? null,
    lastOutcome: raw.lastOutcome ?? null,
    lastChecks: raw.lastChecks ?? null,
  };
}

/** The store's message, as the UI reads it. */
export function toChatMessageRecord(raw: StoreMessage): ChatMessageRecord {
  return {
    role: raw.role,
    // The content is text for every role the store records. A message
    // whose content is not text is rendered as its JSON, and a message
    // with none at all is empty — never `undefined`, which the UI would
    // render as nothing and then trip over.
    content:
      typeof raw.content === 'string'
        ? raw.content
        : raw.content === undefined
          ? ''
          : (JSON.stringify(raw.content) ?? ''),
    toolCallId: raw.tool_call_id ?? null,
    name: raw.name ?? null,
    toolCalls: raw.tool_calls && raw.tool_calls.length > 0 ? raw.tool_calls : null,
    finishReason: raw.finish_reason ?? null,
  };
}
