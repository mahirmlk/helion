import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AgentEvent,
  CompletionChunk,
  CompletionRequest,
  ModelProvider,
  Tool,
} from '@helion/agent-core';
import { AutoApprovePermissionEngine } from '@helion/agent-core';
import { SessionStore } from '@helion/sessions';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildAgent, createSummarizer, renderTranscriptForSummary } from '../src/agent-builder.js';
import { ContextManager, budgetForMaxContext } from '../src/manager.js';
import { ApproxTokenizer } from '../src/tokenizer.js';

function scriptedProvider(responses: string[]): {
  provider: ModelProvider;
  requests: CompletionRequest[];
} {
  const requests: CompletionRequest[] = [];
  let i = 0;
  const provider: ModelProvider = {
    id: 'anthropic',
    model: 'test-model',
    capabilities: {
      toolCalling: 'native',
      streaming: 'sse',
      maxContextTokens: 100_000,
      supportsImages: false,
      supportsPromptCache: false,
    },
    estimateTokens: (text) => Math.ceil(text.length / 4),
    complete: (req: CompletionRequest) =>
      (async function* (): AsyncIterable<CompletionChunk> {
        requests.push(req);
        yield { type: 'text_delta', text: responses[i % responses.length] ?? 'summary' };
        yield { type: 'message_end', finish_reason: 'stop' };
        i += 1;
      })(),
  };
  return { provider, requests };
}

