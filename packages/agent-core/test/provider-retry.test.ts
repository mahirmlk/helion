import { describe, expect, it } from 'vitest';
import {
  Agent,
  AutoApprovePermissionEngine,
  isRetryableProviderMessage,
  parseRetryAfterMs,
  retryAfterMsFromHeaders,
} from '../src/index.js';
import type { CompletionChunk, CompletionRequest, ModelProvider } from '../src/provider.js';
import type { Tool } from '../src/types.js';

/** Yields a scripted chunk sequence per call, tracking call count. */
class ScriptedChunkProvider implements ModelProvider {
  readonly id = 'custom' as const;
  readonly model = 'null/retry';
  readonly capabilities = {
    toolCalling: 'native' as const,
    streaming: 'sse' as const,
    maxContextTokens: 200_000,
    supportsImages: true,
    supportsPromptCache: false,
  };
  callCount = 0;

  constructor(private readonly scripts: CompletionChunk[][]) {}

  async *complete(_req: CompletionRequest): AsyncIterable<CompletionChunk> {
    this.callCount += 1;
    const script = this.scripts[this.callCount - 1] ?? [];
    yield* script;
  }

  estimateTokens(_text: string): number {
    return 0;
  }

  async countTokens(_text: string): Promise<number> {
    return 0;
  }
}

function retryableError(retryAfterMs?: number): CompletionChunk {
  return {
    type: 'error',
    error: {
      message: 'Rate limit exceeded',
      code: '429',
      retryable: true,
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    },
  };
}

function permanentError(): CompletionChunk {
  return { type: 'error', error: { message: 'bad request', code: '400' } };
}

function okTurn(): CompletionChunk[] {
  return [
    { type: 'message_start' },
    { type: 'text_delta', text: 'recovered' },
    { type: 'message_end', finish_reason: 'stop' },
  ];
}

async function runAgent(provider: ModelProvider, tools: Tool[] = []) {
  const agent = new Agent({
    permissions: new AutoApprovePermissionEngine(),
    provider,
    tools,
    systemPrompt: 'x',
  });
  const events: unknown[] = [];
  for await (const ev of agent.run([{ role: 'user', content: 'hi' }])) {
    events.push(ev);
  }
  return events;
}

describe('provider retry contract', () => {
  it('uses narrow transient-message matching and parses Retry-After values', () => {
    expect(isRetryableProviderMessage('connection reset by peer')).toBe(true);
    expect(isRetryableProviderMessage('The rate limit configuration is invalid')).toBe(false);
    expect(isRetryableProviderMessage('network policy rejected this request')).toBe(false);
    expect(parseRetryAfterMs('1.25')).toBe(1250);
    expect(parseRetryAfterMs('Thu, 01 Jan 1970 00:00:02 GMT', 1000)).toBe(1000);
    expect(parseRetryAfterMs('invalid')).toBeUndefined();
    expect(retryAfterMsFromHeaders({ 'Retry-After': '0.5' })).toBe(500);
    expect(retryAfterMsFromHeaders({})).toBeUndefined();
  });

  it('retries a retryable error chunk that arrives before any content', async () => {
    const provider = new ScriptedChunkProvider([[retryableError()], okTurn()]);
    const events = await runAgent(provider);
    expect(provider.callCount).toBe(2);
    const end = events.at(-1) as { type: string; reason?: string };
    expect(end.type).toBe('session_end');
    expect(end.reason).toBe('completed');
    expect(events.some((e) => (e as { type: string }).type === 'error')).toBe(false);
  });

  it('does not retry before an over-budget Retry-After deadline', async () => {
    const provider = new ScriptedChunkProvider([[retryableError(60_001)], okTurn()]);
    const events = await runAgent(provider);

    expect(provider.callCount).toBe(1);
    expect(events.some((event) => (event as { type: string }).type === 'error')).toBe(true);
  });

  it('does not retry once content chunks have already been yielded', async () => {
    const provider = new ScriptedChunkProvider([
      [{ type: 'message_start' }, { type: 'text_delta', text: 'partial ' }, retryableError()],
      okTurn(),
    ]);
    const events = await runAgent(provider);
    expect(provider.callCount).toBe(1);
    const end = events.at(-1) as { type: string; reason?: string };
    expect(end.type).toBe('session_end');
    expect(end.reason).toBe('error');
  });

  it('never executes a tool call whose stream ends before tool_call_end', async () => {
    let sideEffects = 0;
    const tool: Tool = {
      name: 'side_effect',
      description: 'records a side effect',
      parameters: { type: 'object' },
      execute: async () => {
        sideEffects += 1;
        return { type: 'text', text: 'executed' };
      },
    };
    const provider = new ScriptedChunkProvider([
      [
        { type: 'message_start' },
        { type: 'tool_call_start', id: 'partial', name: 'side_effect' },
        { type: 'tool_call_delta', id: 'partial', arguments_delta: '{"value":' },
        { type: 'message_end', finish_reason: 'tool_use' },
      ],
      okTurn(),
    ]);

    const events = await runAgent(provider, [tool]);

    expect(sideEffects).toBe(0);
    expect(events.some((event) => (event as { type: string }).type === 'tool_result')).toBe(false);
    expect(provider.callCount).toBe(1);
  });

  it('does not retry a non-retryable error chunk', async () => {
    const provider = new ScriptedChunkProvider([[permanentError()], okTurn()]);
    const events = await runAgent(provider);
    expect(provider.callCount).toBe(1);
    const end = events.at(-1) as { type: string; reason?: string };
    expect(end.type).toBe('session_end');
    expect(end.reason).toBe('error');
  });

  it('surfaces the error chunk after exhausting retries', async () => {
    const provider = new ScriptedChunkProvider([
      [retryableError()],
      [retryableError()],
      [retryableError()],
      [retryableError()],
    ]);
    const events = await runAgent(provider);
    // 1 initial attempt + 3 retries
    expect(provider.callCount).toBe(4);
    expect(events.some((e) => (e as { type: string }).type === 'error')).toBe(true);
    const end = events.at(-1) as { type: string; reason?: string };
    expect(end.type).toBe('session_end');
    expect(end.reason).toBe('error');
  });

  it('retries a stream that stalls with no chunks (idle watchdog)', async () => {
    const prevIdle = process.env.HELION_STREAM_IDLE_MS;
    process.env.HELION_STREAM_IDLE_MS = '50';
    try {
      const provider = new ScriptedChunkProvider([[], okTurn()]);
      const originalComplete = provider.complete.bind(provider);
      let attempt = 0;
      provider.complete = (req: CompletionRequest) => {
        attempt += 1;
        if (attempt > 1) return originalComplete(req);
        return (async function* (): AsyncIterable<CompletionChunk> {
          yield { type: 'message_start' };
          // Like a real SDK stream, hang until the request signal aborts.
          await new Promise((_resolve, reject) => {
            if (req.signal.aborted) {
              reject(new Error('This operation was aborted'));
              return;
            }
            req.signal.addEventListener(
              'abort',
              () => reject(new Error('This operation was aborted')),
              { once: true },
            );
          });
        })();
      };
      const events = await runAgent(provider);
      expect(attempt).toBe(2);
      const end = events.at(-1) as { type: string; reason?: string };
      expect(end.type).toBe('session_end');
      expect(end.reason).toBe('completed');
    } finally {
      if (prevIdle === undefined) process.env.HELION_STREAM_IDLE_MS = undefined;
      else process.env.HELION_STREAM_IDLE_MS = prevIdle;
    }
  });
});
