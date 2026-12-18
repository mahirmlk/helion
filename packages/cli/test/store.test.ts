import { beforeEach, describe, expect, it } from 'vitest';
import { type AgentEvent, useCliStore } from '../src/state/store.js';

function resetStore() {
  useCliStore.setState({
    sessionId: 's1',
    model: 'm',
    providerId: 'p',
    cwd: '.',
    running: false,
    input: '',
    cursorPos: 0,
    autocompleteSelectedIdx: 0,
    messages: [],
    history: [],
    stats: { inputTokens: 0, outputTokens: 0, costUsd: 0, steps: 0, startTime: 0 },
    pendingPermission: null,
    exitReason: null,
    pendingToolCalls: new Map(),
    permissionQueue: [],
  });
}

describe('CliState input + cursor', () => {
  beforeEach(() => {
    resetStore();
  });

  it('setInput defaults the cursor to the end of the line (code points)', () => {
    useCliStore.getState().setInput('ab👍');
    expect(useCliStore.getState().input).toBe('ab👍');
    expect(useCliStore.getState().cursorPos).toBe(3);
  });

  it('setInput with an explicit cursor position clamps it', () => {
    useCliStore.getState().setInput('hello', 2);
    expect(useCliStore.getState().cursorPos).toBe(2);
    useCliStore.getState().setInput('hello', 99);
    expect(useCliStore.getState().cursorPos).toBe(5);
  });

  it('setInput resets the autocomplete selection', () => {
    useCliStore.setState({ autocompleteSelectedIdx: 3 });
    useCliStore.getState().setInput('/gi');
    expect(useCliStore.getState().autocompleteSelectedIdx).toBe(0);
  });

  it('setCursor clamps to the current input length', () => {
    useCliStore.getState().setInput('abc');
    useCliStore.getState().setCursor(1);
    expect(useCliStore.getState().cursorPos).toBe(1);
    useCliStore.getState().setCursor(99);
    expect(useCliStore.getState().cursorPos).toBe(3);
    useCliStore.getState().setCursor(-1);
    expect(useCliStore.getState().cursorPos).toBe(0);
  });

  it('returnHome clears input, cursor, and autocomplete selection', () => {
    useCliStore.getState().setInput('draft');
    useCliStore.setState({ autocompleteSelectedIdx: 2 });
    useCliStore.getState().returnHome();
    expect(useCliStore.getState().input).toBe('');
    expect(useCliStore.getState().cursorPos).toBe(0);
    expect(useCliStore.getState().autocompleteSelectedIdx).toBe(0);
  });
});

