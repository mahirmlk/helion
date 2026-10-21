import { describe, expect, it } from 'vitest';
import {
  type StoreMessage,
  type StoreMetadata,
  type StoreRecord,
  toChatMessageRecord,
  toSessionMetadata,
} from './session-adapter.js';

/**
 * The store's own record, as the CLI reports it.
 *
 * These are the names `packages/sessions` uses: `createdAt`,
 * `tool_calls`, `tool_call_id`, `finish_reason`.
 */
const metadata: StoreMetadata = {
  id: 'sess_1',
  title: 'A session',
  cwd: '/repo',
  model: 'test-model',
  createdAt: 1_000,
  updatedAt: 2_000,
};

const record: StoreRecord = {
  metadata,
  messages: [
    { role: 'user', content: 'hello' },
    {
      role: 'assistant',
      content: 'hi there',
      finish_reason: 'stop',
      tool_calls: [{ id: 'tc_1', name: 'read', arguments: { path: 'a.ts' } }],
    },
    { role: 'tool', content: 'file content', tool_call_id: 'tc_1', name: 'read' },
  ],
};

describe('the session adapter (IMP-038)', () => {
  it('keeps the metadata the UI shows', () => {
    const adapted = toSessionMetadata(metadata);
    expect(adapted.id).toBe('sess_1');
    expect(adapted.title).toBe('A session');
    expect(adapted.cwd).toBe('/repo');
    expect(adapted.model).toBe('test-model');
    // The store's camelCase names are the ones the UI reads.
    expect(adapted.createdAt).toBe(1_000);
    expect(adapted.updatedAt).toBe(2_000);
  });

  it('reports a missing summary as null, not undefined', () => {
    // The store leaves the key out when there is no summary, so the JSON
    // the desktop receives has no `summary` at all.
    const { summary: _summary, ...withoutSummary } = metadata;
    const adapted = toSessionMetadata(withoutSummary);
    expect(adapted.summary).toBeNull();
    expect(toSessionMetadata({ ...metadata, summary: null }).summary).toBeNull();
  });

  it("maps the store's message fields to the UI's", () => {
    const assistant = toChatMessageRecord(record.messages[1]!);
    expect(assistant.role).toBe('assistant');
    expect(assistant.content).toBe('hi there');
    expect(assistant.finishReason).toBe('stop');
    expect(assistant.toolCalls).toEqual([
      { id: 'tc_1', name: 'read', arguments: { path: 'a.ts' } },
    ]);

    const tool = toChatMessageRecord(record.messages[2]!);
    expect(tool.toolCallId).toBe('tc_1');
    expect(tool.name).toBe('read');
    expect(tool.content).toBe('file content');
    expect(tool.toolCalls).toBeNull();
  });

  it('reports absent fields as null rather than undefined', () => {
    const message = toChatMessageRecord({ role: 'user', content: 'hi' });
    expect(message.toolCallId).toBeNull();
    expect(message.name).toBeNull();
    expect(message.toolCalls).toBeNull();
    expect(message.finishReason).toBeNull();
  });

  it('never produces undefined content', () => {
    // The UI does `m.text.toLowerCase()` on a message's content, so
    // undefined would throw rather than render as empty.
    const withoutContent = toChatMessageRecord({ role: 'user' } as StoreMessage);
    expect(withoutContent.content).toBe('');
    expect(typeof withoutContent.content).toBe('string');
  });

  it('renders content that is not text as its JSON', () => {
    const blocks = toChatMessageRecord({
      role: 'user',
      content: [{ type: 'text', text: 'look' }],
    });
    expect(blocks.content).toBe('[{"type":"text","text":"look"}]');
  });

  it('adapts a whole record', () => {
    const adapted = record.messages.map(toChatMessageRecord);
    expect(adapted).toHaveLength(3);
    expect(adapted.map((m) => m.role)).toEqual(['user', 'assistant', 'tool']);
  });
});
