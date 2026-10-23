import { describe, expect, it } from 'vitest';
import {
  Agent,
  AutoApprovePermissionEngine,
  LoopDetector,
  type Tool,
  callKey,
} from '../src/index.js';
import { NullProvider } from './fixtures/null-provider.js';

const id = (): string => globalThis.crypto.randomUUID();

const FailingToolCall: Tool = {
  name: 'bash',
  description: 'Runs a failing command',
  parameters: {
    type: 'object',
    properties: { command: { type: 'string' } },
    required: ['command'],
  },
  execute: async () => {
    throw new Error('exit code 1: the tests failed');
  },
};

const ReadTool: Tool = {
  name: 'read',
  description: 'Reads a file',
  parameters: {
    type: 'object',
    properties: { path: { type: 'string' } },
    required: ['path'],
  },
  execute: async () => 'contents',
};

async function collect(agent: Agent, input: string) {
  const events: unknown[] = [];
  for await (const ev of agent.run([{ role: 'user', content: input }])) {
    events.push(ev);
  }
  return events;
}

describe('callKey / stableStringify', () => {
  it('is stable across argument key order', () => {
    const a = callKey({ id: id(), name: 'bash', arguments: { command: 'npm test', cwd: '/x' } });
    const b = callKey({ id: id(), name: 'bash', arguments: { cwd: '/x', command: 'npm test' } });
    expect(a).toBe(b);
  });

  it('is sensitive to tool name and argument values', () => {
    expect(callKey({ id: '1', name: 'bash', arguments: { command: 'npm test' } })).not.toBe(
      callKey({ id: '1', name: 'bash', arguments: { command: 'npm run build' } }),
    );
    expect(callKey({ id: '1', name: 'bash', arguments: { command: 'npm test' } })).not.toBe(
      callKey({ id: '1', name: 'glob', arguments: { command: 'npm test' } }),
    );
  });

  it('is stable across nested objects and arrays (mirrors the speculative key)', () => {
    const a = callKey({
      id: '0',
      name: 'read',
      arguments: { ranges: [3, 1, 2], meta: { b: 2, a: 1 } },
    });
    const b = callKey({
      id: '0',
      name: 'read',
      arguments: { meta: { a: 1, b: 2 }, ranges: [3, 1, 2] },
    });
    expect(a).toBe(b);
  });
});

describe('LoopDetector', () => {
  it('stays ok for novel calls', () => {
    const d = new LoopDetector();
    d.record({ id: id(), name: 'bash', arguments: { command: 'npm test' } }, true);
    expect(d.check({ id: id(), name: 'bash', arguments: { command: 'ls' } })).toBe('ok');
  });

  it('warns on the second identical failing call, stops on the third', () => {
    const d = new LoopDetector();
    const make = () => ({ id: id(), name: 'bash', arguments: { command: 'npm test' } });
    d.record(make(), true);
    expect(d.check(make())).toBe('warn');
    d.record(make(), true);
    expect(d.check(make())).toBe('stop');
  });

  it('ignores repeated calls that succeeded (e.g. re-reads)', () => {
    const d = new LoopDetector();
    const make = () => ({ id: id(), name: 'read', arguments: { path: 'src/a.ts' } });
    d.record(make(), false);
    expect(d.check(make())).toBe('ok');
    d.record(make(), false);
    expect(d.check(make())).toBe('ok');
  });

  it('forgets calls outside the rolling window', () => {
    const d = new LoopDetector({ windowSize: 3 });
    const make = () => ({ id: id(), name: 'bash', arguments: { command: 't' } });
    d.record(make(), true);
    d.record({ id: id(), name: 'read', arguments: { path: 'a' } }, false);
    d.record({ id: id(), name: 'read', arguments: { path: 'b' } }, false);
    d.record({ id: id(), name: 'read', arguments: { path: 'c' } }, false);
    expect(d.check(make())).toBe('ok');
  });

  it('honors a skip predicate', () => {
    const d = new LoopDetector({ skip: (name) => name === 'bash' });
    d.record({ id: '1', name: 'bash', arguments: {} }, true);
    expect(d.check({ id: '2', name: 'bash', arguments: {} })).toBe('ok');
  });
});

describe('Agent — loop circuit breaker', () => {
  it('intercepts the second failing attempt and ends on the third with an error', async () => {
    const scripts = Array.from({ length: 4 }, () => ({
      toolCalls: [{ id: id(), name: 'bash', arguments: { command: 'npm test' } }],
      finishReason: 'tool_use',
    }));
    const provider = new NullProvider({ scripts });
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [FailingToolCall],
      systemPrompt: 'x',
      loopDetector: new LoopDetector(),
      maxSteps: 8,
    });

    const events = await collect(agent, 'run the tests');
    const end = events.at(-1) as { type: 'session_end'; reason: string; message?: string };
    expect(end.reason).toBe('error');
    expect(end.message).toContain('stuck');

    const toolResults = events.filter(
      (e): e is { type: 'tool_result'; is_error: boolean; output: string } =>
        (e as { type: string }).type === 'tool_result',
    );
    expect(toolResults.length).toBeGreaterThanOrEqual(2);
    const intercepted = toolResults.find((t) => t.output.startsWith('[Loop detected]'));
    expect(intercepted).toBeDefined();
    expect(intercepted?.is_error).toBe(true);

    const messages = provider.lastRequest?.messages ?? [];
    const admonition = messages.findIndex(
      (m) => m.role === 'system' && m.content.includes('in a loop'),
    );
    expect(admonition).toBeGreaterThan(0);
    expect(messages[admonition - 1]?.role).toBe('tool');
  });

  it('appends the loop admonition after every tool result in the turn', async () => {
    const detector = new LoopDetector();
    detector.record({ id: 'prior', name: 'bash', arguments: { command: 'npm test' } }, true);
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [
            { id: 'bash-2', name: 'bash', arguments: { command: 'npm test' } },
            { id: 'read-1', name: 'read', arguments: { path: 'a.ts' } },
          ],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'], finishReason: 'stop' },
      ],
    });
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [FailingToolCall, ReadTool],
      systemPrompt: 'x',
      loopDetector: detector,
      maxSteps: 3,
    });

    await collect(agent, 'run the tests');
    const messages = provider.lastRequest?.messages ?? [];
    const admonition = messages.findIndex(
      (m) =>
        m.role === 'system' && typeof m.content === 'string' && m.content.includes('in a loop'),
    );
    expect(admonition).toBeGreaterThan(0);
    expect(messages[admonition - 1]).toMatchObject({ role: 'tool', tool_call_id: 'read-1' });
    expect(
      messages.filter(
        (m) =>
          m.role === 'system' && typeof m.content === 'string' && m.content.includes('in a loop'),
      ),
    ).toHaveLength(1);
  });

  it('without a loop detector, repeated failing calls run to max_steps', async () => {
    const scripts = Array.from({ length: 5 }, () => ({
      toolCalls: [{ id: id(), name: 'bash', arguments: { command: 'npm test' } }],
      finishReason: 'tool_use',
    }));
    const provider = new NullProvider({ scripts });
    const agent = new Agent({
      permissions: new AutoApprovePermissionEngine(),
      provider,
      tools: [FailingToolCall],
      systemPrompt: 'x',
      maxSteps: 3,
    });
    const events = await collect(agent, 'run the tests');
    const end = events.at(-1) as { type: 'session_end'; reason: string };
    expect(end.reason).toBe('max_steps');
  });
});
