import { describe, expect, it } from 'vitest';
import {
  ActionAuthorizationLedger,
  type ToolContext,
  createReviewTool,
  createSubagentTool,
  permissionArgumentsDigest,
  runSubagent,
  stringifyToolResult,
} from '../src/index.js';
import { EchoTool } from './fixtures/echo-tool.js';
import { NullProvider } from './fixtures/null-provider.js';

const env = process.env as Record<string, string>;

function makeCtx(
  provider?: NullProvider,
  tool?: 'subagent' | 'review',
  args?: unknown,
): ToolContext {
  const digest = args === undefined ? undefined : permissionArgumentsDigest(args);
  return {
    cwd: process.cwd(),
    env,
    abortSignal: new AbortController().signal,
    permissions: { check: () => 'allow' },
    ...(tool && digest
      ? {
          approvedActions: [
            {
              kind: 'subagent' as const,
              tool,
              task:
                tool === 'subagent'
                  ? (args as { task: string }).task
                  : (args as { target: string }).target,
              argsDigest: digest,
            },
          ],
          authorizeEffect: async () => true,
        }
      : {}),
    ...(provider ? { provider } : {}),
  };
}

describe('runSubagent', () => {
  it('collects the subagent text and reports steps', async () => {
    const provider = new NullProvider({
      scripts: [{ textDeltas: ['First half ', 'second half.'], finishReason: 'stop' }],
    });

    const result = await runSubagent({
      provider,
      prompt: 'Write a summary',
      systemPrompt: 'You are a helper.',
      tools: [],
      cwd: process.cwd(),
      env,
    });

    expect(result.text).toBe('First half second half.');
    expect(result.steps).toBe(1);
    expect(result.toolCalls).toBe(0);
  });

  it('counts tool calls made by the subagent', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'echo', arguments: { message: 'ping' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'], finishReason: 'stop' },
      ],
    });

    const result = await runSubagent({
      provider,
      prompt: 'Echo ping',
      systemPrompt: 'Use the echo tool.',
      tools: [EchoTool],
      cwd: process.cwd(),
      env,
    });

    expect(result.toolCalls).toBe(1);
    expect(result.text).toBe('done');
    expect(result.steps).toBeGreaterThanOrEqual(1);
  });

  it('creates an isolated agent (fresh context, no shared session)', async () => {
    const provider = new NullProvider({
      scripts: [{ textDeltas: ['isolated'], finishReason: 'stop' }],
    });

    const result = await runSubagent({
      provider,
      prompt: 'Do work',
      systemPrompt: 'You are a helper.',
      tools: [],
      cwd: process.cwd(),
      env,
    });

    expect(result.text).toBe('isolated');
    const systemMessages = provider.expectMessagesOfRole('system');
    expect(systemMessages.length).toBe(1);
    expect(systemMessages[0]?.content).toContain('You are a helper.');
  });
});

