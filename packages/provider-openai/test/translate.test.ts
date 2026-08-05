import type { Message, Tool } from '@helion/agent-core';
import { describe, expect, it } from 'vitest';
import {
  fromOpenAIFinishReason,
  fromOpenAIToolCalls,
  toOpenAIMessages,
  toOpenAITools,
} from '../src/translate.js';

const echoTool: Tool = {
  name: 'echo',
  description: 'Echo',
  parameters: { type: 'object', properties: { message: { type: 'string' } } },
  execute: async () => '',
};

describe('toOpenAIMessages', () => {
  it('extracts system message', () => {
    const out = toOpenAIMessages([
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'hi' },
    ]);
    expect(out[0]).toEqual({ role: 'system', content: 'be brief' });
    expect(out[1]).toEqual({ role: 'user', content: 'hi' });
  });

  it('preserves assistant tool_calls', () => {
    const out = toOpenAIMessages([
      { role: 'user', content: 'go' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 't1', name: 'echo', arguments: { message: 'x' } }],
      },
    ]);
    const assistant = out[1];
    expect(assistant?.role).toBe('assistant');
    if (assistant?.role === 'assistant' && assistant.tool_calls) {
      expect(assistant.tool_calls[0]?.function.name).toBe('echo');
      expect(assistant.tool_calls[0]?.function.arguments).toBe('{"message":"x"}');
    }
  });

  it('translates tool results', () => {
    const out = toOpenAIMessages([
      { role: 'user', content: 'go' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 't1', name: 'echo', arguments: {} }],
      },
      { role: 'tool', tool_call_id: 't1', name: 'echo', content: 'result' },
    ]);
    expect(out[2]).toEqual({
      role: 'tool',
      tool_call_id: 't1',
      content: 'result',
    });
  });

  it('translates image content', () => {
    const out = toOpenAIMessages([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'look' },
          { type: 'image', source: { kind: 'base64', mime_type: 'image/png', data: 'AAA' } },
        ],
      },
    ]);
    const user = out[0];
    expect(user?.role).toBe('user');
    if (user?.role === 'user' && Array.isArray(user.content)) {
      expect(user.content[0]).toEqual({ type: 'text', text: 'look' });
      expect(user.content[1]).toEqual({
        type: 'image_url',
        image_url: { url: 'data:image/png;base64,AAA' },
      });
    }
  });
});

describe('toOpenAITools', () => {
  it('maps to OpenAI function format', () => {
    const out = toOpenAITools([echoTool]);
    expect(out).toEqual([
      {
        type: 'function',
        function: {
          name: 'echo',
          description: 'Echo',
          parameters: { type: 'object', properties: { message: { type: 'string' } } },
        },
      },
    ]);
  });
});

describe('fromOpenAIToolCalls', () => {
  it('parses tool call arguments', () => {
    const calls = [
      {
        id: 'c1',
        type: 'function' as const,
        function: { name: 'echo', arguments: '{"message":"hi"}' },
      },
    ];
    const out = fromOpenAIToolCalls(calls);
    expect(out).toEqual([{ id: 'c1', name: 'echo', arguments: { message: 'hi' } }]);
  });

  it('falls back to _raw for malformed JSON', () => {
    const calls = [
      { id: 'c2', type: 'function' as const, function: { name: 'x', arguments: 'not json' } },
    ];
    const out = fromOpenAIToolCalls(calls);
    expect(out[0]?.arguments).toEqual({ _raw: 'not json' });
  });
});

describe('fromOpenAIFinishReason', () => {
  it.each([
    ['stop', 'stop'],
    ['tool_calls', 'tool_use'],
    ['function_call', 'tool_use'],
    ['length', 'max_tokens'],
    ['content_filter', 'error'],
    ['weird', 'weird'],
  ])('maps %s -> %s', (input, expected) => {
    expect(fromOpenAIFinishReason(input)).toBe(expected);
  });
});

describe('round-trip', () => {
  it('preserves an assistant tool call through translation', () => {
    const original: Message[] = [
      { role: 'system', content: 's' },
      { role: 'user', content: 'u' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'a', name: 'echo', arguments: { x: 1 } }],
      },
      { role: 'tool', tool_call_id: 'a', name: 'echo', content: 'r' },
    ];
    const out = toOpenAIMessages(original);
    expect(out).toHaveLength(4);
    const assistant = out[2];
    expect(assistant?.role).toBe('assistant');
    if (assistant?.role === 'assistant' && assistant.tool_calls) {
      const tc = fromOpenAIToolCalls(assistant.tool_calls);
      expect(tc[0]?.arguments).toEqual({ x: 1 });
    }
  });
});
