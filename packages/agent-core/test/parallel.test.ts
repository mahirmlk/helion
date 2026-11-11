import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '../src/events.js';
import { Agent, AutoApprovePermissionEngine } from '../src/index.js';
import type { Tool, ToolCall } from '../src/types.js';
import { NullProvider } from './fixtures/null-provider.js';

type AsyncTool = Tool & { runs: () => number; starts: () => number[] };

function asyncTool(name: string, delayMs: number): AsyncTool {
  let runs = 0;
  const starts: number[] = [];
  const execute = async () => {
    runs += 1;
    const started = Date.now();
    starts.push(started);
    await new Promise((r) => setTimeout(r, delayMs));
    return `${name}:${Date.now() - started}ms`;
  };
  return {
    name,
    description: `Test tool ${name}`,
    parameters: { type: 'object', properties: {} },
    execute,
    runs: () => runs,
    starts: () => starts,
  };
}

async function collect(
  tools: Tool[],
  toolCalls: ToolCall[],
): Promise<{ events: AgentEvent[]; provider: NullProvider }> {
  const provider = new NullProvider({
    scripts: [
      { toolCalls, finishReason: 'tool_use' },
      { textDeltas: ['all done'], finishReason: 'stop' },
    ],
  });
  const agent = new Agent({
    permissions: new AutoApprovePermissionEngine(),
    provider,
    tools,
    systemPrompt: 'x',
  });
  const events: AgentEvent[] = [];
  for await (const ev of agent.run([{ role: 'user', content: 'go' }])) {
    events.push(ev);
  }
  return { events, provider };
}

describe('Parallel Safe Tool Execution', () => {
  it('runs independent reads concurrently', async () => {
    const a = asyncTool('read', 200);
    const b = asyncTool('grep', 200);
    const c = asyncTool('glob', 200);

    await collect(
      [a, b, c],
      [
        { id: '1', name: 'read', arguments: { path: 'a.ts' } },
        { id: '2', name: 'grep', arguments: { pattern: 'foo', path: 'src' } },
        { id: '3', name: 'glob', arguments: { pattern: '*.ts' } },
      ],
    );

    expect(a.runs()).toBe(1);
    expect(b.runs()).toBe(1);
    expect(c.runs()).toBe(1);

    // The proof that the calls ran *together* is when they started, not how
    // long the whole run took: three 200ms calls that start together take
    // about 200ms, three that run one after another take about 600ms, and
    // which of those a wall clock shows depends on how busy the machine is.
    // The start times do not: run serially, the second call would start
    // ~200ms after the first.
    const starts = [a.starts(), b.starts(), c.starts()].flat().sort((x, y) => x - y);
    expect(starts).toHaveLength(3);
    const spread = starts[starts.length - 1]! - starts[0]!;
    expect(spread).toBeLessThan(100);
  });

  it('emits tool_result events for every call in a parallel batch', async () => {
    const a = asyncTool('read', 20);
    const b = asyncTool('glob', 20);
    const { events } = await collect(
      [a, b],
      [
        { id: '1', name: 'read', arguments: { path: 'a.ts' } },
        { id: '2', name: 'glob', arguments: { pattern: '*.ts' } },
      ],
    );
    const results = events.filter((e) => e.type === 'tool_result');
    expect(results).toHaveLength(2);
    const ids = (results as Array<{ type: 'tool_result'; id: string }>).map((r) => r.id).sort();
    expect(ids).toEqual(['1', '2']);
  });
});
