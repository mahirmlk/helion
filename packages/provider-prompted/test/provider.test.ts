import type {
  CompletionChunk,
  CompletionRequest,
  ModelProvider,
  ProviderId,
  Tool,
} from '@helion/agent-core';
import { Agent, AutoApprovePermissionEngine } from '@helion/agent-core';
import { describe, expect, it } from 'vitest';
import { PromptedProvider } from '../src/provider.js';

class ScriptedTextProvider implements ModelProvider {
  readonly id: ProviderId = 'custom';
  readonly model = 'scripted/text';
  readonly capabilities = {
    toolCalling: 'none' as const,
    streaming: 'sse' as const,
    maxContextTokens: 8000,
    supportsImages: false,
    supportsPromptCache: false,
  };
  public callCount = 0;
  public requests: CompletionRequest[] = [];
  constructor(private readonly responses: string[]) {}
  async *complete(req: CompletionRequest): AsyncIterable<CompletionChunk> {
    this.requests.push(req);
    const text = this.responses[this.callCount] ?? '';
    this.callCount += 1;
    yield { type: 'message_start' };
    for (const ch of text) {
      yield { type: 'text_delta', text: ch };
    }
    yield { type: 'message_end', finish_reason: 'stop' };
  }
  estimateTokens(_text: string): number {
    return 0;
  }

  async countTokens(_text: string): Promise<number> {
    return 0;
  }
}

const echoTool: Tool = {
  name: 'echo',
  description: 'echo',
  parameters: {
    type: 'object',
    properties: { message: { type: 'string' } },
    required: ['message'],
  },
  execute: async () => '',
};

async function collect(
  provider: PromptedProvider,
  messages = [{ role: 'user' as const, content: 'go' }],
) {
  const events: unknown[] = [];
  for await (const ev of provider.complete({
    model: 'scripted',
    messages,
    tools: [echoTool],
    max_tokens: 1024,
  })) {
    events.push(ev);
  }
  return events;
}

describe('PromptedProvider — parses a well-formed tool call', () => {
  it('yields tool_call_start + tool_call_end + message_end(tool_use)', async () => {
    const inner = new ScriptedTextProvider([
      '<tool_call>\n{"name": "echo", "arguments": {"message": "hi"}}\n</tool_call>',
    ]);
    const provider = new PromptedProvider({ inner });
    const events = await collect(provider);
    const types = events.map((e) => (e as { type: string }).type);
    expect(types).toContain('message_start');
    expect(types).toContain('tool_call_start');
    expect(types).toContain('tool_call_end');
    const end = events[events.length - 1];
    if (end?.type === 'message_end') {
      expect(end.finish_reason).toBe('tool_use');
    }
  });

  it('strips the tool-call markup from the transcript text', async () => {
    const inner = new ScriptedTextProvider([
      'I will search.\n<tool_call>\n{"name": "echo", "arguments": {"message": "hi"}}\n</tool_call>\nDone.',
    ]);
    const provider = new PromptedProvider({ inner });
    const events = await collect(provider);
    const text = events
      .filter((e) => (e as { type: string }).type === 'text_delta')
      .map((e) => (e as { text: string }).text)
      .join('');
    expect(text).toBe('I will search.\n\nDone.');
    expect(text).not.toContain('<tool_call>');
  });

  it('extracts the tool name and arguments', async () => {
    const inner = new ScriptedTextProvider([
      '<tool_call>\n{"name": "echo", "arguments": {"message": "hi"}}\n</tool_call>',
    ]);
    const provider = new PromptedProvider({ inner });
    const events = await collect(provider);
    const end = events.find((e) => (e as { type: string }).type === 'tool_call_end') as
      | { name: string; arguments: unknown }
      | undefined;
    expect(end?.name).toBe('echo');
    expect(end?.arguments).toEqual({ message: 'hi' });
  });

  it('parses calls wrapped in markdown code fences', async () => {
    const inner = new ScriptedTextProvider([
      '```json\n<tool_call>\n{"name": "echo", "arguments": {"message": "fenced"}}\n</tool_call>\n```',
    ]);
    const provider = new PromptedProvider({ inner });
    const events = await collect(provider);
    const end = events.find((e) => (e as { type: string }).type === 'tool_call_end') as
      | { name: string; arguments: unknown }
      | undefined;
    expect(end?.name).toBe('echo');
    expect(end?.arguments).toEqual({ message: 'fenced' });
  });
});

describe('PromptedProvider — plain text', () => {
  it('returns the text when there are no tool calls', async () => {
    const inner = new ScriptedTextProvider(['Hello! I have no tool calls.']);
    const provider = new PromptedProvider({ inner });
    const events = await collect(provider);
    const text = events
      .filter((e) => (e as { type: string }).type === 'text_delta')
      .map((e) => (e as { text: string }).text)
      .join('');
    expect(text).toBe('Hello! I have no tool calls.');
  });
});

