import type { Message, ToolCall } from './types.js';

const INTERRUPTED_TOOL_RESULT =
  'No result was recorded for this tool call. The run was interrupted before a result was persisted; the call was not replayed automatically because its side effects may already have occurred.';

export type RepairedTranscript = {
  messages: Message[];
  /** Synthetic answers at the end of the transcript that the store can append. */
  appendable: Message[];
};

/**
 * Makes a persisted transcript safe to send to a provider again.
 *
 * A crash can leave an assistant message carrying tool calls whose results were
 * never persisted. An Anthropic-class API rejects that transcript, and replaying
 * the calls could repeat a non-idempotent side effect. Missing results are
 * answered with an explicit interrupted result instead. Orphan results are
 * dropped, duplicate results are de-duplicated, and empty assistant turns are
 * removed.
 */
export function repairTranscript(messages: readonly Message[]): RepairedTranscript {
  const out: Message[] = [];
  const synthetic: boolean[] = [];
  let pending = new Map<string, ToolCall>();
  let answered = new Set<string>();
  let deferred: Message[] = [];

  const push = (message: Message, isSynthetic = false): void => {
    out.push(message);
    synthetic.push(isSynthetic);
  };

  const flushMissing = (): void => {
    for (const call of pending.values()) {
      push(
        {
          role: 'tool',
          tool_call_id: call.id,
          name: call.name,
          content: INTERRUPTED_TOOL_RESULT,
        },
        true,
      );
    }
    pending = new Map();
    answered = new Set();
  };

  const flushDeferred = (): void => {
    for (const message of deferred) push(message);
    deferred = [];
  };

  // A system note is legal after a completed tool exchange, not between an
  // assistant tool call and its result. Providers that map system messages
  // into the sequence (OpenAI-compatible ones) reject that ordering, and
  // Anthropic would fold the note into the top-level system prompt instead of
  // leaving it at the point in the turn where it was written. Defer it until
  // the tool results are settled instead of dropping a real result.
  const settle = (): void => {
    flushMissing();
    flushDeferred();
  };

  for (const message of messages) {
    if (message.role === 'tool') {
      if (pending.has(message.tool_call_id) && !answered.has(message.tool_call_id)) {
        push(message);
        answered.add(message.tool_call_id);
        pending.delete(message.tool_call_id);
        if (pending.size === 0) flushDeferred();
      }
      continue;
    }

    if (message.role === 'system' && pending.size > 0) {
      deferred.push(message);
      continue;
    }

    settle();

    if (message.role !== 'assistant') {
      push(message);
      continue;
    }

    const unique: ToolCall[] = [];
    const seen = new Set<string>();
    for (const call of message.tool_calls ?? []) {
      if (seen.has(call.id)) continue;
      seen.add(call.id);
      unique.push(call);
    }
    if (unique.length === 0 && message.content.length === 0) continue;

    const repaired =
      unique.length === (message.tool_calls?.length ?? 0)
        ? message
        : { ...message, tool_calls: unique };
    push(repaired);
    for (const call of unique) pending.set(call.id, call);
  }

  settle();

  let start = out.length;
  while (start > 0 && synthetic[start - 1]) start -= 1;
  return { messages: out, appendable: out.slice(start) };
}

export { INTERRUPTED_TOOL_RESULT };
