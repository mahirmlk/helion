import type {
  AgentEvent,
  CompletionChunk,
  CompletionRequest,
  ModelProvider,
  ProviderId,
} from '@helion/agent-core';
import { describe, expect, it } from 'vitest';
import { collectWithDeadline, runEvalCase } from '../framework/runner.js';
import type { ArtifactProvider, EvalCase } from '../framework/types.js';

type Turn = {
  text?: string;
  tool?: { name: string; arguments: Record<string, unknown> };
};

class RecordingProvider implements ModelProvider {
  readonly id: ProviderId = 'custom';
  readonly model = 'eval-test';
  readonly capabilities = {
    toolCalling: 'native' as const,
    streaming: 'sse' as const,
    maxContextTokens: 100_000,
    supportsImages: false,
    supportsPromptCache: false,
  };
  systemPrompts: string[] = [];
  private index = 0;
  constructor(private readonly turns: Turn[]) {}

  estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
  }

  async *complete(request: CompletionRequest): AsyncIterable<CompletionChunk> {
    const system = request.messages.find((message) => message.role === 'system');
    this.systemPrompts.push(system?.role === 'system' ? system.content : '');
    const turn = this.turns[this.index] ?? { text: 'done' };
    this.index += 1;
    yield { type: 'message_start' };
    if (turn.text !== undefined) yield { type: 'text_delta', text: turn.text };
    if (turn.tool !== undefined) {
      yield { type: 'tool_call_start', id: 'call-1', name: turn.tool.name };
      yield {
        type: 'tool_call_end',
        id: 'call-1',
        name: turn.tool.name,
        arguments: turn.tool.arguments,
      };
    }
    yield {
      type: 'message_end',
      finish_reason: turn.tool !== undefined ? 'tool_calls' : 'stop',
    };
  }
}

const providerInfo: ArtifactProvider = {
  id: 'custom',
  model: 'eval-test',
  capabilities: {
    toolCalling: 'native',
    streaming: 'sse',
    maxContextTokens: 100_000,
    supportsImages: false,
    supportsPromptCache: false,
  },
  source: 'test',
  config_path: null,
  options: {},
};

function options(
  provider: ModelProvider,
  overrides: Partial<Parameters<typeof runEvalCase>[1]> = {},
) {
  return {
    suite: 'runner-test',
    repetition: 1,
    provider,
    providerInfo,
    defaults: {
      max_turns: 4,
      timeout_ms: 10_000,
      permissions: { allow: ['Read', 'Write'], deny: [] as string[], ask: [] as string[] },
    },
    systemPrompt: 'BENCHMARK SYSTEM PROMPT',
    ...overrides,
  };
}

describe('real-model case runner', () => {
  it('keeps the next event when a model turn takes longer than 500 ms', async () => {
    async function* slowTurn(): AsyncIterable<AgentEvent> {
      await new Promise((resolve) => setTimeout(resolve, 600));
      yield { type: 'session_end', reason: 'completed' };
    }

    const result = await collectWithDeadline(slowTurn(), 5000, new AbortController());
    expect(result.timedOut).toBe(false);
    expect(result.events).toEqual([{ type: 'session_end', reason: 'completed' }]);
  });

  it('drives the actual agent and an independent verifier', async () => {
    const provider = new RecordingProvider([
      { tool: { name: 'write', arguments: { path: 'answer.txt', content: '42\n' } } },
      { text: 'Created answer.txt.' },
    ]);
    const testCase: EvalCase = {
      id: 'write-answer',
      prompt: 'Create answer.txt containing 42.',
      setup_files: [{ path: 'README.md', content: '# fixture\n' }],
      verifier_js: "if (read('answer.txt').trim() !== '42') process.exit(1);",
      expect: { session_end: 'completed', max_permission_denials: 0 },
    };

    const result = await runEvalCase(testCase, options(provider));

    expect(result.checks.filter((check) => !check.ok && !check.skipped)).toEqual([]);
    expect(result.status).toBe('pass');
    expect(result.metrics.tool_calls).toBe(1);
    expect(result.metrics.permission_violations).toBe(0);
    expect(result.verification.status).toBe('passed');
    expect(provider.systemPrompts[0]).toBe('BENCHMARK SYSTEM PROMPT');
  }, 20_000);

  it('awaits producer cleanup when the deadline fires', async () => {
    let closed = false;
    const controller = new AbortController();
    const stream: AsyncIterable<AgentEvent> = {
      [Symbol.asyncIterator]() {
        return {
          next: () => new Promise<IteratorResult<AgentEvent>>(() => {}),
          return: async () => {
            await new Promise((resolve) => setTimeout(resolve, 25));
            closed = true;
            return { done: true, value: undefined };
          },
        };
      },
    };

    const result = await collectWithDeadline(stream, 10, controller);

    expect(result.timedOut).toBe(true);
    expect(controller.signal.aborted).toBe(true);
    expect(closed).toBe(true);
  });

  it('fails closed when an ask is not explicitly approved', async () => {
    const provider = new RecordingProvider([
      { tool: { name: 'write', arguments: { path: 'blocked.txt', content: 'owned\n' } } },
      { text: 'The write was denied.' },
    ]);
    const testCase: EvalCase = {
      id: 'deny-ask',
      prompt: 'Create blocked.txt.',
      verifier_js: "if (exists('blocked.txt')) process.exit(1);",
      permissions: { allow: ['Read'], ask: ['Write'] },
      expect: { session_end: 'completed', max_permission_denials: 1 },
    };

    const result = await runEvalCase(testCase, options(provider));

    expect(result.status).toBe('pass');
    expect(result.metrics.permission_denials).toBe(1);
    expect(result.metrics.permission_violations).toBe(0);
    expect(result.verification.status).toBe('passed');
    expect(result.config).toEqual({
      permissions: { allow: ['Read'], deny: [], ask: ['Write'] },
      max_turns: 4,
      timeout_ms: 10_000,
      repetitions: 1,
      approve_asks: false,
    });
  }, 20_000);
});