describe('createSubagentTool', () => {
  it('refuses direct delegation without an action-bound grant', async () => {
    const provider = new NullProvider({
      scripts: [{ textDeltas: ['should not run'], finishReason: 'stop' }],
    });
    const tool = createSubagentTool({ tools: [] });
    const out = await tool.execute({ task: 'Do a task' }, makeCtx(provider));
    expect(stringifyToolResult(out)).toContain('authorization expired');
    expect(provider.callCount).toBe(0);
  });

  it('does not start after the delegation grant has been revoked', async () => {
    const provider = new NullProvider({
      scripts: [{ textDeltas: ['should not run'], finishReason: 'stop' }],
    });
    const args = { task: 'Do a task' };
    const tool = createSubagentTool({ tools: [] });
    const out = await tool.execute(args, {
      ...makeCtx(provider, 'subagent', args),
      authorizeEffect: async () => false,
    });
    expect(stringifyToolResult(out)).toContain('authorization expired');
    expect(provider.callCount).toBe(0);
  });

  it('does not start after the delegation grant expires', async () => {
    const provider = new NullProvider({
      scripts: [{ textDeltas: ['should not run'], finishReason: 'stop' }],
    });
    const args = { task: 'Do a task' };
    const action = {
      kind: 'subagent' as const,
      tool: 'subagent',
      task: args.task,
      argsDigest: permissionArgumentsDigest(args),
    };
    let now = 10;
    const ledger = new ActionAuthorizationLedger(
      '/workspace',
      'run-1',
      () => 'policy-1',
      () => now,
      25,
    );
    ledger.issue(action, 'once');
    now = 35;
    const tool = createSubagentTool({ tools: [] });
    const out = await tool.execute(args, {
      ...makeCtx(provider),
      approvedActions: [action],
      authorizeEffect: async (approved) => ledger.consumeNext(approved),
    });
    expect(stringifyToolResult(out)).toContain('authorization expired');
    expect(provider.callCount).toBe(0);
  });

  it('returns the subagent report as the tool result', async () => {
    const provider = new NullProvider({
      scripts: [{ textDeltas: ['report body'], finishReason: 'stop' }],
    });
    const tool = createSubagentTool({ tools: [] });

    const args = { task: 'Do a task', name: 'writer' };
    const out = await tool.execute(args, makeCtx(provider, 'subagent', args));

    expect(stringifyToolResult(out)).toContain('writer');
    expect(stringifyToolResult(out)).toContain('report body');
    expect(stringifyToolResult(out)).toContain('steps');
  });

  it('validates the task argument', async () => {
    const tool = createSubagentTool({ tools: [] });
    const out = await tool.execute({}, makeCtx(new NullProvider({ scripts: [] })));
    expect(stringifyToolResult(out)).toContain('non-empty task');
  });

  it('inherits the parent permission engine for subagent tool calls', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'tc_1', name: 'echo', arguments: { message: 'ping' } }],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'], finishReason: 'stop' },
      ],
    });
    const checked: Array<{ kind: string }> = [];
    const tool = createSubagentTool({
      tools: [
        {
          name: 'echo',
          description: 'echo',
          parameters: { type: 'object' },
          execute: async () => 'ping',
        },
      ],
    });

    const out = await tool.execute(
      { task: 'Echo ping', name: 'helper' },
      {
        ...makeCtx(provider, 'subagent', { task: 'Echo ping', name: 'helper' }),
        permissions: {
          check: (action) => {
            checked.push({ kind: action.kind });
            return 'allow';
          },
        },
      },
    );

    expect(stringifyToolResult(out)).toContain('helper');
    expect(checked.some((c) => c.kind === 'other')).toBe(true);
  });

  it('errors when no provider is available in the tool context', async () => {
    const tool = createSubagentTool({ tools: [] });
    const args = { task: 'Do a task' };
    const out = await tool.execute(args, makeCtx(undefined, 'subagent', args));
    expect(stringifyToolResult(out)).toContain('no provider');
  });

  it('runs the subagent on a configured small-model provider', async () => {
    const smallProvider = new NullProvider({
      scripts: [{ textDeltas: ['small model report'], finishReason: 'stop' }],
    });
    const parentProvider = new NullProvider({
      scripts: [{ textDeltas: ['should not be used'], finishReason: 'stop' }],
    });
    const tool = createSubagentTool({ tools: [], provider: smallProvider });

    const args = { task: 'Do a task', name: 'writer' };
    const out = await tool.execute(args, makeCtx(parentProvider, 'subagent', args));

    expect(stringifyToolResult(out)).toContain('small model report');
    expect(stringifyToolResult(out)).not.toContain('should not be used');
    // The small provider handled the subagent generation, not the parent.
    expect(smallProvider.callCount).toBeGreaterThan(0);
    expect(parentProvider.callCount).toBe(0);
  });

  it('enforces a definition tool allowlist and prompt addition', async () => {
    const provider = new NullProvider({
      scripts: [{ textDeltas: ['read-only report'], finishReason: 'stop' }],
    });
    const mkTool = (name: string) => ({
      name,
      description: name,
      parameters: { type: 'object' },
      execute: async () => `${name} ran`,
    });
    const tool = createSubagentTool({
      tools: [mkTool('echo'), mkTool('dangerous')],
      definitions: new Map([
        [
          'scout',
          {
            name: 'scout',
            systemPrompt: 'You are Scout, a read-only investigator.',
            toolAllow: ['echo'],
          },
        ],
      ]),
    });
    const args = { task: 'Investigate', name: 'scout' };
    const out = await tool.execute(args, makeCtx(provider, 'subagent', args));
    const text = stringifyToolResult(out);
    expect(text).toContain('definition scout');
    expect(text).toContain('allowlist echo');
    // The child was only ever offered the allowlisted tool.
    expect(provider.lastRequest?.tools.map((t) => t.name)).toEqual(['echo']);
    const system = provider.expectMessagesOfRole('system');
    expect(system[0]?.content).toContain('You are Scout, a read-only investigator.');
    expect(system[0]?.content).toContain('focused subagent');
  });

  it('enforces a definition tool denylist', async () => {
    const provider = new NullProvider({
      scripts: [{ textDeltas: ['done'], finishReason: 'stop' }],
    });
    const mkTool = (name: string) => ({
      name,
      description: name,
      parameters: { type: 'object' },
      execute: async () => `${name} ran`,
    });
    const tool = createSubagentTool({
      tools: [mkTool('echo'), mkTool('bash')],
      definitions: new Map([['guarded', { name: 'guarded', toolDeny: ['bash'] }]]),
    });
    const args = { task: 'Do it', name: 'guarded' };
    const out = await tool.execute(args, makeCtx(provider, 'subagent', args));
    expect(stringifyToolResult(out)).toContain('denylist bash');
    expect(provider.lastRequest?.tools.map((t) => t.name)).toEqual(['echo']);
  });

  it('pins the child model through provider withModel when a definition requests it', async () => {
    const provider = new NullProvider({
      scripts: [{ textDeltas: ['pinned report'], finishReason: 'stop' }],
    });
    const tool = createSubagentTool({
      tools: [],
      definitions: new Map([['cheap', { name: 'cheap', model: 'small/fast-model' }]]),
    });
    const args = { task: 'Summarize', name: 'cheap' };
    const out = await tool.execute(args, makeCtx(provider, 'subagent', args));
    const text = stringifyToolResult(out);
    expect(text).toContain('model small/fast-model');
    expect(text).toContain('pinned report');
    expect(provider.lastSwitched?.model).toBe('small/fast-model');
    expect(provider.lastSwitched?.callCount).toBeGreaterThan(0);
    expect(provider.callCount).toBe(0);
  });

  it('refuses a model pin the provider cannot honor', async () => {
    const inner = new NullProvider({
      scripts: [{ textDeltas: ['should not run'], finishReason: 'stop' }],
    });
    const bareProvider = {
      id: inner.id,
      model: inner.model,
      capabilities: inner.capabilities,
      complete: (req: Parameters<NullProvider['complete']>[0]) => inner.complete(req),
      estimateTokens: () => 0,
      countTokens: async () => 0,
    };
    const tool = createSubagentTool({
      tools: [],
      definitions: new Map([['cheap', { name: 'cheap', model: 'other/model' }]]),
    });
    const args = { task: 'Summarize', name: 'cheap' };
    const out = await tool.execute(args, {
      ...makeCtx(undefined, 'subagent', args),
      provider: bareProvider,
    });
    expect(stringifyToolResult(out)).toContain('cannot switch models');
    expect(inner.callCount).toBe(0);
  });
});

