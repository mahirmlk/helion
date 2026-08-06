import { DEFAULT_AGENT } from '@helion/provider-shared';
import { describe, expect, it } from 'vitest';
import { AnthropicProvider, toCompletionChunk } from '../src/index.js';

type ClientWithAgent = { httpAgent?: unknown };

describe('AnthropicProvider — connection pooling', () => {
  it('uses the shared pooled agent by default', () => {
    const provider = new AnthropicProvider({ apiKey: 'x' });
    expect((provider as unknown as { client: ClientWithAgent }).client.httpAgent).toBe(
      DEFAULT_AGENT,
    );
  });

  it('accepts a custom http agent', () => {
    const agent = DEFAULT_AGENT;
    const provider = new AnthropicProvider({ apiKey: 'x', httpAgent: agent });
    expect((provider as unknown as { client: ClientWithAgent }).client.httpAgent).toBe(agent);
  });

  it('reuses a single client instance across calls', () => {
    const provider = new AnthropicProvider({ apiKey: 'x' });
    const first = (provider as unknown as { client: unknown }).client;
    void provider.countTokens('hello');
    expect((provider as unknown as { client: unknown }).client).toBe(first);
  });
});

describe('AnthropicProvider — exact token counting', () => {
  it('advertises supportsExactCount only when useExactCounting is enabled', () => {
    expect(new AnthropicProvider({ apiKey: 'x' }).capabilities.supportsExactCount).toBeUndefined();
    const provider = new AnthropicProvider({ apiKey: 'x', useExactCounting: true });
    expect(provider.capabilities.supportsExactCount).toBe(true);
  });

  it('returns null from countRequestTokens when useExactCounting is off', async () => {
    const provider = new AnthropicProvider({ apiKey: 'x' });
    const result = await provider.countRequestTokens({
      model: 'claude-3-5-sonnet',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    });
    expect(result).toBeNull();
  });

  it('falls back to the local estimator when the API call fails', async () => {
    const provider = new AnthropicProvider({ apiKey: 'x', useExactCounting: true });
    const result = await provider.countRequestTokens({
      model: 'claude-3-5-sonnet',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    });
    expect(result).not.toBeNull();
    expect(result).toBeGreaterThan(0);
  });

  it('uses the configured tokenizer encoding for countTokens', async () => {
    const provider = new AnthropicProvider({ apiKey: 'x', tokenizerEncoding: 'o200k' });
    await expect(provider.countTokens('Hello, world!')).resolves.toBeGreaterThan(0);
  });
});

type Block = { type: string; id?: string; name?: string; input?: unknown; text?: string };

describe('toCompletionChunk — tool-call attribution', () => {
  const received: Array<{ role: string; content: Block[] }> = [
    {
      role: 'assistant',
      content: [
        { type: 'text', text: 'thinking' },
        { type: 'tool_use', id: 'toolu_01', name: 'foo', input: { q: 'one' } },
        { type: 'tool_use', id: 'toolu_02', name: 'bar', input: { q: 'two' } },
      ],
    },
  ];

  it('attributes input_json deltas to the correct tool_use id by index', () => {
    const d1 = toCompletionChunk(
      {
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json: '{"q":' },
      },
      received,
    );
    expect(d1).toMatchObject({
      type: 'tool_call_delta',
      id: 'toolu_01',
      arguments_delta: '{"q":',
    });

    const d2 = toCompletionChunk(
      {
        type: 'content_block_delta',
        index: 2,
        delta: { type: 'input_json_delta', partial_json: '"two"}' },
      },
      received,
    );
    expect(d2).toMatchObject({
      type: 'tool_call_delta',
      id: 'toolu_02',
      arguments_delta: '"two"}',
    });
  });

  it('pairs each content_block_stop to its own tool_use (not always the last)', () => {
    const e1 = toCompletionChunk({ type: 'content_block_stop', index: 1 }, received);
    expect(e1).toMatchObject({ type: 'tool_call_end', id: 'toolu_01', name: 'foo' });
    expect(e1 && 'arguments' in e1 ? (e1 as { arguments?: unknown }).arguments : null).toEqual({
      q: 'one',
    });

    const e2 = toCompletionChunk({ type: 'content_block_stop', index: 2 }, received);
    expect(e2).toMatchObject({ type: 'tool_call_end', id: 'toolu_02', name: 'bar' });
    expect(e2 && 'arguments' in e2 ? (e2 as { arguments?: unknown }).arguments : null).toEqual({
      q: 'two',
    });
  });

  it('returns null for stops on non-tool blocks', () => {
    expect(toCompletionChunk({ type: 'content_block_stop', index: 0 }, received)).toBeNull();
    expect(toCompletionChunk({ type: 'content_block_stop', index: 99 }, received)).toBeNull();
  });
});
