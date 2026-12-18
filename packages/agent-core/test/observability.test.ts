import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionStore } from '@helion/sessions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Agent,
  type AgentEvent,
  AskAllPermissionEngine,
  AutoApprovePermissionEngine,
  type CompletionChunk,
  type CompletionRequest,
  type ModelProvider,
  type Tool,
  type VerificationResult,
} from '../src/index.js';
import { inspectReplayLines, parseReplayLine } from '../src/replay.js';
import { NullProvider } from './fixtures/null-provider.js';

let dir: string;
let store: SessionStore;

beforeEach(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-observability-'));
  store = new SessionStore(dir);
  await store.init();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await store.close();
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

async function collect(agent: Agent, text = 'go'): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of agent.run([{ role: 'user', content: text }])) events.push(event);
  return events;
}

const slowWrite: Tool = {
  name: 'write',
  description: 'writes a file',
  parameters: {
    type: 'object',
    properties: { path: { type: 'string' }, content: { type: 'string' } },
    required: ['path', 'content'],
  },
  execute: async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
    return 'written';
  },
};

const bashWithSecret: Tool = {
  name: 'bash',
  description: 'shell',
  parameters: {
    type: 'object',
    properties: { command: { type: 'string' } },
    required: ['command'],
  },
  execute: async () => 'ok',
};

const SECRET = 'sk-abcdefghijklmnopqrstuvwxyz123456';

describe('run correlation', () => {
  it('tags every event with the run/trace and nests model calls under steps', async () => {
    const provider = new NullProvider({ scripts: [{ textDeltas: ['hi'] }] });
    const agent = new Agent({
      provider,
      tools: [],
      systemPrompt: 'x',
      traceStore: store,
      sessionId: 's1',
      runId: 'run_fixed',
      traceId: 'trace_fixed',
    });

    const events = await collect(agent);
    for (const event of events) {
      expect(event.run_id).toBe('run_fixed');
      expect(event.trace_id).toBe('trace_fixed');
      expect(event.event_id).toBeTruthy();
    }

    const start = events.find((e) => e.type === 'session_start');
    expect(start?.step_id).toBeUndefined();

    const thinking = events.find((e) => e.type === 'status' && e.status === 'thinking');
    expect(thinking?.step_index).toBe(0);
    expect(thinking?.step_id).toBe('step_0');

    const assistant = events.find((e) => e.type === 'message_start' && e.role === 'assistant');
    expect(assistant?.step_id).toBe('step_0');
    expect(assistant?.model_call_id).toBe('step_0:model:1');

    const end = events.at(-1);
    expect(end?.type).toBe('session_end');
    if (end?.type === 'session_end') {
      expect(end.duration_ms).toBeGreaterThanOrEqual(0);
    }
  });

  it('emits run_metrics immediately before the terminal event', async () => {
    const provider = new NullProvider({
      scripts: [{ textDeltas: ['hi'], usage: { input_tokens: 12, output_tokens: 3 } }],
    });
    const agent = new Agent({
      provider,
      tools: [],
      systemPrompt: 'x',
      traceStore: store,
      sessionId: 's1',
      runId: 'run_metrics',
      traceId: 'trace_metrics',
      emitRunMetrics: true,
    });

    const events = await collect(agent);
    const types = events.map((e) => e.type);
    expect(types.at(-2)).toBe('run_metrics');
    expect(types.at(-1)).toBe('session_end');

    const metrics = events.find((e) => e.type === 'run_metrics');
    if (metrics?.type !== 'run_metrics') throw new Error('missing metrics');
    expect(metrics.run_id).toBe('run_metrics');
    expect(metrics.metrics.steps).toBe(1);
    expect(metrics.metrics.model.calls).toBe(1);
    expect(metrics.metrics.model.input_tokens).toBe(12);
    expect(metrics.metrics.model.output_tokens).toBe(3);
    expect(metrics.metrics.model.p50_ms).toBeGreaterThanOrEqual(0);
    expect(metrics.metrics.tools.calls).toBe(0);
  });

  it('audits a message-only session without recording a trace', async () => {
    const provider = new NullProvider({ scripts: [{ textDeltas: ['hi'] }] });
    const agent = new Agent({
      provider,
      tools: [],
      systemPrompt: 'x',
      sessionStore: store,
      sessionId: 's1',
      runId: 'run_message_only',
      traceId: 'trace_message_only',
    });

    const events = await collect(agent);
    expect(events.some((e) => e.type === 'run_metrics')).toBe(true);
    expect(await store.loadReplayLines('s1')).toBeNull();
    expect((await store.loadAuditEvents('s1')).length).toBeGreaterThan(0);
  });

  it('can emit metrics without a trace store', async () => {
    const provider = new NullProvider({ scripts: [{ textDeltas: ['hi'] }] });
    const agent = new Agent({
      provider,
      tools: [],
      systemPrompt: 'x',
      emitRunMetrics: true,
    });

    const events = await collect(agent);
    expect(events.some((e) => e.type === 'run_metrics')).toBe(true);
  });
});