describe('CliState.applyEvent', () => {
  beforeEach(() => {
    resetStore();
  });

  it('session_start sets running + model', () => {
    useCliStore
      .getState()
      .applyEvent({ type: 'session_start', session_id: 'abc', model: 'gpt-4o' });
    expect(useCliStore.getState().running).toBe(true);
    expect(useCliStore.getState().sessionId).toBe('abc');
    expect(useCliStore.getState().model).toBe('gpt-4o');
  });

  it('returnHome clears mission output while preserving session context', () => {
    useCliStore.getState().pushMessage({
      kind: 'user',
      id: 'msg-1',
      text: 'build a feature',
      at: Date.now(),
    });
    useCliStore.setState({
      running: true,
      stats: { inputTokens: 12, outputTokens: 8, costUsd: 0.01, steps: 1, startTime: 1 },
    });

    useCliStore.getState().returnHome();

    expect(useCliStore.getState().messages).toHaveLength(0);
    expect(useCliStore.getState().running).toBe(false);
    expect(useCliStore.getState().stats.steps).toBe(1);
    expect(useCliStore.getState().exitReason).toBeNull();
  });

  it('message_start of assistant appends a streaming placeholder', () => {
    useCliStore.getState().applyEvent({ type: 'message_start', role: 'assistant' });
    const m = useCliStore.getState().messages[0];
    expect(m).toBeDefined();
    expect(m?.kind).toBe('assistant-streaming');
  });

  it('text_delta appends to the active assistant message (batched, flushed per microtask)', async () => {
    useCliStore.getState().applyEvent({ type: 'message_start', role: 'assistant' });
    useCliStore.getState().applyEvent({ type: 'text_delta', delta: 'hello ' });
    useCliStore.getState().applyEvent({ type: 'text_delta', delta: 'world' });
    // Deltas are batched and flushed once per microtask; only the final
    // merged state is observable.
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    const msgs = useCliStore.getState().messages;
    const last = msgs[msgs.length - 1];
    expect(last?.kind).toBe('assistant-streaming');
    if (last?.kind === 'assistant-streaming') {
      expect(last.text).toBe('hello world');
    }
  });

  it('tool_call_start creates a running tool-call', () => {
    useCliStore.getState().applyEvent({ type: 'tool_call_start', id: 'tc1', name: 'read' });
    const m = useCliStore
      .getState()
      .messages.find((mm) => mm.kind === 'tool-call' && mm.id === 'tc1');
    expect(m).toBeDefined();
    if (m && m.kind === 'tool-call') {
      expect(m.status).toBe('running');
    }
  });

  it('tool_result marks tool call done with output', () => {
    useCliStore.getState().applyEvent({ type: 'tool_call_start', id: 'tc1', name: 'read' });
    useCliStore.getState().applyEvent({
      type: 'tool_result',
      id: 'tc1',
      name: 'read',
      output: 'contents',
      is_error: false,
      duration_ms: 5,
    });
    const m = useCliStore
      .getState()
      .messages.find((mm) => mm.kind === 'tool-call' && mm.id === 'tc1');
    if (m && m.kind === 'tool-call') {
      expect(m.status).toBe('done');
      expect(m.output).toBe('contents');
      expect(m.durationMs).toBe(5);
    } else {
      throw new Error('tool-call not found');
    }
  });

  it('message_end finalizes the streaming message into a complete one', () => {
    useCliStore.getState().applyEvent({ type: 'message_start', role: 'assistant' });
    useCliStore.getState().applyEvent({ type: 'text_delta', delta: 'hi' });
    useCliStore.getState().applyEvent({ type: 'message_end', finish_reason: 'stop' });
    const msgs = useCliStore.getState().messages;
    const last = msgs[msgs.length - 1];
    expect(last?.kind).toBe('assistant-complete');
    if (last?.kind === 'assistant-complete') {
      expect(last.text).toBe('hi');
    }
    expect(useCliStore.getState().history.length).toBe(1);
    expect(useCliStore.getState().history[0]?.role).toBe('assistant');
  });

  it('history keeps a valid provider transcript across a multi-step turn', () => {
    const store = useCliStore.getState();
    store.appendHistory({ role: 'user', content: 'fix the bug' });
    store.applyEvent({ type: 'message_start', role: 'assistant' });
    store.applyEvent({ type: 'text_delta', delta: 'reading the file' });
    store.applyEvent({ type: 'tool_call_start', id: 'tc1', name: 'read' });
    store.applyEvent({
      type: 'tool_call_end',
      id: 'tc1',
      name: 'read',
      arguments: { path: 'src/a.ts' },
    });
    store.applyEvent({ type: 'message_end', finish_reason: 'tool_use' });
    store.applyEvent({
      type: 'tool_result',
      id: 'tc1',
      name: 'read',
      output: 'file contents',
      is_error: false,
      duration_ms: 3,
    });
    store.applyEvent({ type: 'message_start', role: 'assistant' });
    store.applyEvent({ type: 'text_delta', delta: 'fixed it' });
    store.applyEvent({ type: 'message_end', finish_reason: 'stop' });

    const history = useCliStore.getState().history;
    expect(history.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
    const assistant1 = history[1];
    expect(assistant1?.role === 'assistant' && assistant1.tool_calls?.[0]?.id).toBe('tc1');
    const toolMsg = history[2];
    expect(toolMsg?.role === 'tool' && toolMsg.tool_call_id).toBe('tc1');
    expect(toolMsg?.role === 'tool' && toolMsg.content).toBe('file contents');
  });

  it('usage events accumulate token counts', () => {
    useCliStore.getState().applyEvent({
      type: 'usage',
      input_tokens: 10,
      output_tokens: 5,
      cost_usd: 0.01,
      token_source: 'provider',
      cost_source: 'catalog_estimate',
    });
    useCliStore.getState().applyEvent({
      type: 'usage',
      input_tokens: 3,
      output_tokens: 2,
      cache_read_input_tokens: 2,
      cache_creation_input_tokens: 1,
      cost_usd: 0.005,
      token_source: 'estimated',
      cost_source: 'catalog_estimate',
    });
    const s = useCliStore.getState().stats;
    expect(s.inputTokens).toBe(16);
    expect(s.outputTokens).toBe(7);
    expect(s.costUsd).toBeCloseTo(0.015, 6);
  });

  it('compaction events add an info message', () => {
    useCliStore.getState().applyEvent({
      type: 'compaction',
      before_tokens: 1000,
      after_tokens: 200,
      summary: 'short',
    });
    const m = useCliStore.getState().messages.find((mm) => mm.kind === 'compaction');
    expect(m).toBeDefined();
  });

  it('session_end marks not running and stores reason', () => {
    useCliStore.getState().applyEvent({ type: 'session_start', session_id: 's', model: 'm' });
    useCliStore.getState().applyEvent({ type: 'session_end', reason: 'completed' });
    expect(useCliStore.getState().running).toBe(false);
    expect(useCliStore.getState().exitReason).toBe('completed');
  });

  it('error events append an error message', () => {
    useCliStore.getState().applyEvent({ type: 'error', error: { message: 'boom' } });
    const m = useCliStore.getState().messages.find((mm) => mm.kind === 'error');
    expect(m).toBeDefined();
  });

  it('permission_required is a no-op (handled via enqueuePermission instead)', () => {
    const ev: AgentEvent = {
      type: 'permission_required',
      request: { kind: 'shell', command: 'ls', cwd: '.', reason: 'r' },
      requestId: 'perm_test',
    };
    useCliStore.getState().applyEvent(ev);
    expect(useCliStore.getState().messages.length).toBe(0);
  });
});

describe('CliState.toggleExpandedToolCall', () => {
  beforeEach(() => {
    resetStore();
  });

  it('toggles a tool-call id in the expanded set', () => {
    const { toggleExpandedToolCall } = useCliStore.getState();
    toggleExpandedToolCall('tc1');
    expect(useCliStore.getState().expandedToolCalls.has('tc1')).toBe(true);
    toggleExpandedToolCall('tc2');
    expect(useCliStore.getState().expandedToolCalls.has('tc1')).toBe(true);
    toggleExpandedToolCall('tc1');
    expect(useCliStore.getState().expandedToolCalls.has('tc1')).toBe(false);
    expect(useCliStore.getState().expandedToolCalls.has('tc2')).toBe(true);
  });

  it('clears expansion state on returnHome', () => {
    useCliStore.getState().toggleExpandedToolCall('tc1');
    useCliStore.getState().returnHome();
    expect(useCliStore.getState().expandedToolCalls.size).toBe(0);
  });
});

describe('CliState.enqueuePermission / resolvePermission', () => {
  beforeEach(() => {
    resetStore();
  });

  it('queues a second permission request while one is pending', () => {
    useCliStore.getState().enqueuePermission({
      id: 'a',
      tool: 'shell',
      detail: 'cmd1',
      resolve: () => undefined,
    });
    useCliStore.getState().enqueuePermission({
      id: 'b',
      tool: 'shell',
      detail: 'cmd2',
      resolve: () => undefined,
    });
    expect(useCliStore.getState().pendingPermission?.id).toBe('a');
    expect(useCliStore.getState().permissionQueue.length).toBe(1);
  });

  it('advances the queue on resolve', () => {
    let aResolvedWith: string | null = null;
    let bResolvedWith: string | null = null;
    useCliStore.getState().enqueuePermission({
      id: 'a',
      tool: 'shell',
      detail: 'cmd1',
      resolve: (d) => {
        aResolvedWith = d;
      },
    });
    useCliStore.getState().enqueuePermission({
      id: 'b',
      tool: 'shell',
      detail: 'cmd2',
      resolve: (d) => {
        bResolvedWith = d;
      },
    });
    useCliStore.getState().resolvePermission('a', 'allow');
    expect(aResolvedWith).toBe('allow');
    expect(useCliStore.getState().pendingPermission?.id).toBe('b');
    useCliStore.getState().resolvePermission('b', 'deny');
    expect(bResolvedWith).toBe('deny');
    expect(useCliStore.getState().pendingPermission).toBeNull();
  });

  it('does not drop a permission enqueued synchronously during resolve', () => {
    useCliStore.getState().enqueuePermission({
      id: 'a',
      tool: 'shell',
      detail: 'cmd1',
      resolve: () => {
        // Agent continuation runs synchronously: the next tool prompts
        // before resolvePermission finishes advancing the queue.
        useCliStore.getState().enqueuePermission({
          id: 'c',
          tool: 'shell',
          detail: 'cmd3',
          resolve: () => undefined,
        });
      },
    });
    useCliStore.getState().enqueuePermission({
      id: 'b',
      tool: 'shell',
      detail: 'cmd2',
      resolve: () => undefined,
    });
    useCliStore.getState().resolvePermission('a', 'allow');
    expect(useCliStore.getState().pendingPermission?.id).toBe('b');
    expect(useCliStore.getState().permissionQueue.map((p) => p.id)).toEqual(['c']);
  });

  it('denyAllPermissions settles everything with deny', () => {
    const seen: string[] = [];
    useCliStore.getState().enqueuePermission({
      id: 'a',
      tool: 'shell',
      detail: 'cmd1',
      resolve: (d) => {
        seen.push(`a:${d}`);
      },
    });
    useCliStore.getState().enqueuePermission({
      id: 'b',
      tool: 'shell',
      detail: 'cmd2',
      resolve: (d) => {
        seen.push(`b:${d}`);
      },
    });
    useCliStore.getState().denyAllPermissions();
    expect(useCliStore.getState().pendingPermission).toBeNull();
    expect(useCliStore.getState().permissionQueue).toEqual([]);
    expect(seen).toEqual(['a:deny', 'b:deny']);
  });

  it('returnHome denies pending permissions instead of stranding them', () => {
    let settledWith: string | null = null;
    useCliStore.getState().enqueuePermission({
      id: 'a',
      tool: 'shell',
      detail: 'cmd1',
      resolve: (d) => {
        settledWith = d;
      },
    });
    useCliStore.getState().returnHome();
    expect(settledWith).toBe('deny');
    expect(useCliStore.getState().pendingPermission).toBeNull();
  });

  it('verification appends an info message describing the checks', () => {
    useCliStore.getState().applyEvent({
      type: 'verification',
      result: {
        status: 'tests_failed',
        checks: [
          {
            name: 'typecheck',
            command: 'bun run typecheck',
            status: 'passed',
            exitCode: 0,
            durationMs: 5,
            summary: 'ok',
          },
          {
            name: 'test',
            command: 'bun run test',
            status: 'failed',
            exitCode: 1,
            durationMs: 9,
            summary: '1 test failed',
          },
        ],
        startedAt: 1,
        finishedAt: 2,
      },
    });
    const messages = useCliStore.getState().messages;
    expect(messages).toHaveLength(1);
    expect(messages[0]?.kind).toBe('info');
    expect(messages[0]?.text).toContain('not verified: 1 check(s) failed');
    expect(messages[0]?.text).toContain('test: 1 test failed');
  });
});

describe('CliState plan flow', () => {
  beforeEach(() => {
    resetStore();
  });

  it('plan_proposed stores the plan as pending', () => {
    useCliStore.getState().applyEvent({
      type: 'plan_proposed',
      steps: [{ id: 's1', tool: 'read', args: { path: 'a.ts' }, rationale: 'inspect' }],
      text: 'Read a.ts',
    });
    const msgs = useCliStore.getState().messages;
    expect(msgs.length).toBe(1);
    expect(msgs[0]?.kind).toBe('plan');
    expect(useCliStore.getState().pendingPlan).toHaveLength(1);
  });

  it('approve clears pendingPlan and marks executing', () => {
    useCliStore.getState().applyEvent({
      type: 'plan_proposed',
      steps: [{ id: 's1', tool: 'edit', args: {}, rationale: 'fix' }],
      text: '',
    });
    expect(useCliStore.getState().pendingPlan).not.toBeNull();
    useCliStore.getState().setPendingPlan(null);
    useCliStore.getState().setExecutingPlan(true);
    expect(useCliStore.getState().pendingPlan).toBeNull();
    expect(useCliStore.getState().executingPlan).toBe(true);
  });

  it('plan_step_status updates the matching step in the plan message', () => {
    useCliStore.getState().applyEvent({
      type: 'plan_proposed',
      steps: [
        { id: 's1', tool: 'read', args: 'a.ts', rationale: 'r1' },
        { id: 's2', tool: 'edit', args: 'a.ts', rationale: 'r2' },
      ],
      text: '',
    });
    useCliStore.getState().applyEvent({
      type: 'plan_step_status',
      planId: 'x',
      stepId: 's2',
      stepIndex: 1,
      status: 'running',
    });
    useCliStore.getState().applyEvent({
      type: 'plan_step_status',
      planId: 'x',
      stepId: 's1',
      stepIndex: 0,
      status: 'done',
    });
    const plan = useCliStore.getState().messages.find((m) => m.kind === 'plan');
    expect(plan?.kind).toBe('plan');
    if (plan?.kind === 'plan') {
      const steps = plan.steps;
      expect(steps[0]?.status).toBe('done');
      expect(steps[1]?.status).toBe('running');
    }
  });
});
