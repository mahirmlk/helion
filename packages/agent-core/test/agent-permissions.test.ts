import { describe, expect, it } from 'vitest';
import {
  Agent,
  AskAllPermissionEngine,
  CallbackPermissionEngine,
  DenyAllPermissionEngine,
  type PermissionAction,
  type PermissionDecision,
  type PermissionEngine,
  type Tool,
} from '../src/index.js';
import { EchoTool } from './fixtures/echo-tool.js';
import { NullProvider } from './fixtures/null-provider.js';

describe('CallbackPermissionEngine exact remembered actions', () => {
  it('does not reuse a remembered MCP grant for a changed descriptor fingerprint', async () => {
    const engine = new CallbackPermissionEngine(async () => 'ask');
    const original: PermissionAction = {
      kind: 'other',
      tool: 'mcp_demo_write',
      origin: 'mcp',
      source: 'demo@schema-v1',
      argsDigest: 'args-v1',
    };
    engine.remember(original, 'allow', 'session');

    expect(await engine.check(original)).toBe('allow');
    expect(await engine.check({ ...original, source: 'demo@schema-v2' })).toBe('ask');
    expect(await engine.check({ ...original, argsDigest: 'args-v2' })).toBe('ask');
  });
});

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

  it('denies write tools when no engine is supplied (fail-closed default)', async () => {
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
    });
    const events = await collect(agent, 'write a.txt');
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean; output: string }
      | undefined;
    expect(result?.is_error).toBe(true);
    expect(result?.output).toContain('Denied by policy');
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

  it('authorizes web_read as a network action for its URL', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [
            { id: 'tc_1', name: 'web_read', arguments: { url: 'https://example.com/article' } },
          ],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    let promptedAction: PermissionAction | undefined;
    const agent = new Agent({
      provider,
      tools: [
        {
          name: 'web_read',
          description: 'Read a public page',
          parameters: {
            type: 'object',
            properties: { url: { type: 'string' } },
            required: ['url'],
          },
          execute: async () => 'article text',
        },
      ],
      systemPrompt: 'x',
      permissions: new AskAllPermissionEngine(),
      onPermissionRequest: async (action) => {
        promptedAction = action;
        return 'allow';
      },
    });

    await collect(agent, 'read this page');

    expect(promptedAction).toMatchObject({
      kind: 'network',
      url: 'https://example.com/article',
      tool: 'web_read',
    });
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

describe('Agent — scoped decisions are remembered', () => {
  it('records allow_always into the permission engine via remember', async () => {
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
    const engine = new AskAllPermissionEngine();
    const remembered: Array<{ action: unknown; decision: unknown; scope: unknown }> = [];
    engine.remember = (action, decision, scope) => {
      remembered.push({ action, decision, scope });
    };
    const agent = new Agent({
      provider,
      tools: [makeScriptedWrite()],
      systemPrompt: 'x',
      permissions: engine,
      onPermissionRequest: async () => {
        prompted += 1;
        return 'allow_always' as const;
      },
    });
    await collect(agent, 'write');
    expect(prompted).toBe(1);
    expect(remembered).toHaveLength(1);
    expect(remembered[0]?.decision).toBe('allow');
    expect(remembered[0]?.scope).toBe('always');
  });

  it('records deny_always as a deny remember', async () => {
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
    const engine = new AskAllPermissionEngine();
    const remembered: Array<{ decision: unknown; scope: unknown }> = [];
    engine.remember = (action, decision, scope) => {
      void action;
      remembered.push({ decision, scope });
    };
    const agent = new Agent({
      provider,
      tools: [makeScriptedBash()],
      systemPrompt: 'x',
      permissions: engine,
      onPermissionRequest: async () => {
        prompted += 1;
        return 'deny_always' as const;
      },
    });
    const events = await collect(agent, 'bash');
    expect(prompted).toBe(1);
    expect(remembered).toHaveLength(1);
    expect(remembered[0]?.decision).toBe('deny');
    expect(remembered[0]?.scope).toBe('always');
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean }
      | undefined;
    expect(result?.is_error).toBe(true);
  });
});

describe('Agent — abort interrupts pending permission requests', () => {
  it('resolves a parked permission prompt to deny when the run aborts', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'bash', arguments: { command: 'ls' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['ok'] },
      ],
    });
    const controller = new AbortController();
    const agent = new Agent({
      provider,
      tools: [makeScriptedBash()],
      systemPrompt: 'x',
      permissions: new AskAllPermissionEngine(),
      abortSignal: controller.signal,
      onPermissionRequest: () => new Promise(() => {}),
    });
    setTimeout(() => controller.abort(), 30);
    const events = await collect(agent, 'sudo');
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean; output: string }
      | undefined;
    expect(result?.is_error).toBe(true);
    expect(events.some((e) => (e as { type: string }).type === 'session_end')).toBe(true);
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

