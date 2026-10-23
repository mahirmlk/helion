import type { CacheBreakpoint, Message, Tool } from '@helion/agent-core';
import { describe, expect, it } from 'vitest';
import {
  fromAnthropicFinishReason,
  fromAnthropicToolUseBlock,
  toAnthropicMessages,
  toAnthropicTools,
} from '../src/translate.js';

const echoTool: Tool = {
  name: 'echo',
  description: 'Echo',
  parameters: { type: 'object', properties: { message: { type: 'string' } } },
  execute: async () => '',
};

describe('toAnthropicMessages', () => {
  it('extracts system message into the system field', () => {
    const msgs: Message[] = [
      { role: 'system', content: 'be helpful' },
      { role: 'user', content: 'hi' },
    ];
    const out = toAnthropicMessages(msgs);
    expect(out.system).toBe('be helpful');
    expect(out.messages).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('merges every system message in order (Anthropic allows one field)', () => {
    const msgs: Message[] = [
      { role: 'system', content: 'first' },
      { role: 'user', content: 'a' },
      { role: 'system', content: 'second' },
      { role: 'user', content: 'b' },
    ];
    const out = toAnthropicMessages(msgs);
    expect(out.system).toBe('first\n\nsecond');
  });

  it('keeps the operator prompt when a loop warning follows a tool exchange', () => {
    const msgs: Message[] = [
      { role: 'system', content: 'operator instructions' },
      { role: 'user', content: 'go' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 't1', name: 'echo', arguments: { message: 'x' } }],
        finish_reason: 'tool_use',
      },
      { role: 'tool', tool_call_id: 't1', name: 'echo', content: 'failed' },
      { role: 'system', content: 'loop warning' },
    ];
    const out = toAnthropicMessages(msgs);
    expect(out.system).toBe('operator instructions\n\nloop warning');
    expect(out.messages).toHaveLength(3);
  });

  it('translates assistant text + tool_calls into content blocks', () => {
    const msgs: Message[] = [
      { role: 'user', content: 'call it' },
      {
        role: 'assistant',
        content: 'calling',
        tool_calls: [{ id: 't1', name: 'echo', arguments: { message: 'x' } }],
      },
    ];
    const out = toAnthropicMessages(msgs);
    const assistant = out.messages[1];
    expect(assistant?.role).toBe('assistant');
    if (assistant?.role === 'assistant') {
      expect(assistant.content).toEqual([
        { type: 'text', text: 'calling' },
        { type: 'tool_use', id: 't1', name: 'echo', input: { message: 'x' } },
      ]);
    }
  });

  it('coalesces consecutive tool results into a single user turn', () => {
    const msgs: Message[] = [
      { role: 'user', content: 'go' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { id: 'a', name: 'echo', arguments: {} },
          { id: 'b', name: 'echo', arguments: {} },
        ],
      },
      { role: 'tool', tool_call_id: 'a', name: 'echo', content: 'out-a' },
      { role: 'tool', tool_call_id: 'b', name: 'echo', content: 'out-b' },
    ];
    const out = toAnthropicMessages(msgs);
    expect(out.messages).toHaveLength(3);
    expect(out.messages[0]?.role).toBe('user');
    expect(out.messages[1]?.role).toBe('assistant');
    const userMsg = out.messages[2];
    if (userMsg?.role === 'user' && Array.isArray(userMsg.content)) {
      const toolResults = userMsg.content.filter((b) => b.type === 'tool_result');
      expect(toolResults).toHaveLength(2);
      expect(toolResults[0]).toMatchObject({ tool_use_id: 'a', content: 'out-a' });
      expect(toolResults[1]).toMatchObject({ tool_use_id: 'b', content: 'out-b' });
    } else {
      throw new Error('expected third message to be a user turn with blocks');
    }
  });

  it('translates text+image user content', () => {
    const msgs: Message[] = [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'what is this?' },
          {
            type: 'image',
            source: {
              kind: 'base64',
              mime_type: 'image/png',
              data: 'AAAA',
            },
          },
        ],
      },
    ];
    const out = toAnthropicMessages(msgs);
    const userMsg = out.messages[0];
    if (userMsg?.role === 'user' && Array.isArray(userMsg.content)) {
      expect(userMsg.content[0]).toEqual({ type: 'text', text: 'what is this?' });
      expect(userMsg.content[1]).toEqual({
        type: 'image',
        source: { type: 'base64', media_type: 'image/png', data: 'AAAA' },
      });
    } else {
      throw new Error('expected user message with blocks');
    }
  });
});

