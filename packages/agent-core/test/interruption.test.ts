import type { SessionStore } from '@helion/sessions';
import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '../src/events.js';
import {
  Agent,
  AutoApprovePermissionEngine,
  createReviewTool,
  createSubagentTool,
} from '../src/index.js';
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

class ReviewWaitingProvider implements ModelProvider {
  readonly id = 'custom' as const;
  readonly model = 'null/review-wait';
  readonly capabilities = {
    toolCalling: 'native' as const,
    streaming: 'sse' as const,
    maxContextTokens: 200_000,
    supportsImages: true,
    supportsPromptCache: false,
  };

  started!: () => void;
  readonly startedSignal = new Promise<void>((resolve) => {
    this.started = resolve;
  });
  receivedSignal: AbortSignal | undefined;

  async *complete(request: CompletionRequest): AsyncIterable<CompletionChunk> {
    this.receivedSignal = request.signal;
    yield { type: 'message_start' };
    this.started();
    await new Promise<void>((resolve) => {
      if (request.signal.aborted) return resolve();
      request.signal.addEventListener('abort', () => resolve(), { once: true });
    });
    throw new Error('review provider interrupted');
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

  it('propagates a parent timeout to the reviewer provider', async () => {
    const reviewerProvider = new ReviewWaitingProvider();
    const parentProvider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'review', name: 'review', arguments: { target: 'diff' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['parent resumed'], finishReason: 'stop' },
      ],
    });
    const agent = new Agent({
      provider: parentProvider,
      tools: [createReviewTool({ tools: [], provider: reviewerProvider })],
      permissions: new AutoApprovePermissionEngine(),
      systemPrompt: 'sys',
      toolTimeoutMs: 50,
    });

    const run = (async () => {
      const events: AgentEvent[] = [];
      for await (const event of agent.run([{ role: 'user', content: 'review the diff' }])) {
        events.push(event);
      }
      return events;
    })();
    await reviewerProvider.startedSignal;
    const events = await run;

    expect(reviewerProvider.receivedSignal?.aborted).toBe(true);
    expect(events.find(isToolResult)).toMatchObject({
      type: 'tool_result',
      is_error: true,
      error_code: 'E_TOOL_TIMEOUT',
    });
  });

  it('propagates a parent abort to the reviewer provider', async () => {
    const reviewerProvider = new ReviewWaitingProvider();
    const parentProvider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'review', name: 'review', arguments: { target: 'diff' } }],
          finishReason: 'tool_use',
        },
      ],
    });
    const controller = new AbortController();
    const agent = new Agent({
      provider: parentProvider,
      tools: [createReviewTool({ tools: [], provider: reviewerProvider })],
      permissions: new AutoApprovePermissionEngine(),
      systemPrompt: 'sys',
      abortSignal: controller.signal,
    });

    const run = (async () => {
      const events: AgentEvent[] = [];
      for await (const event of agent.run([{ role: 'user', content: 'review the diff' }])) {
        events.push(event);
      }
      return events;
    })();
    await reviewerProvider.startedSignal;
    controller.abort();
    const events = await run;

    expect(reviewerProvider.receivedSignal?.aborted).toBe(true);
    expect(events.find(isToolResult)).toMatchObject({
      type: 'tool_result',
      is_error: true,
      error_code: 'E_TOOL_ABORTED',
    });
    expect(events.at(-1)).toMatchObject({ type: 'session_end', reason: 'aborted' });
  });

  it.each(['timeout', 'abort'] as const)(
    'revokes a delegated effect after parent %s',
    async (cause) => {
      let markStarted!: () => void;
      let releaseChild!: () => void;
      let recordAttempt!: (authorized: boolean) => void;
      const started = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      const release = new Promise<void>((resolve) => {
        releaseChild = resolve;
      });
      const attempted = new Promise<boolean>((resolve) => {
        recordAttempt = resolve;
      });
      const childTool: Tool = {
        name: 'child_effect',
        description: 'A delayed child effect',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        authorizeEffectAtExecution: true,
        execute: async (_args, ctx) => {
          markStarted();
          await release;
          const action = ctx.approvedActions?.[0];
          const authorized =
            action !== undefined && (await (ctx.authorizeEffect?.(action) ?? false));
          recordAttempt(authorized);
          return 'child finished';
        },
      };
      const childProvider = new NullProvider({
        scripts: [
          {
            toolCalls: [{ id: 'child-call', name: 'child_effect', arguments: {} }],
            finishReason: 'tool_use',
          },
          { textDeltas: ['child done'], finishReason: 'stop' },
        ],
      });
      const parentProvider = new NullProvider({
        scripts: [
          {
            toolCalls: [{ id: 'delegate', name: 'subagent', arguments: { task: 'run child' } }],
            finishReason: 'tool_use',
          },
          { textDeltas: ['parent done'], finishReason: 'stop' },
        ],
      });
      const controller = new AbortController();
      const agent = new Agent({
        permissions: new AutoApprovePermissionEngine(),
        provider: parentProvider,
        tools: [createSubagentTool({ tools: [childTool], provider: childProvider })],
        systemPrompt: 'sys',
        abortSignal: controller.signal,
        ...(cause === 'timeout' ? { toolTimeoutMs: 500 } : {}),
      });

      const run = (async () => {
        const events: AgentEvent[] = [];
        for await (const event of agent.run([{ role: 'user', content: 'delegate' }])) {
          events.push(event);
        }
        return events;
      })();
      await started;
      if (cause === 'abort') controller.abort();
      await run;
      releaseChild();

      await expect(attempted).resolves.toBe(false);
    },
  );
});