describe('permission and tool timing', () => {
  it('records the policy source and separates approval wait from execution', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [
            {
              id: 'tc_1',
              name: 'write',
              arguments: { path: 'a.txt', content: 'x' },
            },
          ],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [slowWrite],
      systemPrompt: 'x',
      permissions: new AskAllPermissionEngine(),
      traceStore: store,
      sessionId: 's1',
      runId: 'run_tool',
      traceId: 'trace_tool',
      onPermissionRequest: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return 'allow';
      },
    });

    const events = await collect(agent);
    const decision = events.find((e) => e.type === 'permission_decision');
    expect(decision?.type).toBe('permission_decision');
    if (decision?.type === 'permission_decision') {
      expect(decision.decision).toBe('ask');
      expect(decision.source.kind).toBe('engine');
      expect(decision.source.label).toBe('ask-all');
      expect(decision.tool_call_id).toBe('tc_1');
    }

    const resolved = events.find((e) => e.type === 'permission_resolved');
    if (resolved?.type !== 'permission_resolved') throw new Error('missing resolution');
    expect(resolved.decision).toBe('allow');
    expect(resolved.approval_wait_ms).toBeGreaterThanOrEqual(15);
    expect(resolved.source?.kind).toBe('user');

    const result = events.find((e) => e.type === 'tool_result');
    if (result?.type !== 'tool_result') throw new Error('missing tool result');
    expect(result.duration_ms).toBeGreaterThanOrEqual(20);
    expect(result.approval_wait_ms).toBeGreaterThanOrEqual(15);
    expect(result.total_duration_ms).toBeGreaterThanOrEqual(
      result.duration_ms + (result.approval_wait_ms ?? 0) - 2,
    );

    const metrics = events.find((e) => e.type === 'run_metrics');
    if (metrics?.type !== 'run_metrics') throw new Error('missing metrics');
    expect(metrics.metrics.permissions.checks).toBeGreaterThanOrEqual(1);
    expect(metrics.metrics.permissions.prompts).toBe(1);
    expect(metrics.metrics.tools.approval_wait_ms).toBeGreaterThanOrEqual(15);
  });

  it('records auto-allowed decisions, including their source', async () => {
    const provider = new NullProvider({
      scripts: [
        { toolCalls: [{ id: 'tc_1', name: 'write', arguments: { path: 'a.txt', content: 'x' } }] },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [slowWrite],
      systemPrompt: 'x',
      permissions: new AutoApprovePermissionEngine(),
      sessionId: 's1',
      runId: 'run_allow',
      traceId: 'trace_allow',
    });

    const events = await collect(agent);
    const decision = events.find((e) => e.type === 'permission_decision');
    expect(decision?.type).toBe('permission_decision');
    if (decision?.type === 'permission_decision') {
      expect(decision.decision).toBe('allow');
      expect(decision.source.label).toBe('auto-approve');
    }
  });
});