describe('Agent — only explicit allow decisions grant execution (IMP-010)', () => {
  async function runWithAnswer(answer: unknown): Promise<{
    isError: boolean;
    output: string;
  }> {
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
      // The handler's declared return type is a closed union, but the value
      // arrives over a trust boundary (IPC frame, stdin line) where the type
      // system cannot vouch for it.
      onPermissionRequest: async () => answer as never,
    });
    const events = await collect(agent, 'write a.txt');
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean; output: string }
      | undefined;
    return { isError: result?.is_error === true, output: result?.output ?? '' };
  }

  it('grants execution for the three explicit allow answers', async () => {
    for (const answer of ['allow', 'allow_session', 'allow_always'] as const) {
      const result = await runWithAnswer(answer);
      expect(result.isError).toBe(false);
    }
  });

  it('denies execution for an unrecognized answer', async () => {
    for (const answer of ['ALLOW', 'allow ', 'yes', 'true', '', 'allow_always ', 'maybe']) {
      const result = await runWithAnswer(answer);
      expect(result.isError).toBe(true);
      expect(result.output).toContain('Denied by user');
    }
  });

  it('denies execution for a non-string answer', async () => {
    for (const answer of [undefined, null, 1, true, {}, []]) {
      const result = await runWithAnswer(answer);
      expect(result.isError).toBe(true);
      expect(result.output).toContain('Denied by user');
    }
  });

  it('does not remember a scope for an unrecognized answer', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'write', arguments: { path: 'a.txt', content: 'x' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    const engine = new AskAllPermissionEngine();
    const remembered: unknown[] = [];
    engine.remember = (action, decision, scope) => {
      void action;
      void decision;
      remembered.push(scope);
    };
    const agent = new Agent({
      provider,
      tools: [makeScriptedWrite()],
      systemPrompt: 'x',
      permissions: engine,
      onPermissionRequest: async () => 'allow_forever' as never,
    });
    await collect(agent, 'write');
    expect(remembered).toHaveLength(0);
  });
});

describe('Agent — an unrecognized engine decision denies (IMP-010)', () => {
  it('treats a decision outside the vocabulary as a denial', async () => {
    class BrokenEngine implements PermissionEngine {
      async check(_action: PermissionAction): Promise<PermissionDecision> {
        return 'maybe' as PermissionDecision;
      }
    }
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
      permissions: new BrokenEngine(),
    });
    const events = await collect(agent, 'read a.txt');
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean; output: string }
      | undefined;
    expect(result?.is_error).toBe(true);
    expect(result?.output).toContain('unrecognized permission decision');
  });
});

describe('Agent — sensitive files (IMP-018)', () => {
  it('denies a read of a sensitive file under the default engine', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'read', arguments: { path: '.env' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [makeScriptedCall()],
      systemPrompt: 'x',
      cwd: '/project',
    });
    const events = await collect(agent, 'read .env');
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean; output: string }
      | undefined;
    expect(result?.is_error).toBe(true);
    expect(result?.output).toContain('Denied');
  });

  it('allows an ordinary read under the default engine', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'read', arguments: { path: 'src/a.ts' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [makeScriptedCall()],
      systemPrompt: 'x',
      cwd: '/project',
    });
    const events = await collect(agent, 'read src/a.ts');
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean; output: string }
      | undefined;
    expect(result?.is_error).toBe(false);
  });
});

describe('Agent — tool result integrity', () => {
  it('synthesizes a failed tool_result when the executor throws before its first event', async () => {
    // A rejecting permission engine makes executeToolCall throw before any
    // yield; the merge must still produce a tool_result or the transcript
    // would contain a tool_call with no matching tool message.
    class RejectingEngine implements PermissionEngine {
      async check(_action: PermissionAction): Promise<PermissionDecision> {
        throw new Error('engine bug');
      }
    }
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
      permissions: new RejectingEngine(),
    });
    const events = await collect(agent, 'read a.txt');
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { id: string; is_error: boolean; output: string }
      | undefined;
    expect(result?.id).toBe('tc_1');
    expect(result?.is_error).toBe(true);
    expect(result?.output).toContain('failed before producing a result');
    const end = events.at(-1) as { type: string; reason?: string };
    expect(end.type).toBe('session_end');
    expect(end.reason).toBe('completed');
  });
});

