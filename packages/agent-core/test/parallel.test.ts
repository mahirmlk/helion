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
    let started = 0;
    let active = 0;
    let maxConcurrent = 0;
    let releaseBarrier: (() => void) | undefined;
    let barrierTimeoutId: NodeJS.Timeout | undefined;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    const barrierTimeout = new Promise<void>((resolve) => {
      barrierTimeoutId = setTimeout(resolve, 1_000);
    });
    const concurrentTool = (name: string): AsyncTool => {
      let runs = 0;
      return {
        name,
        description: `Test tool ${name}`,
        parameters: { type: 'object', properties: {} },
        async execute() {
          runs += 1;
          active += 1;
          maxConcurrent = Math.max(maxConcurrent, active);
          started += 1;
          if (started === 3) {
            if (barrierTimeoutId) clearTimeout(barrierTimeoutId);
            releaseBarrier?.();
          }
          await Promise.race([barrier, barrierTimeout]);
          active -= 1;
          return name;
        },
        runs: () => runs,
      };
    };
    const a = concurrentTool('read');
    const b = concurrentTool('grep');
    const c = concurrentTool('glob');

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
    expect(maxConcurrent).toBe(3);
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