describe('PromptedProvider — re-prompts on invalid tool call', () => {
  it('re-asks when the model emits an unknown tool', async () => {
    const inner = new ScriptedTextProvider([
      '<tool_call>\n{"name": "nonexistent", "arguments": {}}\n</tool_call>',
      '<tool_call>\n{"name": "echo", "arguments": {"message": "second try"}}\n</tool_call>',
    ]);
    const provider = new PromptedProvider({ inner, maxReprompts: 2 });
    const events = await collect(provider);
    const end = events[events.length - 1];
    if (end?.type === 'message_end') {
      expect(end.finish_reason).toBe('tool_use');
    }
    expect(inner.callCount).toBe(2);
  });

  it('re-asks when the model emits an incomplete tool call', async () => {
    const inner = new ScriptedTextProvider([
      '<tool_call>\n{"name": "echo"',
      '<tool_call>\n{"name": "echo", "arguments": {"message": "recovered"}}\n</tool_call>',
    ]);
    const provider = new PromptedProvider({ inner, maxReprompts: 2 });
    const events = await collect(provider);
    const end = events[events.length - 1];
    if (end?.type === 'message_end') {
      expect(end.finish_reason).toBe('tool_use');
    }
    expect(inner.callCount).toBe(2);
  });

  it('gives up after maxReprompts', async () => {
    const inner = new ScriptedTextProvider([
      '<tool_call>\n{"name": "nonexistent", "arguments": {}}\n</tool_call>',
      '<tool_call>\n{"name": "still_nope", "arguments": {}}\n</tool_call>',
      '<tool_call>\n{"name": "nope3", "arguments": {}}\n</tool_call>',
    ]);
    const provider = new PromptedProvider({ inner, maxReprompts: 2 });
    const events = await collect(provider);
    const end = events[events.length - 1];
    expect(end).toMatchObject({ type: 'error', error: { code: 'reprompt_failed' } });
    expect(inner.callCount).toBe(3);
  });

  it('re-prompts on a complete tool-call block with malformed JSON', async () => {
    const inner = new ScriptedTextProvider([
      '<tool_call>{ invalid json }</tool_call>',
      '<tool_call>{"name":"echo","arguments":{"message":"recovered"}}</tool_call>',
    ]);
    const provider = new PromptedProvider({ inner, maxReprompts: 1 });
    const events = await collect(provider);

    expect(inner.callCount).toBe(2);
    expect(inner.requests[1]?.messages.at(-1)?.content).toContain('invalid JSON');
    expect(
      events.filter((event) => (event as { type: string }).type === 'tool_call_end'),
    ).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ type: 'message_end', finish_reason: 'tool_use' });
  });

  it('does not emit valid calls from a response that also has a malformed call', async () => {
    const inner = new ScriptedTextProvider([
      '<tool_call>{"name":"echo","arguments":{"message":"first"}}</tool_call>' +
        '<tool_call>{ invalid json }</tool_call>',
      '<tool_call>{"name":"echo","arguments":{"message":"recovered"}}</tool_call>',
    ]);
    const provider = new PromptedProvider({ inner, maxReprompts: 1 });
    const events = await collect(provider);

    expect(inner.callCount).toBe(2);
    expect(
      events.filter((event) => (event as { type: string }).type === 'tool_call_end'),
    ).toHaveLength(1);
    expect(
      events.find((event) => (event as { type: string }).type === 'tool_call_end'),
    ).toMatchObject({
      arguments: { message: 'recovered' },
    });
  });

  it('returns a typed error when malformed tool-call JSON persists after retries', async () => {
    const malformed = '<tool_call>{ invalid json }</tool_call>';
    const inner = new ScriptedTextProvider([malformed, malformed]);
    const provider = new PromptedProvider({ inner, maxReprompts: 1 });
    const events = await collect(provider);

    expect(inner.callCount).toBe(2);
    expect(events.at(-1)).toMatchObject({ type: 'error', error: { code: 'reprompt_failed' } });
    expect(events.some((event) => (event as { type: string }).type === 'tool_call_end')).toBe(
      false,
    );
  });

  it('does not execute a tool when malformed calls exhaust the retry limit', async () => {
    let executions = 0;
    const sideEffectTool: Tool = {
      ...echoTool,
      execute: async () => {
        executions += 1;
        return 'executed';
      },
    };
    const inner = new ScriptedTextProvider([
      '<tool_call>{ invalid json }</tool_call>',
      '<tool_call>{ invalid json }</tool_call>',
    ]);
    const agent = new Agent({
      provider: new PromptedProvider({ inner, maxReprompts: 1 }),
      tools: [sideEffectTool],
      systemPrompt: 'Use tools only for valid requests.',
      permissions: new AutoApprovePermissionEngine(),
    });
    const events: unknown[] = [];
    for await (const event of agent.run([{ role: 'user', content: 'run it' }])) {
      events.push(event);
    }

    expect(executions).toBe(0);
    expect(events.some((event) => (event as { type: string }).type === 'tool_result')).toBe(false);
    expect(events.some((event) => (event as { type: string }).type === 'error')).toBe(true);
  });
});

describe('PromptedProvider — capabilities', () => {
  it('reports toolCalling: prompted', () => {
    const inner = new ScriptedTextProvider([]);
    const provider = new PromptedProvider({ inner });
    expect(provider.capabilities.toolCalling).toBe('prompted');
  });

  it('passes through the inner provider id and model', () => {
    const inner = new ScriptedTextProvider([]);
    const provider = new PromptedProvider({ inner });
    expect(provider.id).toBe(inner.id);
    expect(provider.model).toBe(inner.model);
  });
});