describe('Agent — planned permission actions', () => {
  function makePlannedTool(state: { executed: number }): Tool {
    return {
      name: 'planned_checks',
      description: 'runs the checks it plans',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      planPermissionActions: async () => [
        { kind: 'shell', command: 'bun run typecheck', cwd: process.cwd() },
        { kind: 'shell', command: 'bun run test', cwd: process.cwd() },
      ],
      execute: async () => {
        state.executed += 1;
        return 'checks ran';
      },
    };
  }

  function providerFor(toolName: string): NullProvider {
    return new NullProvider({
      scripts: [
        { toolCalls: [{ id: 'tc_1', name: toolName, arguments: {} }], finishReason: 'tool_use' },
        { textDeltas: ['done'] },
      ],
    });
  }

  it('asks for each planned action, then executes the tool once', async () => {
    const state = { executed: 0 };
    const prompts: PermissionAction[] = [];
    const agent = new Agent({
      provider: providerFor('planned_checks'),
      tools: [makePlannedTool(state)],
      systemPrompt: 'x',
      permissions: new AskAllPermissionEngine(),
      onPermissionRequest: async (request) => {
        prompts.push(request);
        return 'allow';
      },
    });
    const events = await collect(agent, 'go');
    expect(state.executed).toBe(1);
    expect(prompts.map((p) => (p.kind === 'shell' ? p.command : p.kind))).toEqual([
      'bun run typecheck',
      'bun run test',
    ]);
    const required = events.filter((e) => (e as { type: string }).type === 'permission_required');
    expect(required).toHaveLength(2);
  });

  it('does not execute when a later planned action is denied', async () => {
    const state = { executed: 0 };
    let prompted = 0;
    const agent = new Agent({
      provider: providerFor('planned_checks'),
      tools: [makePlannedTool(state)],
      systemPrompt: 'x',
      permissions: new AskAllPermissionEngine(),
      onPermissionRequest: async () => {
        prompted += 1;
        return prompted === 1 ? 'allow' : 'deny';
      },
    });
    const events = await collect(agent, 'go');
    expect(state.executed).toBe(0);
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean; output: string }
      | undefined;
    expect(result?.is_error).toBe(true);
    expect(result?.output).toContain('Denied by user');
    expect(result?.output).toContain('bun run test');
  });

  it('honours a deny rule on the tool before asking for any action', async () => {
    const state = { executed: 0 };
    const engine: PermissionEngine = {
      async check(action) {
        return action.kind === 'other' && action.tool === 'planned_checks' ? 'deny' : 'ask';
      },
    };
    let prompted = 0;
    const agent = new Agent({
      provider: providerFor('planned_checks'),
      tools: [makePlannedTool(state)],
      systemPrompt: 'x',
      permissions: engine,
      onPermissionRequest: async () => {
        prompted += 1;
        return 'allow';
      },
    });
    const events = await collect(agent, 'go');
    expect(prompted).toBe(0);
    expect(state.executed).toBe(0);
    const result = events.find((e) => (e as { type: string }).type === 'tool_result') as
      | { is_error: boolean; output: string }
      | undefined;
    expect(result?.is_error).toBe(true);
    expect(result?.output).toContain('Denied by policy: planned_checks');
  });

  it('remembers a session decision for each planned action', async () => {
    const state = { executed: 0 };
    const engine = new AskAllPermissionEngine();
    const remembered: Array<{ command: string; scope: string }> = [];
    engine.remember = (action, _decision, scope) => {
      if (action.kind === 'shell') remembered.push({ command: action.command, scope });
    };
    const agent = new Agent({
      provider: providerFor('planned_checks'),
      tools: [makePlannedTool(state)],
      systemPrompt: 'x',
      permissions: engine,
      onPermissionRequest: async () => 'allow_session',
    });
    await collect(agent, 'go');
    expect(state.executed).toBe(1);
    expect(remembered).toEqual([
      { command: 'bun run typecheck', scope: 'session' },
      { command: 'bun run test', scope: 'session' },
    ]);
  });
});

describe('Agent — remembered permission revocation', () => {
  it('revalidates a remembered grant at the effect boundary', async () => {
    let revoked = false;
    let effectAuthorized = false;
    const permissions: PermissionEngine = {
      check: async () => 'allow',
      explain: async () => ({
        decision: 'allow',
        source: { kind: 'remembered', label: 'project:allow' },
      }),
      revalidate: async () => (revoked ? 'ask' : 'allow'),
    };
    const tool: Tool = {
      name: 'external_action',
      description: 'performs an external action',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      authorizeEffectAtExecution: true,
      execute: async (_args, ctx) => {
        revoked = true;
        const approved = ctx.approvedActions?.[0];
        effectAuthorized =
          approved !== undefined && (await ctx.authorizeEffect?.(approved)) === true;
        return 'finished';
      },
    };
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'external_action', arguments: {} }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({ provider, tools: [tool], systemPrompt: 'x', permissions });

    await collect(agent, 'run the external action');

    expect(effectAuthorized).toBe(false);
  });
});
