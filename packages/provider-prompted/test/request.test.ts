import type {
  CompletionChunk,
  CompletionRequest,
  ModelProvider,
  ProviderId,
  Tool,
} from '@helion/agent-core';
import { describe, expect, it } from 'vitest';
import { PromptedProvider } from '../src/provider.js';

/** A provider that records the requests it is given. */
class RecordingProvider implements ModelProvider {
  readonly id: ProviderId = 'custom';
  readonly model = 'recording/text';
  readonly capabilities = {
    toolCalling: 'none' as const,
    streaming: 'sse' as const,
    maxContextTokens: 8000,
    supportsImages: false,
    supportsPromptCache: false,
  };
  public requests: CompletionRequest[] = [];
  constructor(private readonly responses: string[] = []) {}
  async *complete(req: CompletionRequest): AsyncIterable<CompletionChunk> {
    this.requests.push(req);
    const text = this.responses[this.requests.length - 1] ?? '';
    yield { type: 'message_start' };
    yield { type: 'text_delta', text };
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
  description: 'Echoes the message back.',
  parameters: {
    type: 'object',
    properties: { message: { type: 'string' } },
    required: ['message'],
  },
  execute: async () => '',
};

describe('PromptedProvider — the request it sends (IMP-022)', () => {
  it('tells the model what the tools are', async () => {
    const inner = new RecordingProvider(['sure']);
    const provider = new PromptedProvider({ inner });

    for await (const _ev of provider.complete({
      model: 'recording',
      messages: [{ role: 'user', content: 'go' }],
      tools: [echoTool],
      max_tokens: 1024,
    })) {
      // drain
    }

    const request = inner.requests[0];
    expect(request).toBeDefined();
    // The tool definitions are the whole point of the prompted protocol:
    // the endpoint takes no `tools` parameter, so they have to be in the
    // prompt.
    const system = request?.messages.find((m) => m.role === 'system');
    expect(system).toBeDefined();
    expect(typeof system?.content === 'string' ? system.content : '').toContain('echo');
    // And the endpoint is sent no tools.
    expect(request?.tools).toEqual([]);
  });

  it('keeps the operator’s system prompt', async () => {
    const inner = new RecordingProvider(['sure']);
    const provider = new PromptedProvider({ inner });

    for await (const _ev of provider.complete({
      model: 'recording',
      messages: [
        { role: 'system', content: 'You are a careful assistant.' },
        { role: 'user', content: 'go' },
      ],
      tools: [echoTool],
      max_tokens: 1024,
    })) {
      // drain
    }

    const system = inner.requests[0]?.messages.find((m) => m.role === 'system');
    const text = typeof system?.content === 'string' ? system.content : '';
    expect(text).toContain('You are a careful assistant.');
    // The tool definitions are in the same message.
    expect(text).toContain('echo');
  });

  it('does not duplicate the system message across re-prompts', async () => {
    // A tool call for a tool that does not exist forces a re-prompt.
    const inner = new RecordingProvider([
      '<tool_call>\n{"name": "nonexistent", "arguments": {}}\n</tool_call>',
      'fine',
    ]);
    const provider = new PromptedProvider({ inner });

    for await (const _ev of provider.complete({
      model: 'recording',
      messages: [
        { role: 'system', content: 'You are a careful assistant.' },
        { role: 'user', content: 'go' },
      ],
      tools: [echoTool],
      max_tokens: 1024,
    })) {
      // drain
    }

    // The re-prompt actually happened.
    expect(inner.requests.length).toBe(2);
    // The re-prompt keeps the same leading system message rather than
    // adding another one.
    for (const request of inner.requests) {
      const systems = request.messages.filter((m) => m.role === 'system');
      expect(systems).toHaveLength(1);
    }
  });
});
