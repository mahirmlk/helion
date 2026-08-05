import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '../src/events.js';
import { Agent } from '../src/index.js';
import type { Tool } from '../src/types.js';
import { NullProvider } from './fixtures/null-provider.js';

function readTool(counter: { calls: number; files: Record<string, string> }): Tool {
  return {
    name: 'read',
    description: 'Read a file',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
    execute: async (args) => {
      counter.calls += 1;
      const path = (args as { path: string }).path;
      await new Promise((r) => setTimeout(r, 30));
      return counter.files[path] ?? `not found: ${path}`;
    },
  };
}

describe('Agent — speculative execution integration', () => {
  it('serves a predicted read from cache on the next turn', async () => {
    const counter = { calls: 0, files: { 'src/a.ts': 'A', 'src/a.test.ts': 'TEST' } };
    const tool = readTool(counter);

    // Turn 1: agent reads src/a.ts. Turn 2: agent reads the predicted a.test.ts.
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 't1', name: 'read', arguments: { path: 'src/a.ts' } }],
          finishReason: 'tool_use',
        },
        {
          toolCalls: [{ id: 't2', name: 'read', arguments: { path: 'src/a.test.ts' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'], finishReason: 'stop' },
      ],
    });

    const agent = new Agent({
      provider,
      tools: [tool],
      systemPrompt: 'x',
      speculative: true,
    });

    const events: AgentEvent[] = [];
    for await (const ev of agent.run([{ role: 'user', content: 'read' }])) {
      events.push(ev);
    }

    // Both reads were requested by the model, so the tool ran at least twice.
    // The second read should have been served from the speculative cache
    // (pre-fired by afterTurn) — check the duration is near-zero.
    const results = events.filter((e) => e.type === 'tool_result') as Array<{
      type: 'tool_result';
      id: string;
      output: string;
      duration_ms: number;
    }>;

    expect(results).toHaveLength(2);
    const second = results[1]!;
    expect(second.output).toContain('TEST');
    expect(second.duration_ms).toBeLessThan(15);
  });
});
