import { describe, expect, it } from 'vitest';
import {
  type CompletionChunk,
  type ModelProvider,
  PlanAgent,
  type ProviderCapabilities,
  type ProviderId,
} from '../src/index.js';

function makeProvider(emit: () => AsyncIterable<CompletionChunk>): ModelProvider {
  return {
    id: 'anthropic' as ProviderId,
    model: 'test',
    capabilities: {
      toolCalling: 'native',
      streaming: 'sse',
      maxContextTokens: 100_000,
      supportsImages: false,
      supportsPromptCache: false,
    } satisfies ProviderCapabilities,
    complete: emit,
    countTokens: async () => 0,
  };
}

async function collectEvents<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of iter) out.push(x);
  return out;
}

describe('PlanAgent', () => {
  it('yields a plan_proposed event instead of executing tools', async () => {
    const provider = makeProvider(async function* () {
      yield { type: 'message_start' };
      yield { type: 'text_delta', text: 'I will do this.' };
      yield {
        type: 'tool_call_start',
        id: 'call_1',
        name: 'read',
      };
      yield {
        type: 'tool_call_end',
        id: 'call_1',
        name: 'read',
        arguments: { path: 'foo' },
      };
      yield {
        type: 'message_end',
        finish_reason: 'tool_use',
        usage: { input_tokens: 10, output_tokens: 5 },
      };
    });

    const agent = new PlanAgent({
      provider,
      tools: [
        {
          name: 'read',
          description: 'r',
          parameters: { type: 'object', properties: { path: { type: 'string' } } },
          execute: async () => 'should never run',
        },
      ],
      systemPrompt: 'sys',
    });
    const events = await collectEvents(agent.run([{ role: 'user', content: 'go' }]));
    const types = events.map((e) => e.type);
    expect(types).toContain('plan_proposed');
    expect(types).toContain('session_end');
    const planEv = events.find((e) => e.type === 'plan_proposed');
    expect(planEv).toBeDefined();
    if (planEv?.type === 'plan_proposed') {
      expect(planEv.steps[0]?.tool).toBe('read');
      expect(planEv.steps[0]?.args).toEqual({ path: 'foo' });
    }
    const toolResult = events.find((e) => e.type === 'tool_result');
    expect(toolResult).toBeUndefined();
  });

  it('emits finish_reason: plan and session_end reason: plan', async () => {
    const provider = makeProvider(async function* () {
      yield { type: 'message_start' };
      yield { type: 'tool_call_start', id: 'c1', name: 'noop' };
      yield { type: 'tool_call_end', id: 'c1', name: 'noop', arguments: {} };
      yield { type: 'message_end', finish_reason: 'tool_use' };
    });
    const agent = new PlanAgent({
      provider,
      tools: [
        {
          name: 'noop',
          description: 'n',
          parameters: { type: 'object' },
          execute: async () => '',
        },
      ],
      systemPrompt: 's',
    });
    const events = await collectEvents(agent.run([{ role: 'user', content: 'go' }]));
    const msgEnds = events.filter((e) => e.type === 'message_end');
    const last = msgEnds[msgEnds.length - 1];
    expect(last).toBeDefined();
    if (last?.type === 'message_end') {
      expect(last.finish_reason).toBe('plan');
    }
    const end = events.find((e) => e.type === 'session_end');
    expect(end).toBeDefined();
    if (end?.type === 'session_end') {
      expect(end.reason).toBe('plan');
    }
  });
});