describe('toAnthropicTools', () => {
  it('maps to the Anthropic tool format', () => {
    const out = toAnthropicTools([echoTool]);
    expect(out).toEqual([
      {
        name: 'echo',
        description: 'Echo',
        input_schema: { type: 'object', properties: { message: { type: 'string' } } },
      },
    ]);
  });

  it('returns an empty array for no tools', () => {
    expect(toAnthropicTools([])).toEqual([]);
  });

  it('adds cache_control to a tool when a breakpoint targets it', () => {
    const cache: CacheBreakpoint[] = [{ kind: 'tool', index: 0 }];
    const out = toAnthropicTools([echoTool], cache);
    expect(out[0]).toMatchObject({
      name: 'echo',
      cache_control: { type: 'ephemeral' },
    });
  });

  it('only marks the targeted tool index', () => {
    const cache: CacheBreakpoint[] = [{ kind: 'tool', index: 1 }];
    const out = toAnthropicTools([echoTool, echoTool], cache);
    expect(out[0]).not.toHaveProperty('cache_control');
    expect(out[1]).toMatchObject({ cache_control: { type: 'ephemeral' } });
  });
});

describe('toAnthropicMessages cache breakpoints', () => {
  it('emits the system prompt as a cached text block', () => {
    const msgs: Message[] = [
      { role: 'system', content: 'be helpful' },
      { role: 'user', content: 'hi' },
    ];
    const cache: CacheBreakpoint[] = [{ kind: 'system' }];
    const out = toAnthropicMessages(msgs, cache);
    expect(out.system).toEqual([
      { type: 'text', text: 'be helpful', cache_control: { type: 'ephemeral' } },
    ]);
  });

  it('keeps system as a plain string without a system breakpoint', () => {
    const msgs: Message[] = [{ role: 'system', content: 'be helpful' }];
    const out = toAnthropicMessages(msgs, []);
    expect(out.system).toBe('be helpful');
  });

  it('adds cache_control to the last block of a targeted user message', () => {
    const msgs: Message[] = [{ role: 'user', content: 'hello there' }];
    const cache: CacheBreakpoint[] = [{ kind: 'message', index: 0 }];
    const out = toAnthropicMessages(msgs, cache);
    const user = out.messages[0];
    if (user?.role === 'user' && Array.isArray(user.content)) {
      const last = user.content[user.content.length - 1];
      expect(last).toMatchObject({
        type: 'text',
        text: 'hello there',
        cache_control: { type: 'ephemeral' },
      });
    } else {
      throw new Error('expected user message with blocks');
    }
  });

  it('adds cache_control to the last tool_result of a coalesced tool turn', () => {
    const msgs: Message[] = [
      { role: 'user', content: 'go' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'a', name: 'echo', arguments: {} }],
      },
      { role: 'tool', tool_call_id: 'a', name: 'echo', content: 'out' },
    ];
    const cache: CacheBreakpoint[] = [{ kind: 'message', index: 2 }];
    const out = toAnthropicMessages(msgs, cache);
    const user = out.messages[2];
    if (user?.role === 'user' && Array.isArray(user.content)) {
      const last = user.content[user.content.length - 1];
      expect(last).toMatchObject({ type: 'tool_result', cache_control: { type: 'ephemeral' } });
    } else {
      throw new Error('expected coalesced user message with blocks');
    }
  });

  it('does not mutate messages when no breakpoints match', () => {
    const msgs: Message[] = [{ role: 'user', content: 'hi' }];
    const out = toAnthropicMessages(msgs, []);
    expect(out.messages[0]).toEqual({ role: 'user', content: 'hi' });
  });
});

describe('fromAnthropicToolUseBlock', () => {
  it('returns a ToolCall with parsed arguments', () => {
    const tc = fromAnthropicToolUseBlock({
      id: 'abc',
      name: 'echo',
      input: { message: 'hi' },
    });
    expect(tc).toEqual({ id: 'abc', name: 'echo', arguments: { message: 'hi' } });
  });
});

describe('fromAnthropicFinishReason', () => {
  it.each([
    ['end_turn', 'stop'],
    ['tool_use', 'tool_use'],
    ['max_tokens', 'max_tokens'],
    ['stop_sequence', 'stop'],
    [null, 'stop'],
    ['weird', 'weird'],
  ])('maps %s -> %s', (input, expected) => {
    expect(fromAnthropicFinishReason(input)).toBe(expected);
  });
});
