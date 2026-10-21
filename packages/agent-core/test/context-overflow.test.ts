import { describe, expect, it } from 'vitest';
import { checkContextOverflow, estimateRequestTokens } from '../src/context-overflow.js';
import { Agent, AutoApprovePermissionEngine } from '../src/index.js';
import { EchoTool } from './fixtures/echo-tool.js';
import { NullProvider } from './fixtures/null-provider.js';

/** A provider whose window is small enough that a long history overflows it. */
class SmallWindowProvider extends NullProvider {
  override readonly capabilities = {
    toolCalling: 'native' as const,
    streaming: 'sse' as const,
    maxContextTokens: 100,
    supportsImages: false,
    supportsPromptCache: false,
  };

  /** One token per character, so the estimate is predictable. */
  override estimateTokens(text: string): number {
    return text.length;
  }
}

describe('checkContextOverflow (IMP-023)', () => {
  it('measures the request against the provider window', () => {
    const provider = new SmallWindowProvider({ scripts: [] });
    const check = checkContextOverflow({
      provider,
      messages: [{ role: 'user', content: 'x'.repeat(50) }],
      tools: [],
    });
    // 50 characters, 5% of the 100-token window kept free.
    expect(check.estimatedTokens).toBe(50);
    expect(check.limit).toBe(95);
    expect(check.overflow).toBe(false);
  });

  it('reports an overflow when the request does not fit', () => {
    const provider = new SmallWindowProvider({ scripts: [] });
    const check = checkContextOverflow({
      provider,
      messages: [{ role: 'user', content: 'x'.repeat(500) }],
      tools: [],
    });
    expect(check.overflow).toBe(true);
  });

  it('counts the tool definitions towards the request', () => {
    const provider = new SmallWindowProvider({ scripts: [] });
    const withoutTools = estimateRequestTokens(provider, [{ role: 'user', content: 'hi' }], []);
    const withTools = estimateRequestTokens(
      provider,
      [{ role: 'user', content: 'hi' }],
      [EchoTool],
    );
    expect(withTools).toBeGreaterThan(withoutTools);
  });

  it('counts an assistant tool call towards the request', () => {
    const provider = new SmallWindowProvider({ scripts: [] });
    const withoutCall = estimateRequestTokens(
      provider,
      [{ role: 'assistant', content: '', finish_reason: 'tool_use' }],
      [],
    );
    const withCall = estimateRequestTokens(
      provider,
      [
        {
          role: 'assistant',
          content: '',
          finish_reason: 'tool_use',
          tool_calls: [{ id: 'c1', name: 'echo', arguments: { message: 'hello there' } }],
        },
      ],
      [],
    );
    expect(withCall).toBeGreaterThan(withoutCall);
  });
});

describe('Agent — context overflow (IMP-023)', () => {
  it('refuses the request instead of making one that cannot fit', async () => {
    const provider = new SmallWindowProvider({ scripts: [{ textDeltas: ['never used'] }] });
    const agent = new Agent({
      provider,
      tools: [],
      permissions: new AutoApprovePermissionEngine(),
      systemPrompt: 'You are helpful.',
    });

    const events: Array<{ type: string; [k: string]: unknown }> = [];
    for await (const ev of agent.run([{ role: 'user', content: 'x'.repeat(500) }])) {
      events.push(ev as { type: string; [k: string]: unknown });
    }

    // The model was never asked.
    expect(provider.callCount).toBe(0);

    const error = events.find((e) => e.type === 'error');
    expect(error).toBeDefined();
    const errorBody = error?.error as { message?: string; code?: string } | undefined;
    expect(errorBody?.code).toBe('context_overflow');
    expect(errorBody?.message).toContain('context window');

    // Exactly one terminal event, and it says what happened.
    const terminal = events.filter((e) => e.type === 'session_end');
    expect(terminal.length).toBe(1);
    expect((terminal[0]?.reason as string) ?? '').toBe('error');
  });

  it('lets a request that fits through', async () => {
    const provider = new SmallWindowProvider({ scripts: [{ textDeltas: ['ok'] }] });
    const agent = new Agent({
      provider,
      tools: [],
      permissions: new AutoApprovePermissionEngine(),
      systemPrompt: 'x',
    });
    const events: Array<{ type: string }> = [];
    for await (const ev of agent.run([{ role: 'user', content: 'hi' }])) {
      events.push(ev as { type: string });
    }
    expect(provider.callCount).toBe(1);
    expect(events.filter((e) => e.type === 'session_end').length).toBe(1);
  });
});
