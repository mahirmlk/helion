import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '../src/events.js';
import { Agent, AutoApprovePermissionEngine } from '../src/index.js';
import type { PermissionEngine, Tool } from '../src/types.js';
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

function writeTool(files: Record<string, string>): Tool {
  return {
    name: 'write',
    description: 'Write a file',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    },
    execute: async (args) => {
      const { path, content } = args as { path: string; content: string };
      files[path] = content;
      return `wrote ${path}: ${content}`;
    },
  };
}

type ToolResultEvent = {
  type: 'tool_result';
  output: string;
  is_error: boolean;
  duration_ms: number;
};

function toolResults(events: AgentEvent[]): ToolResultEvent[] {
  return events.filter((e) => e.type === 'tool_result') as ToolResultEvent[];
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
      permissions: new AutoApprovePermissionEngine(),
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

  it('re-checks permissions before serving a speculative hit (P1-004)', async () => {
    const files = { 'src/a.ts': 'A', 'src/a.test.ts': 'TEST' };
    const tool = readTool({ calls: 0, files });

    // Allow the call that populates the cache, then deny every later call.
    let checks = 0;
    const engine: PermissionEngine = {
      check: () => {
        checks += 1;
        return checks <= 2 ? 'allow' : 'deny';
      },
    };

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
      permissions: engine,
    });

    const events: AgentEvent[] = [];
    for await (const ev of agent.run([{ role: 'user', content: 'read' }])) {
      events.push(ev);
    }

    const results = toolResults(events);
    const second = results[1]!;
    expect(second.is_error).toBe(true);
    expect(second.output).toContain('Denied');
  });

  it('invalidates the speculative cache after a write (P1-004)', async () => {
    const files = { 'src/a.ts': 'A', 'src/a.test.ts': 'OLD' };
    const counter = { calls: 0, files };
    const tool = readTool(counter);

    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 't1', name: 'read', arguments: { path: 'src/a.ts' } }],
          finishReason: 'tool_use',
        },
        {
          toolCalls: [
            { id: 't2', name: 'write', arguments: { path: 'src/a.test.ts', content: 'NEW' } },
          ],
          finishReason: 'tool_use',
        },
        {
          toolCalls: [{ id: 't3', name: 'read', arguments: { path: 'src/a.test.ts' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'], finishReason: 'stop' },
      ],
    });

    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [tool, writeTool(files)],
      systemPrompt: 'x',
      speculative: true,
    });

    const events: AgentEvent[] = [];
    for await (const ev of agent.run([{ role: 'user', content: 'work' }])) {
      events.push(ev);
    }

    const results = toolResults(events);
    const reads = results.filter((r) => !r.output.startsWith('wrote'));
    expect(reads).toHaveLength(2);
    expect(reads[1]!.output).toContain('NEW');
  });
});
