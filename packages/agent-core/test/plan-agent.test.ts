import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionStore } from '@helion/sessions';
import { describe, expect, it } from 'vitest';
import {
  AutoApprovePermissionEngine,
  type CompletionChunk,
  type ModelProvider,
  PlanAgent,
  PlanExecutor,
  type ProviderCapabilities,
  type ProviderId,
  type Tool,
} from '../src/index.js';
import { NullProvider } from './fixtures/null-provider.js';

function makeProvider(emit: () => AsyncIterable<CompletionChunk>): ModelProvider {
  return {
    id: 'anthropic' as ProviderId,
    model: 'test',
    capabilities: {
      toolCalling: 'native',
      streaming: 'sse',
      maxContextTokens: 100_000,
      supportsImages: false,
      supportsPromptCache: false,
    } satisfies ProviderCapabilities,
    complete: emit,
    estimateTokens: () => 0,
    countTokens: async () => 0,
  };
}

async function collectEvents<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of iter) out.push(x);
  return out;
}

describe('PlanAgent', () => {
  it('yields a plan_proposed event instead of executing tools', async () => {
    const provider = makeProvider(async function* () {
      yield { type: 'message_start' };
      yield { type: 'text_delta', text: 'I will do this.' };
      yield {
        type: 'tool_call_start',
        id: 'call_1',
        name: 'read',
      };
      yield {
        type: 'tool_call_end',
        id: 'call_1',
        name: 'read',
        arguments: { path: 'foo' },
      };
      yield {
        type: 'message_end',
        finish_reason: 'tool_use',
        usage: { input_tokens: 10, output_tokens: 5 },
      };
    });

    const agent = new PlanAgent({
      provider,
      tools: [
        {
          name: 'read',
          description: 'r',
          parameters: { type: 'object', properties: { path: { type: 'string' } } },
          execute: async () => 'should never run',
        },
      ],
      systemPrompt: 'sys',
    });
    const events = await collectEvents(agent.run([{ role: 'user', content: 'go' }]));
    const types = events.map((e) => e.type);
    expect(types).toContain('plan_proposed');
    expect(types).toContain('session_end');
    const planEv = events.find((e) => e.type === 'plan_proposed');
    expect(planEv).toBeDefined();
    if (planEv?.type === 'plan_proposed') {
      expect(planEv.steps[0]?.tool).toBe('read');
      expect(planEv.steps[0]?.args).toEqual({ path: 'foo' });
    }
    const toolResult = events.find((e) => e.type === 'tool_result');
    expect(toolResult).toBeUndefined();
  });

  it('keeps project rules and reports usage while planning', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [{ id: 'plan-call', name: 'read', arguments: { path: 'a' } }],
          finishReason: 'tool_use',
          usage: { input_tokens: 10, output_tokens: 5 },
        },
      ],
    });
    const agent = new PlanAgent({
      provider,
      tools: [
        {
          name: 'read',
          description: 'r',
          parameters: { type: 'object' },
          execute: async () => '',
        },
      ],
      systemPrompt: 'Base system prompt.',
      rules: { content: '- Always use Vitest.', source: '.helion/rules.md', trusted: true },
    });

    const events = await collectEvents(agent.run([{ role: 'user', content: 'plan' }]));

    const system = provider.expectMessagesOfRole('system')[0]?.content ?? '';
    expect(system.startsWith('Base system prompt.')).toBe(true);
    expect(system).toContain('<project_rules source=".helion/rules.md" trust="trusted">');
    expect(system).toContain('- Always use Vitest.');

    const end = events.find((e) => e.type === 'session_end');
    expect(end).toBeDefined();
    if (end?.type === 'session_end') {
      expect(end.usage?.input_tokens).toBe(10);
      expect(end.usage?.output_tokens).toBe(5);
    }
  });

  it('persists an answer for the proposed plan so the session can resume', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-plan-session-'));
    const store = new SessionStore(dir);
    await store.init();
    try {
      const provider = makeProvider(async function* () {
        yield { type: 'message_start' };
        yield { type: 'tool_call_start', id: 'plan-call', name: 'write' };
        yield {
          type: 'tool_call_end',
          id: 'plan-call',
          name: 'write',
          arguments: { path: 'file.txt', content: 'x' },
        };
        yield { type: 'message_end', finish_reason: 'tool_use' };
      });
      const agent = new PlanAgent({
        provider,
        tools: [
          {
            name: 'write',
            description: 'write',
            parameters: { type: 'object' },
            execute: async () => 'should never run',
          },
        ],
        systemPrompt: 's',
        sessionStore: store,
        sessionId: 'plan-session',
      });

      await collectEvents(agent.run([{ role: 'user', content: 'propose a plan' }]));
      await agent.flushSessionWrites();

      const loaded = await store.load('plan-session');
      const assistant = loaded?.messages.find((m) => m.role === 'assistant');
      expect(assistant?.role).toBe('assistant');
      if (assistant?.role === 'assistant') {
        expect(assistant.tool_calls?.[0]?.id).toBe('plan-call');
      }
      const answer = loaded?.messages.find(
        (m) => m.role === 'tool' && m.tool_call_id === 'plan-call',
      );
      expect(answer).toBeDefined();
      if (answer?.role === 'tool') {
        expect(answer.content).toContain('not executed');
      }
    } finally {
      await store.close();
      await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it('emits finish_reason: plan and session_end reason: plan', async () => {
    const provider = makeProvider(async function* () {
      yield { type: 'message_start' };
      yield { type: 'tool_call_start', id: 'c1', name: 'noop' };
      yield { type: 'tool_call_end', id: 'c1', name: 'noop', arguments: {} };
      yield { type: 'message_end', finish_reason: 'tool_use' };
    });
    const agent = new PlanAgent({
      provider,
      tools: [
        {
          name: 'noop',
          description: 'n',
          parameters: { type: 'object' },
          execute: async () => '',
        },
      ],
      systemPrompt: 's',
    });
    const events = await collectEvents(agent.run([{ role: 'user', content: 'go' }]));
    const msgEnds = events.filter((e) => e.type === 'message_end');
    const last = msgEnds[msgEnds.length - 1];
    expect(last).toBeDefined();
    if (last?.type === 'message_end') {
      expect(last.finish_reason).toBe('plan');
    }
    const end = events.find((e) => e.type === 'session_end');
    expect(end).toBeDefined();
    if (end?.type === 'session_end') {
      expect(end.reason).toBe('plan');
    }
  });

  it('emits exactly one terminal event (IMP-024)', async () => {
    const provider = makeProvider(async function* () {
      yield { type: 'message_start' };
      yield { type: 'tool_call_start', id: 'c1', name: 'noop' };
      yield { type: 'tool_call_end', id: 'c1', name: 'noop', arguments: {} };
      yield { type: 'message_end', finish_reason: 'tool_use' };
    });
    const agent = new PlanAgent({
      provider,
      tools: [
        {
          name: 'noop',
          description: 'n',
          parameters: { type: 'object' },
          execute: async () => '',
        },
      ],
      systemPrompt: 's',
    });
    const events = await collectEvents(agent.run([{ role: 'user', content: 'go' }]));
    const ends = events.filter((e) => e.type === 'session_end');
    expect(ends).toHaveLength(1);
    // The terminal event is the last one.
    expect(events[events.length - 1]?.type).toBe('session_end');
  });

  it('ends the run once when the turn has more than one tool call (IMP-024)', async () => {
    // Two calls in one turn: the plan path ends the run, and it must end it
    // once — not once per call.
    const provider = makeProvider(async function* () {
      yield { type: 'message_start' };
      yield { type: 'tool_call_start', id: 'c1', name: 'noop' };
      yield { type: 'tool_call_end', id: 'c1', name: 'noop', arguments: {} };
      yield { type: 'tool_call_start', id: 'c2', name: 'noop' };
      yield { type: 'tool_call_end', id: 'c2', name: 'noop', arguments: {} };
      yield { type: 'message_end', finish_reason: 'tool_use' };
    });
    const agent = new PlanAgent({
      provider,
      tools: [
        {
          name: 'noop',
          description: 'n',
          parameters: { type: 'object' },
          execute: async () => '',
        },
      ],
      systemPrompt: 's',
    });
    const events = await collectEvents(agent.run([{ role: 'user', content: 'go' }]));
    const ends = events.filter((e) => e.type === 'session_end');
    expect(ends).toHaveLength(1);
    expect(events[events.length - 1]?.type).toBe('session_end');
    const plans = events.filter((e) => e.type === 'plan_proposed');
    expect(plans).toHaveLength(1);
    if (plans[0]?.type === 'plan_proposed') {
      expect(plans[0].steps.map((step) => step.id)).toEqual(['c1', 'c2']);
    }
  });

  it('answers every proposed step when calls land in different batches', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-plan-multi-'));
    const store = new SessionStore(dir);
    await store.init();
    try {
      const provider = makeProvider(async function* () {
        yield { type: 'message_start' };
        yield { type: 'tool_call_start', id: 'c1', name: 'noop' };
        yield { type: 'tool_call_end', id: 'c1', name: 'noop', arguments: {} };
        yield { type: 'tool_call_start', id: 'c2', name: 'noop' };
        yield { type: 'tool_call_end', id: 'c2', name: 'noop', arguments: {} };
        yield { type: 'message_end', finish_reason: 'tool_use' };
      });
      const agent = new PlanAgent({
        provider,
        tools: [
          {
            name: 'noop',
            description: 'n',
            parameters: { type: 'object' },
            execute: async () => '',
          },
        ],
        systemPrompt: 's',
        sessionStore: store,
        sessionId: 'plan-multi',
      });

      const events = await collectEvents(agent.run([{ role: 'user', content: 'plan' }]));
      const plans = events.filter((e) => e.type === 'plan_proposed');
      expect(plans).toHaveLength(1);
      if (plans[0]?.type === 'plan_proposed') {
        expect(plans[0].steps.map((step) => step.id)).toEqual(['c1', 'c2']);
      }
      expect(events.filter((e) => e.type === 'session_end')).toHaveLength(1);
      expect(events.at(-1)?.type).toBe('session_end');

      await agent.flushSessionWrites();
      const loaded = await store.load('plan-multi');
      const assistant = loaded?.messages.find((m) => m.role === 'assistant');
      expect(assistant?.role).toBe('assistant');
      if (assistant?.role === 'assistant') {
        expect(assistant.tool_calls?.map((call) => call.id)).toEqual(['c1', 'c2']);
      }
      const answers = (loaded?.messages ?? []).filter((m) => m.role === 'tool');
      expect(answers.map((m) => (m.role === 'tool' ? m.tool_call_id : undefined))).toEqual([
        'c1',
        'c2',
      ]);
      for (const answer of answers) {
        if (answer.role === 'tool') expect(answer.content).toContain('not executed');
      }
    } finally {
      await store.close();
      await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it('ends the run once when the calls run in the same batch (IMP-024)', async () => {
    // Reads are safe to parallelize, so both calls land in one batch and run
    // together. The plan path still ends the run once.
    const provider = makeProvider(async function* () {
      yield { type: 'message_start' };
      yield { type: 'tool_call_start', id: 'c1', name: 'read' };
      yield { type: 'tool_call_end', id: 'c1', name: 'read', arguments: { path: 'a' } };
      yield { type: 'tool_call_start', id: 'c2', name: 'read' };
      yield { type: 'tool_call_end', id: 'c2', name: 'read', arguments: { path: 'b' } };
      yield { type: 'message_end', finish_reason: 'tool_use' };
    });
    const agent = new PlanAgent({
      provider,
      tools: [
        {
          name: 'read',
          description: 'r',
          parameters: { type: 'object' },
          execute: async () => '',
        },
      ],
      systemPrompt: 's',
    });
    const events = await collectEvents(agent.run([{ role: 'user', content: 'go' }]));
    const ends = events.filter((e) => e.type === 'session_end');
    expect(ends).toHaveLength(1);
    expect(events[events.length - 1]?.type).toBe('session_end');
  });
});

describe('PlanExecutor', () => {
  const tools: Tool[] = [
    {
      name: 'noop',
      description: 'n',
      parameters: { type: 'object' },
      execute: async () => 'ok',
    },
    {
      name: 'boom',
      description: 'b',
      parameters: { type: 'object' },
      execute: async () => {
        throw new Error('kaboom');
      },
    },
  ];

  it('executes approved steps one at a time with kanban transitions', async () => {
    const executor = new PlanExecutor({
      permissions: new AutoApprovePermissionEngine(),
      provider: makeProvider(async function* () {}),
      tools,
      systemPrompt: 's',
    });
    const events = await collectEvents(
      executor.runSteps('plan1', [
        { id: 'p1', tool: 'noop', args: {}, rationale: 'step 1' },
        { id: 'p2', tool: 'noop', args: {}, rationale: 'step 2' },
      ]),
    );
    const statuses = events
      .filter((e) => e.type === 'plan_step_status')
      .map((e) => (e.type === 'plan_step_status' ? { id: e.stepId, status: e.status } : null));
    expect(statuses).toEqual([
      { id: 'p1', status: 'running' },
      { id: 'p1', status: 'done' },
      { id: 'p2', status: 'running' },
      { id: 'p2', status: 'done' },
    ]);
    const results = events
      .filter((e) => e.type === 'tool_result')
      .map((e) => (e.type === 'tool_result' ? { id: e.id, isError: e.is_error } : null));
    expect(results).toEqual([
      { id: 'p1', isError: false },
      { id: 'p2', isError: false },
    ]);
  });

  it('marks a failing step as error and keeps going', async () => {
    const executor = new PlanExecutor({
      permissions: new AutoApprovePermissionEngine(),
      provider: makeProvider(async function* () {}),
      tools,
      systemPrompt: 's',
    });
    const events = await collectEvents(
      executor.runSteps('plan2', [
        { id: 'p1', tool: 'boom', args: {}, rationale: 'fails' },
        { id: 'p2', tool: 'noop', args: {}, rationale: 'recover' },
      ]),
    );
    const statuses = events
      .filter((e) => e.type === 'plan_step_status')
      .map((e) => (e.type === 'plan_step_status' ? { id: e.stepId, status: e.status } : null));
    expect(statuses).toEqual([
      { id: 'p1', status: 'running' },
      { id: 'p1', status: 'error' },
      { id: 'p2', status: 'running' },
      { id: 'p2', status: 'done' },
    ]);
  });

  it('stops after an in-flight step is aborted and reports an aborted run', async () => {
    const controller = new AbortController();
    let laterStepExecutions = 0;
    const laterStep: Tool = {
      ...tools[0]!,
      execute: async () => {
        laterStepExecutions += 1;
        return 'ok';
      },
    };
    const executor = new PlanExecutor({
      abortSignal: controller.signal,
      permissions: new AutoApprovePermissionEngine(),
      provider: makeProvider(async function* () {}),
      tools: [
        {
          name: 'wait',
          description: 'wait for cancellation',
          parameters: { type: 'object' },
          execute: async () =>
            new Promise<string>((resolve) => setTimeout(() => resolve('late'), 100)),
        },
        laterStep,
      ],
      systemPrompt: 's',
    });
    const abortTimer = setTimeout(() => controller.abort(), 10);
    const events = await collectEvents(
      executor.runSteps('plan-abort', [
        { id: 'p1', tool: 'wait', args: {}, rationale: 'wait' },
        { id: 'p2', tool: 'noop', args: {}, rationale: 'must not run' },
      ]),
    );
    clearTimeout(abortTimer);

    expect(laterStepExecutions).toBe(0);
    expect(events.filter((event) => event.type === 'tool_result')).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ type: 'session_end', reason: 'aborted' });
    expect(events.filter((event) => event.type === 'session_end')).toHaveLength(1);
  });

  it('emits tool_call_start/end for each step for the UI', async () => {
    const executor = new PlanExecutor({
      permissions: new AutoApprovePermissionEngine(),
      provider: makeProvider(async function* () {}),
      tools,
      systemPrompt: 's',
    });
    const events = await collectEvents(
      executor.runSteps('plan3', [{ id: 'p1', tool: 'noop', args: {}, rationale: 'x' }]),
    );
    const starts = events
      .filter((e) => e.type === 'tool_call_start')
      .map((e) => (e.type === 'tool_call_start' ? e.name : null));
    expect(starts).toEqual(['noop']);
  });

  it('ends the run with exactly one terminal event (IMP-024)', async () => {
    const executor = new PlanExecutor({
      permissions: new AutoApprovePermissionEngine(),
      provider: makeProvider(async function* () {}),
      tools,
      systemPrompt: 's',
    });
    const events = await collectEvents(
      executor.runSteps('plan4', [{ id: 'p1', tool: 'noop', args: {}, rationale: 'x' }]),
    );
    const ends = events.filter((e) => e.type === 'session_end');
    expect(ends).toHaveLength(1);
    expect(events[events.length - 1]?.type).toBe('session_end');
    const end = ends[0];
    if (end?.type === 'session_end') {
      expect(end.reason).toBe('completed');
    }
  });

  it('reports a failed step in the terminal event (IMP-024)', async () => {
    const executor = new PlanExecutor({
      permissions: new AutoApprovePermissionEngine(),
      provider: makeProvider(async function* () {}),
      tools,
      systemPrompt: 's',
    });
    const events = await collectEvents(
      executor.runSteps('plan5', [{ id: 'p1', tool: 'boom', args: {}, rationale: 'fails' }]),
    );
    const ends = events.filter((e) => e.type === 'session_end');
    expect(ends).toHaveLength(1);
    const end = ends[0];
    if (end?.type === 'session_end') {
      expect(end.reason).toBe('error');
      expect(end.message).toContain('failed');
    }
  });
});
