import { describe, expect, it } from 'vitest';
import { type Message, isMessage, isToolCall } from '../src/types.js';

describe('isMessage', () => {
  it('accepts valid messages', () => {
    expect(isMessage({ role: 'system', content: 'x' })).toBe(true);
    expect(isMessage({ role: 'user', content: 'x' })).toBe(true);
    expect(isMessage({ role: 'assistant', content: 'x' })).toBe(true);
    expect(isMessage({ role: 'tool', tool_call_id: 't', name: 'n', content: 'c' })).toBe(true);
  });

  it('rejects invalid messages', () => {
    expect(isMessage(null)).toBe(false);
    expect(isMessage(undefined)).toBe(false);
    expect(isMessage('hello')).toBe(false);
    expect(isMessage({ role: 'banana', content: 'x' })).toBe(false);
    expect(isMessage({})).toBe(false);
  });
});

describe('isToolCall', () => {
  it('accepts valid tool calls', () => {
    expect(isToolCall({ id: 'a', name: 'b', arguments: {} })).toBe(true);
    expect(isToolCall({ id: 'a', name: 'b', arguments: { x: 1 } })).toBe(true);
  });

  it('rejects invalid tool calls', () => {
    expect(isToolCall(null)).toBe(false);
    expect(isToolCall({ id: 1, name: 'b', arguments: {} })).toBe(false);
    expect(isToolCall({ id: 'a', arguments: {} })).toBe(false);
    expect(isToolCall({ name: 'b' })).toBe(false);
  });
});

describe('Message shape', () => {
  it('user messages can have text or content blocks', () => {
    const textMsg: Message = { role: 'user', content: 'hi' };
    const blocksMsg: Message = {
      role: 'user',
      content: [{ type: 'text', text: 'hi' }],
    };
    expect(textMsg.content).toBe('hi');
    expect(Array.isArray(blocksMsg.content)).toBe(true);
  });
});