describe('durable trace and audit', () => {
  it('audits verification sandbox setup failures as blocked sandbox attempts', async () => {
    const verification: VerificationResult = {
      status: 'environment_blocked',
      startedAt: 1,
      finishedAt: 2,
      checks: [
        {
          name: 'test',
          command: 'bun test',
          status: 'blocked',
          durationMs: 0,
          summary: 'E_SANDBOX_SETUP: bwrap is unavailable',
        },
      ],
    };
    const verify: Tool = {
      name: 'verify',
      description: 'verify changes',
      parameters: { type: 'object', properties: {} },
      execute: async () => ({ type: 'json', data: verification }),
    };
    const provider = new NullProvider({
      scripts: [
        { toolCalls: [{ id: 'tc_verify', name: 'verify', arguments: {} }] },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [verify],
      systemPrompt: 'x',
      permissions: new AutoApprovePermissionEngine(),
      traceStore: store,
      sessionId: 's1',
      runId: 'run_verify_sandbox_failure',
      traceId: 'trace_verify_sandbox_failure',
    });

    await collect(agent);

    const audit = await store.loadAuditEvents('s1');
    expect(audit).toContainEqual(
      expect.objectContaining({
        category: 'sandbox',
        action: 'verify',
        outcome: 'failure',
        subject: expect.objectContaining({ error_code: 'E_SANDBOX_SETUP' }),
        message: expect.stringContaining('bwrap is unavailable'),
      }),
    );
  });

  it('records sandbox lifecycle phases with the backend for shell tools', async () => {
    const bash: Tool = {
      name: 'bash',
      description: 'shell',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string' } },
        required: ['command'],
      },
      execute: async () => ({
        type: 'error' as const,
        message: 'Denied by sandbox: bwrap unavailable',
        code: 'E_SANDBOX_SETUP',
        meta: { backend: 'linux-bubblewrap', phase: 'spawn_failed' },
      }),
    };
    const provider = new NullProvider({
      scripts: [
        { toolCalls: [{ id: 'tc_bash', name: 'bash', arguments: { command: 'ls' } }] },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [bash],
      systemPrompt: 'x',
      permissions: new AutoApprovePermissionEngine(),
      traceStore: store,
      sessionId: 's1',
      runId: 'run_bash_lifecycle',
      traceId: 'trace_bash_lifecycle',
    });

    await collect(agent);

    const audit = (await store.loadAuditEvents('s1')).filter(
      (r) => r.category === 'sandbox' && r.action === 'bash',
    );
    expect(audit.map((r) => r.outcome)).toEqual(['planned', 'failure']);
    expect(audit[0]!.subject).toMatchObject({ sandbox_phase: 'planned', tool_call_id: 'tc_bash' });
    expect(audit[1]!.subject).toMatchObject({
      sandbox_backend: 'linux-bubblewrap',
      sandbox_phase: 'spawn_failed',
      error_code: 'E_SANDBOX_SETUP',
    });
    // The terminal record correlates to the same run as the plan record.
    expect(audit[1]!.run_id).toBe(audit[0]!.run_id);
  });

  it('audits verification timeouts with the shared shell timeout code', async () => {
    const verification: VerificationResult = {
      status: 'tests_failed',
      startedAt: 1,
      finishedAt: 2,
      checks: [
        {
          name: 'test',
          command: 'bun test',
          status: 'failed',
          durationMs: 120_000,
          summary: 'E_TOOL_TIMEOUT: check exceeded its time limit. Partial output: suite started',
        },
      ],
    };
    const verify: Tool = {
      name: 'verify',
      description: 'verify changes',
      parameters: { type: 'object', properties: {} },
      execute: async () => ({ type: 'json', data: verification }),
    };
    const provider = new NullProvider({
      scripts: [
        { toolCalls: [{ id: 'tc_verify_timeout', name: 'verify', arguments: {} }] },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [verify],
      systemPrompt: 'x',
      permissions: new AutoApprovePermissionEngine(),
      traceStore: store,
      sessionId: 's1',
      runId: 'run_verify_timeout',
      traceId: 'trace_verify_timeout',
    });

    await collect(agent);

    const audit = await store.loadAuditEvents('s1');
    expect(audit).toContainEqual(
      expect.objectContaining({
        category: 'sandbox',
        action: 'verify',
        outcome: 'failure',
        subject: expect.objectContaining({ error_code: 'E_TOOL_TIMEOUT' }),
        message: expect.stringContaining('suite started'),
      }),
    );
  });

  it('writes a complete deterministic replay and a separate audit log', async () => {
    const provider = new NullProvider({
      scripts: [
        {
          toolCalls: [
            {
              id: 'tc_1',
              name: 'bash',
              arguments: { command: `echo ${SECRET}` },
            },
          ],
          finishReason: 'tool_use',
        },
        { textDeltas: ['done'] },
      ],
    });
    const agent = new Agent({
      provider,
      tools: [bashWithSecret],
      systemPrompt: 'x',
      permissions: new AutoApprovePermissionEngine(),
      traceStore: store,
      sessionId: 's1',
      runId: 'run_trace',
      traceId: 'trace_trace',
    });

    await collect(agent);

    const lines = await store.loadReplayLines('s1');
    expect(lines).not.toBeNull();
    const integrity = inspectReplayLines(lines ?? []);
    expect(integrity.complete).toBe(true);
    expect(integrity.corrupt_lines).toBe(0);

    const records = (lines ?? []).map((line) => parseReplayLine(line));
    expect(records.every((r) => r !== null)).toBe(true);
    expect(records.map((r) => r?.seq)).toEqual(
      Array.from({ length: records.length }, (_, i) => i + 1),
    );
    expect(records.every((r) => r?.event.run_id === 'run_trace')).toBe(true);
    expect(records.at(-1)?.event.type).toBe('session_end');

    const audit = await store.loadAuditEvents('s1');
    expect((await store.verifyAuditLog('s1')).valid).toBe(true);
    expect(audit.some((r) => r.category === 'permission')).toBe(true);
    expect(audit.some((r) => r.category === 'sandbox')).toBe(true);
    expect(audit.some((r) => r.category === 'session')).toBe(true);
    expect(audit.every((r) => r.run_id === 'run_trace')).toBe(true);
    expect(audit.every((r) => r.trace_id === 'trace_trace')).toBe(true);
    expect(audit.every((r) => typeof r.event_id === 'string')).toBe(true);

    const sandbox = audit.find((r) => r.category === 'sandbox');
    expect(JSON.stringify(sandbox)).not.toContain(SECRET);
    expect(JSON.stringify(sandbox)).toContain('[redacted:openai-style-api-key]');
  });

  it('surfaces a trace write failure without killing the run', async () => {
    vi.spyOn(store, 'appendReplayLine').mockRejectedValue(new Error('disk full'));
    const provider = new NullProvider({ scripts: [{ textDeltas: ['hi'] }] });
    const agent = new Agent({
      provider,
      tools: [],
      systemPrompt: 'x',
      traceStore: store,
      sessionId: 's1',
      runId: 'run_trace_fail',
      traceId: 'trace_trace_fail',
    });

    const events = await collect(agent);
    const errors = events.filter((e) => e.type === 'error');
    expect(errors).toHaveLength(1);
    if (errors[0]?.type === 'error') {
      expect(errors[0].error.code).toBe('trace_write_failed');
      expect(errors[0].error.message).toContain('disk full');
    }
    expect(events.at(-1)?.type).toBe('session_end');
  });

  it('leaves a sequence gap so a failed trace write is visible later', async () => {
    const original = store.appendReplayLine.bind(store);
    vi.spyOn(store, 'appendReplayLine')
      .mockRejectedValueOnce(new Error('disk full'))
      .mockImplementation((id, line) => original(id, line));
    const provider = new NullProvider({ scripts: [{ textDeltas: ['hi'] }] });
    const agent = new Agent({
      provider,
      tools: [],
      systemPrompt: 'x',
      traceStore: store,
      sessionId: 's1',
      runId: 'run_trace_gap',
      traceId: 'trace_trace_gap',
    });

    const events = await collect(agent);
    expect(events.some((e) => e.type === 'error' && e.error.code === 'trace_write_failed')).toBe(
      true,
    );

    const lines = await store.loadReplayLines('s1');
    expect(lines).not.toBeNull();
    const integrity = inspectReplayLines(lines ?? []);
    expect(integrity.gaps).toContainEqual({
      run_id: 'run_trace_gap',
      expected: 1,
      actual: 2,
    });
  });

  it('surfaces an audit write failure without killing the run', async () => {
    vi.spyOn(store, 'appendAuditEvent').mockRejectedValue(new Error('audit disk full'));
    const provider = new NullProvider({ scripts: [{ textDeltas: ['hi'] }] });
    const agent = new Agent({
      provider,
      tools: [],
      systemPrompt: 'x',
      traceStore: store,
      sessionId: 's1',
      runId: 'run_audit_fail',
      traceId: 'trace_audit_fail',
    });

    const events = await collect(agent);
    const errors = events.filter((e) => e.type === 'error');
    expect(errors).toHaveLength(1);
    if (errors[0]?.type === 'error') {
      expect(errors[0].error.code).toBe('audit_write_failed');
      expect(errors[0].error.message).toContain('audit disk full');
    }
    expect(events.at(-1)?.type).toBe('session_end');
  });
});

describe('provider failure', () => {
  it('records the error timing and terminal code in the trace', async () => {
    const provider: ModelProvider = {
      id: 'custom',
      model: 'throws',
      capabilities: {
        toolCalling: 'native',
        streaming: 'sse',
        maxContextTokens: 100_000,
        supportsImages: false,
        supportsPromptCache: false,
      },
      async *complete(_req: CompletionRequest): AsyncIterable<CompletionChunk> {
        yield await Promise.reject(new Error('boom'));
      },
      estimateTokens: () => 0,
      countTokens: async () => 0,
    };
    const agent = new Agent({
      provider,
      tools: [],
      systemPrompt: 'x',
      traceStore: store,
      sessionId: 's1',
      runId: 'run_error',
      traceId: 'trace_error',
    });

    const events = await collect(agent);
    const failure = events.find((e) => e.type === 'error');
    if (failure?.type !== 'error') throw new Error('missing error');
    expect(failure.error.code).toBe('provider_threw');
    expect(failure.duration_ms).toBeGreaterThanOrEqual(0);

    const end = events.at(-1);
    if (end?.type !== 'session_end') throw new Error('missing session_end');
    expect(end.reason).toBe('error');
    expect(end.error?.code).toBe('provider_threw');

    const metrics = events.find((e) => e.type === 'run_metrics');
    if (metrics?.type !== 'run_metrics') throw new Error('missing metrics');
    expect(metrics.metrics.model.calls).toBe(1);
    expect(metrics.metrics.tools.calls).toBe(0);
  });
});
