import { describe, expect, it } from 'vitest';
import { Agent, AutoApprovePermissionEngine, type Tool } from '../src/index.js';
import { NullProvider } from './fixtures/null-provider.js';

function counter(): { n: number } {
  return { n: 0 };
}

function strictTool(count: { n: number }): Tool {
  return {
    name: 'bash',
    description: 'test tool',
    parameters: {
      type: 'object',
      properties: { command: { type: 'string' } },
      required: ['command'],
      additionalProperties: false,
    },
    execute: async () => {
      count.n += 1;
      return 'executed';
    },
  };
}

async function runWithArgs(args: unknown, tool: Tool): Promise<unknown[]> {
  const provider = new NullProvider({
    scripts: [
      { toolCalls: [{ id: 'tc_1', name: tool.name, arguments: args }], finishReason: 'tool_use' },
      { textDeltas: ['done'] },
    ],
  });
  const agent = new Agent({
    permissions: new AutoApprovePermissionEngine(),
    provider,
    tools: [tool],
    systemPrompt: 'x',
  });
  const events: unknown[] = [];
  for await (const ev of agent.run([{ role: 'user', content: 'go' }])) {
    events.push(ev);
  }
  return events;
}

describe('tool argument validation', () => {
  it('rejects wrong-typed arguments without executing the tool', async () => {
    const count = counter();
    const events = await runWithArgs({ command: 42 }, strictTool(count));
    expect(count.n).toBe(0);
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean; output: string }
      | undefined;
    expect(result?.is_error).toBe(true);
    expect(result?.output).toContain('Invalid arguments for bash');
  });

  it('rejects missing required fields', async () => {
    const count = counter();
    const events = await runWithArgs({}, strictTool(count));
    expect(count.n).toBe(0);
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean; output: string }
      | undefined;
    expect(result?.is_error).toBe(true);
    expect(result?.output).toContain("must have required property 'command'");
  });

  it('executes when arguments satisfy the schema', async () => {
    const count = counter();
    const events = await runWithArgs({ command: 'ls' }, strictTool(count));
    expect(count.n).toBe(1);
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean; output: string }
      | undefined;
    expect(result?.is_error).toBe(false);
    expect(result?.output).toBe('executed');
  });

  it('the run still completes normally after a validation error', async () => {
    const count = counter();
    const events = await runWithArgs({ command: true }, strictTool(count));
    const end = events.at(-1) as { type: string; reason?: string };
    expect(end.type).toBe('session_end');
    expect(end.reason).toBe('completed');
  });
});
