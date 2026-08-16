import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '../src/events.js';
import { Agent, AutoApprovePermissionEngine } from '../src/index.js';
import type { Tool, ToolCall } from '../src/types.js';
import { NullProvider } from './fixtures/null-provider.js';

type AsyncTool = Tool & { runs: () => number };

function asyncTool(name: string, delayMs: number): AsyncTool {
  let runs = 0;
  const execute = async () => {
    runs += 1;
    const started = Date.now();
    await new Promise((r) => setTimeout(r, delayMs));
    return `${name}:${Date.now() - started}ms`;
  };
  return {
    name,
    description: `Test tool ${name}`,
    parameters: { type: 'object', properties: {} },
    execute,
    runs: () => runs,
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

    const start = Date.now();
    await collect(
      [a, b, c],
      [
        { id: '1', name: 'read', arguments: { path: 'a.ts' } },
        { id: '2', name: 'grep', arguments: { pattern: 'foo', path: 'src' } },
        { id: '3', name: 'glob', arguments: { pattern: '*.ts' } },
      ],
    );
    const wallClock = Date.now() - start;

    expect(a.runs()).toBe(1);
    expect(b.runs()).toBe(1);
    expect(c.runs()).toBe(1);
    // Three 200ms tools in parallel land near 200-300ms; serial execution
    // would need ~600ms. The generous cutoff tolerates scheduler jitter on
    // loaded machines while still proving concurrency.
    expect(wallClock).toBeLessThan(450);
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