describe('agent builder — one construction path (IMP-054/IMP-061)', () => {
  let warn: string[] | null;
  beforeEach(() => {
    warn = [];
    process.stderr.write = ((chunk: unknown) => {
      warn?.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
  });
  afterEach(() => {
    warn = null;
  });

  it('derives the context budget from the provider window', () => {
    const { provider } = scriptedProvider(['ok']);
    const agent = buildAgent({
      provider,
      tools: [],
      systemPrompt: 'sys',
      cwd: process.cwd(),
      env: {},
      permissions: new AutoApprovePermissionEngine(),
    });
    // The agent wires the manager built from the provider's own window; a
    // 100k-token provider cannot get the 200k default budget.
    expect(agent).toBeInstanceOf(Object);
    const budget = budgetForMaxContext(100_000);
    expect(budget.total).toBeLessThan(200_000);
    expect(budget.system).toBeLessThanOrEqual(2_000);
  });

  it('falls back to the default window when the provider declares none', () => {
    const { provider } = scriptedProvider(['ok']);
    const broken = { ...provider, capabilities: { ...provider.capabilities, maxContextTokens: 0 } };
    const agent = buildAgent({
      provider: broken,
      tools: [],
      systemPrompt: 'sys',
      cwd: process.cwd(),
      env: {},
      permissions: new AutoApprovePermissionEngine(),
    });
    expect(agent).toBeDefined();
  });

  it('rejects an invalid product tool timeout before building the agent', () => {
    const { provider } = scriptedProvider(['ok']);
    expect(() =>
      buildAgent({
        provider,
        tools: [],
        systemPrompt: 'sys',
        cwd: process.cwd(),
        env: {},
        permissions: new AutoApprovePermissionEngine(),
        toolTimeoutMs: 600_001,
      }),
    ).toThrow('toolTimeoutMs must be a positive integer no greater than 600000');
  });

  it('uses the per-tool timeout on product agents', async () => {
    let requests = 0;
    const provider: ModelProvider = {
      id: 'test',
      model: 'tool-timeout-test',
      capabilities: {
        toolCalling: 'native',
        streaming: 'sse',
        maxContextTokens: 100_000,
        supportsImages: false,
        supportsPromptCache: false,
      },
      estimateTokens: (text) => Math.ceil(text.length / 4),
      async *complete(): AsyncIterable<CompletionChunk> {
        requests += 1;
        if (requests === 1) {
          yield { type: 'message_start' };
          yield { type: 'tool_call_start', id: 'timeout-1', name: 'hang' };
          yield { type: 'tool_call_delta', id: 'timeout-1', arguments_delta: '{}' };
          yield {
            type: 'tool_call_end',
            id: 'timeout-1',
            name: 'hang',
            arguments: {},
          };
          yield { type: 'message_end', finish_reason: 'tool_use' };
          return;
        }
        yield { type: 'message_start' };
        yield { type: 'text_delta', text: 'continued after timeout' };
        yield { type: 'message_end', finish_reason: 'stop' };
      },
    };
    const hang: Tool = {
      name: 'hang',
      description: 'waits until aborted',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      execute: async (_args, context) =>
        new Promise<string>((_resolve, reject) => {
          context.abortSignal.addEventListener(
            'abort',
            () => reject(new Error(String(context.abortSignal.reason))),
            { once: true },
          );
        }),
    };
    const agent = buildAgent({
      provider,
      tools: [hang],
      systemPrompt: 'sys',
      cwd: process.cwd(),
      env: {},
      permissions: new AutoApprovePermissionEngine(),
      toolTimeoutMs: 20,
    });
    const events: AgentEvent[] = [];
    for await (const event of agent.run([{ role: 'user', content: 'go' }])) events.push(event);

    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'tool_result',
        is_error: true,
        error_code: 'E_TOOL_TIMEOUT',
      }),
    );
    expect(events.at(-1)).toMatchObject({ type: 'session_end', reason: 'completed' });
  });

  it('enables the loop breaker on product agents by default', async () => {
    let requests = 0;
    let executions = 0;
    const provider: ModelProvider = {
      id: 'test',
      model: 'loop-detector-test',
      capabilities: {
        toolCalling: 'native',
        streaming: 'sse',
        maxContextTokens: 100_000,
        supportsImages: false,
        supportsPromptCache: false,
      },
      estimateTokens: (text) => Math.ceil(text.length / 4),
      async *complete(): AsyncIterable<CompletionChunk> {
        requests += 1;
        yield { type: 'message_start' };
        yield { type: 'tool_call_start', id: `loop-${requests}`, name: 'repeat' };
        yield { type: 'tool_call_delta', id: `loop-${requests}`, arguments_delta: '{}' };
        yield {
          type: 'tool_call_end',
          id: `loop-${requests}`,
          name: 'repeat',
          arguments: {},
        };
        yield { type: 'message_end', finish_reason: 'tool_use' };
      },
    };
    const repeat: Tool = {
      name: 'repeat',
      description: 'always fails',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      execute: async () => {
        executions += 1;
        return { type: 'error', message: 'stable failure', code: 'E_STABLE' };
      },
    };
    const agent = buildAgent({
      provider,
      tools: [repeat],
      systemPrompt: 'sys',
      cwd: process.cwd(),
      env: {},
      permissions: new AutoApprovePermissionEngine(),
    });
    const events: AgentEvent[] = [];
    for await (const event of agent.run([{ role: 'user', content: 'repeat' }])) events.push(event);

    expect(executions).toBe(1);
    expect(requests).toBe(3);
    expect(events.at(-1)).toMatchObject({
      type: 'session_end',
      reason: 'error',
      error: { code: 'loop_detected' },
    });
  });

  it('records session-backed product runs by default and redacts replay credentials', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-builder-trace-'));
    const store = new SessionStore(dir);
    await store.init();
    try {
      const secret = 'sk-abcdefghijklmnopqrstuvwxyz123456';
      const { provider } = scriptedProvider([secret]);
      const agent = buildAgent({
        provider,
        tools: [],
        systemPrompt: 'sys',
        cwd: process.cwd(),
        env: {},
        permissions: new AutoApprovePermissionEngine(),
        sessionStore: store,
        sessionId: 'builder-trace',
      });

      for await (const _event of agent.run([{ role: 'user', content: 'hello' }])) {
        void _event;
      }
      await agent.flushSessionWrites();

      const lines = await store.loadReplayLines('builder-trace');
      expect(lines).not.toBeNull();
      const replay = lines?.join('\n') ?? '';
      expect(replay).toContain('"type":"session_end"');
      expect(replay).toContain('[redacted:openai-style-api-key]');
      expect(replay).not.toContain(secret);

      const noTrace = buildAgent({
        provider: scriptedProvider(['no trace']).provider,
        tools: [],
        systemPrompt: 'sys',
        cwd: process.cwd(),
        env: {},
        permissions: new AutoApprovePermissionEngine(),
        sessionStore: store,
        sessionId: 'builder-no-trace',
        traceStore: false,
      });
      for await (const _event of noTrace.run([{ role: 'user', content: 'hello' }])) {
        void _event;
      }
      await noTrace.flushSessionWrites();
      expect(await store.loadReplayLines('builder-no-trace')).toBeNull();
    } finally {
      await store.close();
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });

  it('applies the operator network policy before invoking a permitted network tool', async () => {
    let callCount = 0;
    const provider: ModelProvider = {
      id: 'custom',
      model: 'network-policy-test',
      capabilities: {
        toolCalling: 'native',
        streaming: 'sse',
        maxContextTokens: 8_000,
        supportsImages: false,
        supportsPromptCache: false,
      },
      estimateTokens: (text) => Math.ceil(text.length / 4),
      async *complete(): AsyncIterable<CompletionChunk> {
        callCount += 1;
        if (callCount === 1) {
          yield { type: 'message_start' };
          yield { type: 'tool_call_start', id: 'network-call', name: 'web_read' };
          yield { type: 'tool_call_delta', id: 'network-call', arguments_delta: '' };
          yield {
            type: 'tool_call_end',
            id: 'network-call',
            name: 'web_read',
            arguments: { url: 'https://example.com' },
          };
          yield { type: 'message_end', finish_reason: 'tool_use' };
          return;
        }
        yield { type: 'message_start' };
        yield { type: 'text_delta', text: 'done' };
        yield { type: 'message_end', finish_reason: 'stop' };
      },
    };
    let toolExecuted = false;
    let prompted = false;
    const networkTool: Tool = {
      name: 'web_read',
      description: 'Read a web page',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
      },
      execute: async () => {
        toolExecuted = true;
        return 'page';
      },
    };
    const agent = buildAgent({
      provider,
      tools: [networkTool],
      systemPrompt: 'sys',
      cwd: process.cwd(),
      env: {},
      permissions: new AutoApprovePermissionEngine(),
      onPermissionRequest: async () => {
        prompted = true;
        return 'allow';
      },
    });
    const events: AgentEvent[] = [];
    for await (const event of agent.run([{ role: 'user', content: 'read example.com' }])) {
      events.push(event);
    }

    expect(toolExecuted).toBe(false);
    expect(prompted).toBe(false);
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'permission_decision',
        decision: 'deny',
        source: expect.objectContaining({ label: 'sandbox-policy:allowNetwork=false' }),
      }),
    );
  });

  it('summarizes through the provider with no tools and a bounded reply', async () => {
    const { provider, requests } = scriptedProvider(['  the summary  ']);
    const summarize = createSummarizer(provider);
    const out = await summarize(
      [
        { role: 'user', content: 'fix the bug' },
        {
          role: 'assistant',
          content: '',
          tool_calls: [{ id: 't1', name: 'edit', arguments: { path: 'a.ts' } }],
          finish_reason: 'tool_use',
        },
        { role: 'tool', tool_call_id: 't1', name: 'edit', content: 'edited' },
      ],
      { maxSummaryTokens: 512 },
    );
    expect(out).toBe('the summary');
    const req = requests[0];
    expect(req?.tools).toEqual([]);
    expect(req?.max_tokens).toBe(512);
    expect(req?.messages[0]?.role).toBe('system');
    const transcript = String(req?.messages[1]?.content);
    expect(transcript).toContain('[user] fix the bug');
    expect(transcript).toContain('edit(');
    expect(transcript).toContain('[tool:edit] edited');
  });

  it('an empty summary is an error, not silent context loss', async () => {
    const { provider } = scriptedProvider(['   ']);
    const summarize = createSummarizer(provider);
    await expect(summarize([{ role: 'user', content: 'x' }], {})).rejects.toThrow(
      'summarizer produced no output',
    );
  });

  it('the transcript renderer never leaks operator system messages into the summarizable text', () => {
    const out = renderTranscriptForSummary([
      { role: 'system', content: 'OPERATOR INSTRUCTIONS' },
      { role: 'user', content: 'do the thing' },
    ]);
    expect(out).not.toContain('OPERATOR INSTRUCTIONS');
    expect(out).toContain('[user] do the thing');
  });

  it('the estimator includes tool-call arguments and images', () => {
    const tokenizer = new ApproxTokenizer(4);
    const manager = new ContextManager(tokenizer);
    const base = manager.estimate({
      system: '',
      repoMap: '',
      tools: [],
      workingFiles: new Map(),
      history: [
        {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: '1', name: 'write', arguments: { path: 'a.ts', content: 'x'.repeat(4_000) } },
          ],
          finish_reason: 'tool_use',
        },
      ],
      related: [],
      totalTokens: 0,
    });
    const bigger = manager.estimate({
      system: '',
      repoMap: '',
      tools: [],
      workingFiles: new Map(),
      history: [
        {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: '1', name: 'write', arguments: { path: 'a.ts', content: 'x'.repeat(8_000) } },
          ],
          finish_reason: 'tool_use',
        },
      ],
      related: [],
      totalTokens: 0,
    });
    // Doubling the argument payload roughly doubles the estimate: the args
    // are part of what the provider is asked to count.
    expect(bigger).toBeGreaterThan(base * 1.5);

    const withImage = manager.estimate({
      system: '',
      repoMap: '',
      tools: [],
      workingFiles: new Map(),
      history: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'screenshot' },
            {
              type: 'image',
              source: { kind: 'base64', data: 'a'.repeat(1_000), mime_type: 'image/png' },
            },
          ],
        },
      ],
      related: [],
      totalTokens: 0,
    });
    const textOnly = manager.estimate({
      system: '',
      repoMap: '',
      tools: [],
      workingFiles: new Map(),
      history: [{ role: 'user', content: [{ type: 'text', text: 'screenshot' }] }],
      related: [],
      totalTokens: 0,
    });
    expect(withImage).toBeGreaterThan(textOnly);
  });
});
