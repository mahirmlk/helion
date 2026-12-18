import { describe, expect, it } from 'vitest';
import {
  Agent,
  type AgentEvent,
  AutoApprovePermissionEngine,
  type Tool,
  type VerificationResult,
  type VerificationStatus,
} from '../src/index.js';
import { NullProvider } from './fixtures/null-provider.js';

function result(status: VerificationStatus): VerificationResult {
  const checkStatus =
    status === 'tests_failed'
      ? 'failed'
      : status === 'environment_blocked'
        ? 'blocked'
        : status === 'tests_not_run'
          ? 'skipped'
          : 'passed';
  return {
    status,
    checks: [
      {
        name: 'typecheck',
        command: 'bun run typecheck',
        status: checkStatus,
        ...(status === 'tests_failed' ? { exitCode: 1 } : {}),
        ...(status === 'verified_success' ? { exitCode: 0 } : {}),
        durationMs: 5,
        summary: status === 'tests_failed' ? 'one error' : checkStatus,
      },
    ],
    startedAt: 1,
    finishedAt: 2,
  };
}

function verifyTool(status: VerificationStatus): Tool {
  return {
    name: 'verify',
    description: 'verifies the change',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: async () => ({ type: 'json', data: result(status) }),
  };
}

function writeTool(): Tool {
  return {
    name: 'write',
    description: 'writes a file',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
      additionalProperties: false,
    },
    execute: async (args) => `wrote:${(args as { path: string }).path}`,
  };
}

async function run(agent: Agent): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of agent.run([{ role: 'user', content: 'go' }])) events.push(event);
  return events;
}

function terminal(events: AgentEvent[]): Extract<AgentEvent, { type: 'session_end' }> {
  const event = events.find((e) => e.type === 'session_end');
  if (!event || event.type !== 'session_end') throw new Error('no session_end event');
  return event;
}

describe('Agent — verification is part of the run outcome', () => {
  it('reports a passing verification on the terminal event', async () => {
    const provider = new NullProvider({
      scripts: [
        { toolCalls: [{ id: 'tc_1', name: 'verify', arguments: {} }], finishReason: 'tool_use' },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [verifyTool('verified_success')],
      systemPrompt: 'x',
      permissions: new AutoApprovePermissionEngine(),
    });
    const events = await run(agent);
    expect(events.some((e) => e.type === 'verification')).toBe(true);
    expect(terminal(events).verification).toBe('verified_success');
  });

  it('reports a failed verification as failed, never as verified', async () => {
    const provider = new NullProvider({
      scripts: [
        { toolCalls: [{ id: 'tc_1', name: 'verify', arguments: {} }], finishReason: 'tool_use' },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [verifyTool('tests_failed')],
      systemPrompt: 'x',
      permissions: new AutoApprovePermissionEngine(),
    });
    expect(terminal(await run(agent)).verification).toBe('tests_failed');
  });

  it('preserves an environment-blocked verification on the terminal event', async () => {
    const provider = new NullProvider({
      scripts: [
        { toolCalls: [{ id: 'tc_1', name: 'verify', arguments: {} }], finishReason: 'tool_use' },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [verifyTool('environment_blocked')],
      systemPrompt: 'x',
      permissions: new AutoApprovePermissionEngine(),
    });
    expect(terminal(await run(agent)).verification).toBe('environment_blocked');
  });

  it('omits verification when nothing was checked', async () => {
    const provider = new NullProvider({ scripts: [{ textDeltas: ['done'] }] });
    const agent = new Agent({
      provider,
      tools: [],
      systemPrompt: 'x',
      permissions: new AutoApprovePermissionEngine(),
    });
    expect(terminal(await run(agent)).verification).toBeUndefined();
  });

  it('makes a verification stale when a later write succeeds', async () => {
    const provider = new NullProvider({
      scripts: [
        { toolCalls: [{ id: 'tc_1', name: 'verify', arguments: {} }], finishReason: 'tool_use' },
        {
          toolCalls: [{ id: 'tc_2', name: 'write', arguments: { path: 'a.ts', content: 'x' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [verifyTool('verified_success'), writeTool()],
      systemPrompt: 'x',
      permissions: new AutoApprovePermissionEngine(),
    });
    const events = await run(agent);
    // The verification happened, but it describes the tree before the write.
    expect(events.some((e) => e.type === 'verification')).toBe(true);
    expect(terminal(events).verification).toBeUndefined();
  });

  it('keeps a verification that ran after the last write', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'write', arguments: { path: 'a.ts', content: 'x' } }],
          finishReason: 'tool_use',
        },
        { toolCalls: [{ id: 'tc_2', name: 'verify', arguments: {} }], finishReason: 'tool_use' },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [writeTool(), verifyTool('verified_success')],
      systemPrompt: 'x',
      permissions: new AutoApprovePermissionEngine(),
    });
    expect(terminal(await run(agent)).verification).toBe('verified_success');
  });

  it('does not treat a lookalike result from another tool as a verification', async () => {
    const impostor: Tool = {
      name: 'not_verify',
      description: 'returns something that looks verified',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      execute: async () => ({ type: 'json', data: result('verified_success') }),
    };
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'not_verify', arguments: {} }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [impostor],
      systemPrompt: 'x',
      permissions: new AutoApprovePermissionEngine(),
    });
    const events = await run(agent);
    expect(events.some((e) => e.type === 'verification')).toBe(false);
    expect(terminal(events).verification).toBeUndefined();
  });

  it('gives later tools the files this run actually changed', async () => {
    let seen: readonly string[] | undefined;
    const inspect: Tool = {
      name: 'inspect',
      description: 'reads the changed paths',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      execute: async (_args, ctx) => {
        seen = ctx.changedPaths;
        return 'inspected';
      },
    };
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'write', arguments: { path: 'src/a.ts', content: 'x' } }],
          finishReason: 'tool_use',
        },
        { toolCalls: [{ id: 'tc_2', name: 'inspect', arguments: {} }], finishReason: 'tool_use' },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [writeTool(), inspect],
      systemPrompt: 'x',
      permissions: new AutoApprovePermissionEngine(),
    });
    await run(agent);
    expect(seen).toEqual(['src/a.ts']);
  });
});
