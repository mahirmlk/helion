import type { SessionStore } from '@helion/sessions';
import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '../src/events.js';
import { Agent, AutoApprovePermissionEngine } from '../src/index.js';
import type { CompletionChunk, CompletionRequest, ModelProvider } from '../src/provider.js';
import type { Message, Tool, ToolContext } from '../src/types.js';
import { NullProvider } from './fixtures/null-provider.js';

/** A provider that yields one partial delta, then waits for the abort signal
 *  before throwing — like a real stream cut off mid-way. */
class HangMidStreamProvider implements ModelProvider {
  readonly id = 'custom' as const;
  readonly model = 'null/hang';
  readonly capabilities = {
    toolCalling: 'native' as const,
    streaming: 'sse' as const,
    maxContextTokens: 200_000,
    supportsImages: true,
    supportsPromptCache: false,
  };

  async *complete(req: CompletionRequest): AsyncIterable<CompletionChunk> {
    yield { type: 'message_start' };
    yield { type: 'text_delta', text: 'partial output that must be discarded' };
    await new Promise<void>((resolve) => {
      if (req.signal.aborted) return resolve();
      req.signal.addEventListener('abort', () => resolve(), { once: true });
    });
    throw new Error('stream aborted');
  }

  estimateTokens(_text: string): number {
    return 0;
  }

  async countTokens(_text: string): Promise<number> {
    return 0;
  }
}

/** A tool that never settles, so interruption must come from the runner. */
function hangingTool(): Tool {
  return {
    name: 'read',
    description: 'read a file',
    parameters: { type: 'object', properties: { path: { type: 'string' } } },
    execute: async (_args: unknown, _ctx: ToolContext): Promise<string> => {
      return new Promise<string>(() => {});
    },
  };
}

class InMemoryStore {
  messages: Message[] = [];

  async init(): Promise<void> {}

  async close(): Promise<void> {}

  async load(id: string) {
    return {
      metadata: {
        id,
        title: '',
        cwd: '',
        model: '',
        createdAt: 0,
        updatedAt: 0,
      },
      messages: [...this.messages],
      fileJournal: [],
      compactionEvents: [],
    };
  }

  async appendMessage(id: string, message: Message) {
    this.messages.push(message);
    return (await this.load(id))!;
  }

  async appendCompaction(
    id: string,
    ev: { beforeTokens: number; afterTokens: number; summary: string },
  ) {
    this.messages.push({ role: 'system', content: ev.summary });
    return (await this.load(id))!;
  }
}

const isSessionEnd = (e: AgentEvent): e is Extract<AgentEvent, { type: 'session_end' }> =>
  e.type === 'session_end';
const isToolResult = (e: AgentEvent): e is Extract<AgentEvent, { type: 'tool_result' }> =>
  e.type === 'tool_result';

describe('graceful interruption', () => {
  it('mid-stream abort discards partial output and salvages a resumable session', async () => {
    const store = new InMemoryStore();
    const ac = new AbortController();
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider: new HangMidStreamProvider(),
      tools: [],
      systemPrompt: 'sys',
      abortSignal: ac.signal,
      sessionId: 's_abort',
      sessionStore: store as unknown as SessionStore,
    });

    const events: AgentEvent[] = [];
    const handle = setTimeout(() => ac.abort(), 20);
    for await (const ev of agent.run([{ role: 'user', content: 'hi' }])) {
      events.push(ev);
    }
    clearTimeout(handle);

    // The partial text was discarded, never replayed to the consumer.
    expect(events.some((e) => e.type === 'text_delta')).toBe(false);
    const end = events.at(-1);
    expect(end).toBeDefined();
    if (end && isSessionEnd(end)) {
      expect(end.reason).toBe('aborted');
    }
    // A salvage system note was persisted with the session.
    const last = store.messages.at(-1);
    expect(last?.role).toBe('system');
    expect(last?.content).toContain('interrupted');
  });

  it('mid-tool abort surfaces an interrupted tool result, then session_end aborted', async () => {
    const ac = new AbortController();
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 't1', name: 'read', arguments: { path: 'a.ts' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['final answer'], finishReason: 'stop' },
      ],
    });

    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [hangingTool()],
      systemPrompt: 'sys',
      abortSignal: ac.signal,
    });

    // Simulate Ctrl+C shortly after the run starts (mid-tool).
    const handle = setTimeout(() => ac.abort(), 25);

    const events: AgentEvent[] = [];
    for await (const ev of agent.run([{ role: 'user', content: 'go' }])) {
      events.push(ev);
    }
    clearTimeout(handle);

    const end = events.at(-1);
    expect(end).toBeDefined();
    if (end && isSessionEnd(end)) {
      expect(end.reason).toBe('aborted');
    }
    // The running tool failed with the interruption reason.
    const toolResult = events.find(isToolResult);
    expect(toolResult?.is_error).toBe(true);
    expect(toolResult?.output).toContain('interrupted by user');
  });

  it('per-tool timeout reports "tool call timed out" and the run continues to completion', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 't1', name: 'read', arguments: { path: 'a.ts' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['after timeout'], finishReason: 'stop' },
      ],
    });

    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [hangingTool()],
      systemPrompt: 'sys',
      toolTimeoutMs: 50,
    });

    const events: AgentEvent[] = [];
    for await (const ev of agent.run([{ role: 'user', content: 'go' }])) {
      events.push(ev);
    }

    const toolResult = events.find(isToolResult);
    expect(toolResult?.is_error).toBe(true);
    expect(toolResult?.output).toContain('timed out');

    const end = events.at(-1);
    expect(end).toBeDefined();
    if (end && isSessionEnd(end)) {
      expect(end.reason).toBe('completed');
    }
  });
});
