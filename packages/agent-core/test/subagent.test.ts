import { describe, expect, it } from 'vitest';
import {
  type ToolContext,
  createReviewTool,
  createSubagentTool,
  runSubagent,
  stringifyToolResult,
} from '../src/index.js';
import { EchoTool } from './fixtures/echo-tool.js';
import { NullProvider } from './fixtures/null-provider.js';

const env = process.env as Record<string, string>;

function makeCtx(provider?: NullProvider): ToolContext {
  return {
    cwd: process.cwd(),
    env,
    abortSignal: new AbortController().signal,
    permissions: { check: () => 'allow' },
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
  it('returns the subagent report as the tool result', async () => {
    const provider = new NullProvider({
      scripts: [{ textDeltas: ['report body'], finishReason: 'stop' }],
    });
    const tool = createSubagentTool({ tools: [] });

    const out = await tool.execute({ task: 'Do a task', name: 'writer' }, makeCtx(provider));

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
        ...makeCtx(provider),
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
    const out = await tool.execute({ task: 'Do a task' }, makeCtx());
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

    const out = await tool.execute({ task: 'Do a task', name: 'writer' }, makeCtx(parentProvider));

    expect(stringifyToolResult(out)).toContain('small model report');
    expect(stringifyToolResult(out)).not.toContain('should not be used');
    // The small provider handled the subagent generation, not the parent.
    expect(smallProvider.callCount).toBeGreaterThan(0);
    expect(parentProvider.callCount).toBe(0);
  });
});

describe('createReviewTool', () => {
  it('returns the review findings', async () => {
    const provider = new NullProvider({
      scripts: [{ textDeltas: ['ISSUE: wrong constant', 'APPROVE'], finishReason: 'stop' }],
    });
    const tool = createReviewTool({ tools: [] });

    const out = await tool.execute({ target: 'src/lib/a.ts' }, makeCtx(provider));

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

    const out = await tool.execute({ target: 'src/lib/a.ts' }, makeCtx(parentProvider));

    expect(stringifyToolResult(out)).toContain('ISSUE: found by small model');
    expect(smallProvider.callCount).toBeGreaterThan(0);
    expect(parentProvider.callCount).toBe(0);
  });
});
