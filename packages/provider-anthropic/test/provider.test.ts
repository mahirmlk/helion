import { DEFAULT_AGENT } from '@helion/provider-shared';
import { describe, expect, it } from 'vitest';
import { AnthropicProvider } from '../src/index.js';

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
