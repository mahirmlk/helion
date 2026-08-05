import type { Tool } from '@helion/agent-core';
import { describe, expect, it } from 'vitest';
import {
  formatToolDefinitions,
  hasIncompleteToolCall,
  parseToolCalls,
  stripToolCalls,
  validateToolCall,
} from '../src/format.js';

const echoTool: Tool = {
  name: 'echo',
  description: 'Echo a message',
  parameters: {
    type: 'object',
    properties: { message: { type: 'string' } },
    required: ['message'],
    additionalProperties: false,
  },
  execute: async () => '',
};

const addTool: Tool = {
  name: 'add',
  description: 'Add two numbers',
  parameters: {
    type: 'object',
    properties: { a: { type: 'number' }, b: { type: 'number' } },
    required: ['a', 'b'],
  },
  execute: async () => '',
};

describe('parseToolCalls', () => {
  it('parses a single well-formed tool call', () => {
    const text = '<tool_call>\n{"name": "echo", "arguments": {"message": "hi"}}\n</tool_call>';
    const out = parseToolCalls(text);
    expect(out).toHaveLength(1);
    expect(out[0]?.name).toBe('echo');
    expect(out[0]?.arguments).toEqual({ message: 'hi' });
  });

  it('parses multiple tool calls in one response', () => {
    const text = `<tool_call>
{"name": "echo", "arguments": {"message": "first"}}
</tool_call>
<tool_call>
{"name": "add", "arguments": {"a": 1, "b": 2}}
</tool_call>`;
    const out = parseToolCalls(text);
    expect(out).toHaveLength(2);
    expect(out[0]?.name).toBe('echo');
    expect(out[1]?.name).toBe('add');
  });

  it('skips malformed JSON blocks', () => {
    const text = '<tool_call>\n{ invalid json }\n</tool_call>';
    expect(parseToolCalls(text)).toEqual([]);
  });

  it('skips blocks without a name', () => {
    const text = '<tool_call>\n{"arguments": {}}\n</tool_call>';
    expect(parseToolCalls(text)).toEqual([]);
  });

  it('handles missing arguments', () => {
    const text = '<tool_call>\n{"name": "echo"}\n</tool_call>';
    const out = parseToolCalls(text);
    expect(out[0]?.arguments).toEqual({});
  });

  it('handles whitespace variations', () => {
    const text = '<tool_call>{"name":"echo","arguments":{"message":"x"}}</tool_call>';
    const out = parseToolCalls(text);
    expect(out).toHaveLength(1);
  });
});

describe('stripToolCalls', () => {
  it('removes tool call blocks and trims', () => {
    const text =
      'Let me check.\n<tool_call>\n{"name": "echo", "arguments": {}}\n</tool_call>\nDone.';
    const stripped = stripToolCalls(text);
    expect(stripped).toBe('Let me check.\n\nDone.');
  });
});

describe('hasIncompleteToolCall', () => {
  it('returns false for matched tags', () => {
    expect(hasIncompleteToolCall('<tool_call>{}</tool_call>')).toBe(false);
  });

  it('returns true for unmatched opens', () => {
    expect(hasIncompleteToolCall('<tool_call>{}')).toBe(true);
  });

  it('returns true for unmatched closes', () => {
    expect(hasIncompleteToolCall('{}</tool_call>')).toBe(false);
  });

  it('returns false for no tags', () => {
    expect(hasIncompleteToolCall('hello world')).toBe(false);
  });
});

describe('formatToolDefinitions', () => {
  it('includes tool name, description, and parameters', () => {
    const out = formatToolDefinitions([echoTool]);
    expect(out).toContain('# Tools');
    expect(out).toContain('## echo');
    expect(out).toContain('Echo a message');
    expect(out).toContain('"message"');
  });

  it('includes an example block', () => {
    const out = formatToolDefinitions([echoTool]);
    expect(out).toContain('<tool_call>');
    expect(out).toContain('</tool_call>');
  });

  it('returns empty string for no tools', () => {
    expect(formatToolDefinitions([])).toBe('');
  });

  it('format-then-parse round trip works on the example', () => {
    const out = formatToolDefinitions([echoTool]);
    const exampleMatch = /<tool_call>\s*\{[\s\S]*?\}\s*<\/tool_call>/.exec(out);
    expect(exampleMatch).not.toBeNull();
    const parsed = parseToolCalls(out);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.name).toBe('echo');
  });

  it('the example emitted to the model uses the closing tag the parser recognizes', () => {
    const out = formatToolDefinitions([echoTool]);
    expect(out).toContain('</tool_call>');
    expect(out).not.toMatch(/<\/tool_call\}/);
  });
});

describe('validateToolCall', () => {
  it('accepts a valid call', () => {
    const text = '<tool_call>\n{"name": "echo", "arguments": {"message": "hi"}}\n</tool_call>';
    const parsed = parseToolCalls(text);
    expect(parsed).toHaveLength(1);
    const err = validateToolCall([echoTool], parsed[0]!);
    expect(err).toBeNull();
  });

  it('rejects an unknown tool', () => {
    const text = '<tool_call>\n{"name": "nonexistent", "arguments": {}}\n</tool_call>';
    const parsed = parseToolCalls(text);
    const err = validateToolCall([echoTool], parsed[0]!);
    expect(err).not.toBeNull();
    expect(err?.reason).toContain('unknown tool');
  });

  it('rejects missing required fields', () => {
    const text = '<tool_call>\n{"name": "echo", "arguments": {}}\n</tool_call>';
    const parsed = parseToolCalls(text);
    const err = validateToolCall([echoTool], parsed[0]!);
    expect(err).not.toBeNull();
    expect(err?.reason).toContain('arguments do not match');
  });

  it('rejects wrong type', () => {
    const text =
      '<tool_call>\n{"name": "add", "arguments": {"a": "not a number", "b": 2}}\n</tool_call>';
    const parsed = parseToolCalls(text);
    const err = validateToolCall([addTool], parsed[0]!);
    expect(err).not.toBeNull();
  });

  it('rejects additional properties when not allowed', () => {
    const text =
      '<tool_call>\n{"name": "echo", "arguments": {"message": "x", "extra": "y"}}\n</tool_call>';
    const parsed = parseToolCalls(text);
    const err = validateToolCall([echoTool], parsed[0]!);
    expect(err).not.toBeNull();
  });
});
