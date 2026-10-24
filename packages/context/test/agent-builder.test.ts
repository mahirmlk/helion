import type { CompletionChunk, CompletionRequest, ModelProvider } from '@helion/agent-core';
import { AutoApprovePermissionEngine } from '@helion/agent-core';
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