describe('createReviewTool', () => {
  it('returns the review findings', async () => {
    const provider = new NullProvider({
      scripts: [{ textDeltas: ['ISSUE: wrong constant', 'APPROVE'], finishReason: 'stop' }],
    });
    const tool = createReviewTool({ tools: [] });

    const args = { target: 'src/lib/a.ts' };
    const out = await tool.execute(args, makeCtx(provider, 'review', args));

    expect(stringifyToolResult(out)).toContain('review');
    expect(stringifyToolResult(out)).toContain('ISSUE: wrong constant');
    expect(stringifyToolResult(out)).toContain('APPROVE');
  });

  it('validates the target argument', async () => {
    const tool = createReviewTool({ tools: [] });
    const out = await tool.execute({}, makeCtx(new NullProvider({ scripts: [] })));
    expect(stringifyToolResult(out)).toContain('non-empty target');
  });

  it('runs the reviewer on a configured small-model provider', async () => {
    const smallProvider = new NullProvider({
      scripts: [
        { textDeltas: ['ISSUE: found by small model', 'REQUEST_CHANGES'], finishReason: 'stop' },
      ],
    });
    const parentProvider = new NullProvider({
      scripts: [{ textDeltas: ['should not be used'], finishReason: 'stop' }],
    });
    const tool = createReviewTool({ tools: [], provider: smallProvider });

    const args = { target: 'src/lib/a.ts' };
    const out = await tool.execute(args, makeCtx(parentProvider, 'review', args));

    expect(stringifyToolResult(out)).toContain('ISSUE: found by small model');
    expect(smallProvider.callCount).toBeGreaterThan(0);
    expect(parentProvider.callCount).toBe(0);
  });
});
