import { describe, expect, it } from 'vitest';
import {
  INTERRUPTED_TOOL_RESULT,
  type Message,
  type ToolCall,
  repairTranscript,
} from '../src/index.js';

type AssistantMessage = Extract<Message, { role: 'assistant' }>;
type ToolMessage = Extract<Message, { role: 'tool' }>;

const call = (id: string, name = 'write'): ToolCall => ({
  id,
  name,
  arguments: { path: 'file.txt' },
});

const assistant = (content: string, calls: ToolCall[] = []): AssistantMessage => ({
  role: 'assistant',
  content,
  tool_calls: calls,
  finish_reason: 'tool_use',
});

const tool = (id: string, content = 'ok'): ToolMessage => ({
  role: 'tool',
  tool_call_id: id,
  name: 'write',
  content,
});

describe('repairTranscript', () => {
  it('answers an interrupted call without replaying it', () => {
    const repaired = repairTranscript([
      { role: 'user', content: 'go' },
      assistant('', [call('a'), call('b')]),
      tool('a'),
    ]);

    expect(repaired.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'tool']);
    const answered = repaired.messages.filter((m): m is ToolMessage => m.role === 'tool');
    expect(answered.map((m) => m.tool_call_id)).toEqual(['a', 'b']);
    expect(answered[1]?.content).toBe(INTERRUPTED_TOOL_RESULT);
    expect(repaired.appendable).toHaveLength(1);
    expect(repaired.appendable[0]).toMatchObject({ role: 'tool', tool_call_id: 'b' });
  });

  it('answers a plan call and keeps the interruption out of the replay path', () => {
    const repaired = repairTranscript([
      { role: 'user', content: 'plan' },
      assistant('I will write the file.', [call('plan-1')]),
    ]);

    expect(repaired.messages).toHaveLength(3);
    const answer = repaired.messages[2];
    expect(answer?.role).toBe('tool');
    if (answer?.role === 'tool') {
      expect(answer.tool_call_id).toBe('plan-1');
      expect(answer.content).toContain('not replayed');
    }
  });

  it('drops an orphan result and duplicate results', () => {
    const repaired = repairTranscript([
      { role: 'user', content: 'go' },
      assistant('', [call('a')]),
      tool('a', 'first'),
      tool('a', 'second'),
      tool('orphan', 'no call'),
    ]);

    expect(repaired.messages).toHaveLength(3);
    expect(repaired.messages[2]).toMatchObject({ role: 'tool', content: 'first' });
  });

  it('inserts a missing answer before a later turn without appending it', () => {
    const repaired = repairTranscript([
      { role: 'user', content: 'one' },
      assistant('', [call('a')]),
      { role: 'user', content: 'two' },
      assistant('answer'),
    ]);

    expect(repaired.messages.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'user',
      'assistant',
    ]);
    expect(repaired.appendable).toEqual([]);
  });

  it('moves a system note after the real result instead of dropping it', () => {
    const repaired = repairTranscript([
      { role: 'user', content: 'go' },
      assistant('', [call('a')]),
      { role: 'system', content: 'admonition' },
      tool('a'),
    ]);

    expect(repaired.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'system']);
    expect(repaired.messages[2]).toMatchObject({ role: 'tool', content: 'ok' });
    expect(repaired.appendable).toEqual([]);
  });

  it('settles every deferred system note after a multi-call batch', () => {
    const repaired = repairTranscript([
      { role: 'user', content: 'go' },
      assistant('', [call('a'), call('b')]),
      { role: 'system', content: 'first' },
      { role: 'system', content: 'second' },
      tool('a'),
      tool('b'),
      { role: 'user', content: 'next' },
    ]);

    expect(repaired.messages.map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'tool',
      'system',
      'system',
      'user',
    ]);
    expect(repaired.messages.map((m) => m.content)).toEqual([
      'go',
      '',
      'ok',
      'ok',
      'first',
      'second',
      'next',
    ]);
  });

  it('does not append a synthetic result after a deferred tail system note', () => {
    const repaired = repairTranscript([
      { role: 'user', content: 'go' },
      assistant('', [call('a')]),
      { role: 'system', content: 'admonition' },
    ]);

    expect(repaired.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'system']);
    expect(repaired.appendable).toEqual([]);
  });

  it('removes an empty assistant turn and de-duplicates call ids', () => {
    const repaired = repairTranscript([
      { role: 'user', content: 'go' },
      assistant(''),
      assistant('', [call('a'), call('a')]),
    ]);

    expect(repaired.messages).toHaveLength(3);
    expect(repaired.messages[1]?.role).toBe('assistant');
    const answered = repaired.messages.filter((m) => m.role === 'tool');
    expect(answered).toHaveLength(1);
    expect(answered[0]?.tool_call_id).toBe('a');
  });
});
