import type { Message } from './types.js';

/**
 * The persistence port the agent core depends on.
 *
 * `@helion/sessions`' `SessionStore` satisfies this structurally, but the
 * core declares what it needs instead of importing it: the dependency points
 * one way (sessions → agent-core for the message contract), so the packages
 * can be type-checked and published in order. Anything with these methods can
 * persist a run — a test double, an in-memory store, a future sink.
 */

/** A persisted-audit input. Structurally the session store's audit event. */
export type AuditEventInput = {
  category: 'permission' | 'sandbox' | 'extension' | 'file' | 'session' | 'system';
  action: string;
  outcome: 'allow' | 'deny' | 'ask' | 'success' | 'failure' | 'observed';
  /** Small, redacted, machine-readable details. Never raw tool output. */
  subject?: Record<string, string | number | boolean | null>;
  /** Redacted, human-readable context. */
  message?: string;
};

/** The slice of a persisted session the agent core reads on resume. */
export type StoredSessionInfo = {
  metadata: { summary?: string };
  messages: Message[];
};

/** A recorded compaction. */
export type CompactionInput = {
  beforeTokens: number;
  afterTokens: number;
  summary: string;
};

export interface AgentSessionStore {
  load(id: string): Promise<StoredSessionInfo | null>;
  appendMessage(id: string, message: Message): Promise<unknown>;
  appendManyIfUnchanged(
    id: string,
    expected: readonly Message[],
    messages: Message[],
  ): Promise<unknown>;
  appendCompaction(id: string, event: CompactionInput): Promise<unknown>;
  appendReplayLine(id: string, line: string): Promise<void>;
  appendAuditEvent(id: string, event: AuditEventInput): Promise<unknown>;
}
