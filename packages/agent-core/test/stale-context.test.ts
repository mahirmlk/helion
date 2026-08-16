import { describe, expect, it } from 'vitest';
import {
  Agent,
  AutoApprovePermissionEngine,
  type Message,
  pruneStaleReads,
  staleReadNotice,
} from '../src/index.js';
import { NullProvider } from './fixtures/null-provider.js';

const BIG = 'x'.repeat(10_000);

function assistantWithCalls(
  calls: Array<{ id: string; name: string; arguments: unknown }>,
): Message {
  return { role: 'assistant', content: '', tool_calls: calls };
}

function readMsg(id: string, name: string, _path: string, content = BIG): Message {
  return { role: 'tool', tool_call_id: id, name, content };
}

describe('pruneStaleReads', () => {
  it('replaces a read that predates a later edit of the same file', () => {
    const history: Message[] = [
      { role: 'user', content: 'read it' },
      assistantWithCalls([{ id: 'r1', name: 'read', arguments: { path: 'src/a.ts' } }]),
      readMsg('r1', 'read', 'src/a.ts'),
      assistantWithCalls([{ id: 'w1', name: 'edit', arguments: { path: 'src/a.ts' } }]),
      readMsg('w1', 'edit', 'src/a.ts', 'wrote a.ts'),
      assistantWithCalls([{ id: 'r2', name: 'read', arguments: { path: 'src/a.ts' } }]),
      readMsg('r2', 'read', 'src/a.ts', 'fresh content'),
    ];

    const pruned = pruneStaleReads(history);
    expect(pruned).not.toBe(history);
    // First read (before the edit) pruned.
    expect(pruned[2]).toMatchObject({ role: 'tool' });
    if (pruned[2]?.role === 'tool') {
      expect(pruned[2].content).toBe(staleReadNotice('src/a.ts'));
      expect(pruned[2].content).toContain('src/a.ts');
    }
    // Second read (after the edit) kept.
    if (pruned[6]?.role === 'tool') {
      expect(pruned[6].content).toBe('fresh content');
    }
  });

  it('keeps reads of untouched files', () => {
    const history: Message[] = [
      assistantWithCalls([{ id: 'r1', name: 'read', arguments: { path: 'src/a.ts' } }]),
      readMsg('r1', 'read', 'src/a.ts'),
      assistantWithCalls([{ id: 'w1', name: 'edit', arguments: { path: 'src/b.ts' } }]),
      readMsg('w1', 'edit', 'src/b.ts', 'wrote b'),
    ];
    const pruned = pruneStaleReads(history);
    expect(pruned).toBe(history);
    if (pruned[1]?.role === 'tool') expect(pruned[1].content).toBe(BIG);
  });

  it('leaves small read results alone even when stale', () => {
    const history: Message[] = [
      assistantWithCalls([{ id: 'r1', name: 'read', arguments: { path: 'src/a.ts' } }]),
      readMsg('r1', 'read', 'src/a.ts', 'tiny'),
      assistantWithCalls([{ id: 'w1', name: 'edit', arguments: { path: 'src/a.ts' } }]),
      readMsg('w1', 'edit', 'src/a.ts', 'wrote'),
    ];
    const pruned = pruneStaleReads(history);
    if (pruned[1]?.role === 'tool') expect(pruned[1].content).toBe('tiny');
  });

  it('keeps the most recent read after multiple edits', () => {
    const history: Message[] = [
      assistantWithCalls([{ id: 'r0', name: 'read', arguments: { path: 'f' } }]),
      readMsg('r0', 'read', 'f'),
      assistantWithCalls([{ id: 'w1', name: 'write', arguments: { path: 'f' } }]),
      readMsg('w1', 'write', 'f', 'v2'),
      assistantWithCalls([{ id: 'r3', name: 'read', arguments: { path: 'f' } }]),
      readMsg('r3', 'read', 'f', 'v3 fresh'),
    ];
    const pruned = pruneStaleReads(history);
    if (pruned[1]?.role === 'tool') expect(pruned[1].content).toContain('omitted');
    if (pruned[5]?.role === 'tool') expect(pruned[5].content).toBe('v3 fresh');
  });
});

describe('Agent — pruning integration', () => {
  it('sends a stale-content notice instead of the pre-edit read on the next turn', async () => {
    const readTool = {
      name: 'read',
      description: 'read a file',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
      execute: async () => BIG,
    };
    const editTool = {
      name: 'edit',
      description: 'edit a file',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
      execute: async () => 'edited a.ts',
    };

    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_r', name: 'read', arguments: { path: 'src/a.ts' } }],
          finishReason: 'tool_use',
        },
        {
          toolCalls: [{ id: 'tc_e', name: 'edit', arguments: { path: 'src/a.ts' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'], finishReason: 'stop' },
      ],
    });

    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [readTool, editTool],
      systemPrompt: 'x',
    });

    const events: unknown[] = [];
    for await (const ev of agent.run([{ role: 'user', content: 'go' }])) {
      events.push(ev);
    }

    const end = events.at(-1) as { type: 'session_end'; reason: string };
    expect(end.reason).toBe('completed');

    // The final request must not contain the pre-edit body.
    const toolMessages = provider.lastRequest?.messages.filter((m) => m.role === 'tool');
    expect(toolMessages?.length).toBe(2);
    if (toolMessages) {
      const readResult = toolMessages.find((m) => m.name === 'read');
      expect(readResult?.content).toContain('omitted for context');
      expect(readResult?.content).not.toContain('xxxx');
      const editResult = toolMessages.find((m) => m.name === 'edit');
      expect(editResult?.content).toBe('edited a.ts');
    }
  });
});
