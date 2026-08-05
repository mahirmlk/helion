import { describe, expect, it } from 'vitest';
import { CacheStrategy } from '../src/cache.js';
import type { CompletionRequest, Message, Tool } from '../src/index.js';

const echoTool: Tool = {
  name: 'echo',
  description: 'Echo',
  parameters: { type: 'object', properties: { message: { type: 'string' } } },
  execute: async () => '',
};

function request(messages: Message[], tools: Tool[] = []): CompletionRequest {
  return { model: 'claude-sonnet-4-5', messages, tools };
}

/** A token counter that counts characters / 4, deterministic. */
const countTokens = async (text: string): Promise<number> => Math.ceil(text.length / 4);

describe('CacheStrategy.annotate', () => {
  it('returns no breakpoints when disabled', async () => {
    const strategy = new CacheStrategy({ enabled: false });
    const out = await strategy.annotate(
      request([{ role: 'system', content: 'x'.repeat(10_000) }]),
      countTokens,
    );
    expect(out.breakpoints).toEqual([]);
  });

  it('adds a system breakpoint for a large system prompt', async () => {
    const strategy = new CacheStrategy({ minCacheableTokens: 1024 });
    const out = await strategy.annotate(
      request([
        { role: 'system', content: 'x'.repeat(10_000) },
        { role: 'user', content: 'hi' },
      ]),
      countTokens,
    );
    expect(out.breakpoints).toContainEqual({ kind: 'system' });
  });

  it('skips the system breakpoint when the system prompt is too small', async () => {
    const strategy = new CacheStrategy({ minCacheableTokens: 1024 });
    const out = await strategy.annotate(
      request([
        { role: 'system', content: 'be helpful' },
        { role: 'user', content: 'hi' },
      ]),
      countTokens,
    );
    expect(out.breakpoints).not.toContainEqual({ kind: 'system' });
  });

  it('adds a tool breakpoint when tools are large enough', async () => {
    const strategy = new CacheStrategy({ minCacheableTokens: 1024 });
    const bigTool: Tool = {
      ...echoTool,
      description: 'x'.repeat(10_000),
    };
    const out = await strategy.annotate(
      request([{ role: 'user', content: 'hi' }], [bigTool]),
      countTokens,
    );
    expect(out.breakpoints).toContainEqual({ kind: 'tool', index: 0 });
  });

  it('adds a conversation breakpoint on the last non-system message', async () => {
    const strategy = new CacheStrategy({ minCacheableTokens: 1024 });
    const out = await strategy.annotate(
      request([
        { role: 'system', content: 'x'.repeat(10_000) },
        { role: 'user', content: 'y'.repeat(10_000) },
        { role: 'assistant', content: 'z'.repeat(10_000) },
      ]),
      countTokens,
    );
    expect(out.breakpoints).toContainEqual({ kind: 'message', index: 2 });
  });

  it('caps breakpoints at maxBreakpoints', async () => {
    const strategy = new CacheStrategy({ minCacheableTokens: 1024, maxBreakpoints: 2 });
    const bigTool: Tool = { ...echoTool, description: 'x'.repeat(10_000) };
    const out = await strategy.annotate(
      request(
        [
          { role: 'system', content: 'x'.repeat(10_000) },
          { role: 'user', content: 'y'.repeat(10_000) },
        ],
        [bigTool],
      ),
      countTokens,
    );
    expect(out.breakpoints.length).toBe(2);
  });

  it('respects per-prefix toggles', async () => {
    const strategy = new CacheStrategy({
      minCacheableTokens: 1024,
      cacheSystem: false,
      cacheTools: false,
      cacheConversation: true,
    });
    const out = await strategy.annotate(
      request([
        { role: 'system', content: 'x'.repeat(10_000) },
        { role: 'user', content: 'y'.repeat(10_000) },
      ]),
      countTokens,
    );
    expect(out.breakpoints).toEqual([{ kind: 'message', index: 1 }]);
  });
});
