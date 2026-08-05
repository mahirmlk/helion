import { describe, expect, it } from 'vitest';
import { Agent, AskAllPermissionEngine, DenyAllPermissionEngine, type Tool } from '../src/index.js';
import { EchoTool } from './fixtures/echo-tool.js';
import { NullProvider } from './fixtures/null-provider.js';

async function collect(agent: Agent, input: string) {
  const events: unknown[] = [];
  for await (const ev of agent.run([{ role: 'user', content: input }])) {
    events.push(ev);
  }
  return events;
}

function makeScriptedCall(): Tool {
  return {
    name: 'read',
    description: 'reads',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
    execute: async (args) => `read:${(args as { path: string }).path}`,
  };
}

function makeScriptedWrite(): Tool {
  return {
    name: 'write',
    description: 'writes',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    },
    execute: async (args) => `wrote:${(args as { path: string }).path}`,
  };
}

function makeScriptedBash(): Tool {
  return {
    name: 'bash',
    description: 'shell',
    parameters: {
      type: 'object',
      properties: { command: { type: 'string' } },
      required: ['command'],
    },
    execute: async (args) => `bash:${(args as { command: string }).command}`,
  };
}

describe('Agent — read tools default to allow', () => {
  it('runs read tools without prompting when engine defaults to allow', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'read', arguments: { path: 'a.txt' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [makeScriptedCall()],
      systemPrompt: 'x',
    });
    const events = await collect(agent, 'read a.txt');
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean; output: string }
      | undefined;
    expect(result?.is_error).toBe(false);
    expect(result?.output).toBe('read:a.txt');
  });
});

describe('Agent — write/bash tools default to ask', () => {
  it('prompts the host before running a write tool', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'write', arguments: { path: 'a.txt', content: 'x' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    let prompted = 0;
    const agent = new Agent({
      provider,
      tools: [makeScriptedWrite()],
      systemPrompt: 'x',
      permissions: new AskAllPermissionEngine(),
      onPermissionRequest: async () => {
        prompted += 1;
        return 'allow';
      },
    });
    await collect(agent, 'write a.txt');
    expect(prompted).toBe(1);
  });

  it('prompts the host before running a bash tool', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'bash', arguments: { command: 'ls' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    let prompted = 0;
    const agent = new Agent({
      provider,
      tools: [makeScriptedBash()],
      systemPrompt: 'x',
      permissions: new AskAllPermissionEngine(),
      onPermissionRequest: async () => {
        prompted += 1;
        return 'allow';
      },
    });
    await collect(agent, 'ls');
    expect(prompted).toBe(1);
  });
});

describe('Agent — permission_required event', () => {
  it('emits a permission_required event before the tool result on ask', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'write', arguments: { path: 'a.txt', content: 'x' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [makeScriptedWrite()],
      systemPrompt: 'x',
      permissions: new AskAllPermissionEngine(),
      onPermissionRequest: async () => 'allow',
    });
    const events = await collect(agent, 'write');
    const types = events.map((e) => (e as { type: string }).type);
    const permIdx = types.indexOf('permission_required');
    const resultIdx = types.indexOf('tool_result');
    expect(permIdx).toBeGreaterThanOrEqual(0);
    expect(resultIdx).toBeGreaterThan(permIdx);
  });

  it('denies the tool when user picks deny', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'write', arguments: { path: 'a.txt', content: 'x' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['ok'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [makeScriptedWrite()],
      systemPrompt: 'x',
      permissions: new AskAllPermissionEngine(),
      onPermissionRequest: async () => 'deny',
    });
    const events = await collect(agent, 'write');
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean; output: string }
      | undefined;
    expect(result?.is_error).toBe(true);
    expect(result?.output).toContain('Denied');
  });
});

describe('Agent — deny wins over auto-approve', () => {
  it('a static deny rule blocks the call regardless of onPermissionRequest', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'bash', arguments: { command: 'sudo reboot' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['ok'] },
      ],
    });
    let prompted = 0;
    const agent = new Agent({
      provider,
      tools: [makeScriptedBash()],
      systemPrompt: 'x',
      permissions: new DenyAllPermissionEngine(),
      onPermissionRequest: async () => {
        prompted += 1;
        return 'allow';
      },
    });
    const events = await collect(agent, 'sudo');
    expect(prompted).toBe(0);
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean; output: string }
      | undefined;
    expect(result?.is_error).toBe(true);
    expect(result?.output).toContain('Denied');
  });
});

describe('Agent — echo tool still works under default policies', () => {
  it('echo is treated as shell and prompts', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'echo', arguments: { message: 'x' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    let prompted = 0;
    const agent = new Agent({
      provider,
      tools: [EchoTool],
      systemPrompt: 'x',
      permissions: new AskAllPermissionEngine(),
      onPermissionRequest: async () => {
        prompted += 1;
        return 'allow';
      },
    });
    await collect(agent, 'echo x');
    expect(prompted).toBe(1);
  });
});
