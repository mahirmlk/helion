import type { AgentEvent } from '@helion/agent-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import {
  getSession,
  grantPermission,
  isError,
  isSessionEnd,
  isTextDelta,
  isUsage,
  listSessions,
  sendUserMessage,
  startSession,
  stopSession,
  subscribeToAgentEvents,
  subscribeToFileChanges,
} from '../ipc.js';
import type { SessionFile } from '../ipc.js';
import { useAppStore } from '../store.js';
import { describeToolCall, discardPendingDeltas, editLineStats } from './chat.js';

describe('editLineStats / describeToolCall (HELION_SHIP context-row ± counts)', () => {
  it('counts added and removed lines from recorded old/new text', () => {
    expect(editLineStats({ path: 'a.ts', old: 'a\nb\nc', new: 'a\nx\ny' })).toEqual({
      additions: 2,
      deletions: 2,
    });
    expect(editLineStats({ path: 'a.ts', old: 'a\nb', new: 'a\nb\nc' })).toEqual({
      additions: 1,
      deletions: 0,
    });
    expect(editLineStats({ path: 'a.ts', old: 'a', new: '' })).toEqual({
      additions: 0,
      deletions: 1,
    });
  });

  it('returns undefined without both recorded strings (whole-file writes)', () => {
    expect(editLineStats({ path: 'a.ts', content: 'x' })).toBeUndefined();
    expect(editLineStats(null)).toBeUndefined();
    expect(editLineStats({ old: 1, new: 'y' })).toBeUndefined();
  });

  it('describeToolCall attaches stats only to edit/replace calls', () => {
    const edit = describeToolCall('edit_file', { path: 'a.ts', old: 'one', new: 'two\nthree' });
    expect(edit).toMatchObject({ target: 'a.ts', lineStats: { additions: 2, deletions: 1 } });
    const write = describeToolCall('write_file', { path: 'a.ts', content: 'two' });
    expect(write.lineStats).toBeUndefined();
  });
});

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

vi.mock('../ipc.js', () => ({
  getSession: vi.fn(),
  grantPermission: vi.fn(async () => {}),
  isError: vi.fn(() => false),
  isSessionEnd: vi.fn(() => false),
  isTextDelta: vi.fn(() => false),
  isUsage: vi.fn(() => false),
  listSessions: vi.fn(async () => []),
  sendUserMessage: vi.fn(async () => true),
  startSession: vi.fn(),
  stopSession: vi.fn(async () => {}),
  subscribeToAgentEvents: vi.fn(async () => () => {}),
  subscribeToFileChanges: vi.fn(async () => () => {}),
  switchModel: vi.fn(async () => {}),
  statFile: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
}));

const getSessionMock = getSession as unknown as Mock;
const startSessionIpc = startSession as unknown as Mock;
const stopSessionIpc = stopSession as unknown as Mock;

function sessionFileFor(cwd: string, id: string): SessionFile {
  return {
    version: 1,
    metadata: {
      id,
      title: 'A session',
      cwd,
      model: 'test-model',
      createdAt: 1_000,
      updatedAt: 2_000,
      summary: null,
    },
    messages: [
      {
        role: 'user',
        content: 'hello',
        toolCallId: null,
        name: null,
        toolCalls: null,
        finishReason: null,
      },
      {
        role: 'assistant',
        content: 'hi there',
        toolCallId: null,
        name: null,
        toolCalls: null,
        finishReason: 'stop',
      },
      {
        role: 'martian',
        content: 'weird role',
        toolCallId: null,
        name: null,
        toolCalls: null,
        finishReason: null,
      },
    ],
  };
}

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  getSessionMock.mockReset();
  startSessionIpc.mockReset();
  stopSessionIpc.mockReset();
  vi.mocked(listSessions).mockResolvedValue([]);
  vi.mocked(isSessionEnd).mockReturnValue(false);
  vi.mocked(sendUserMessage).mockResolvedValue(undefined);
  vi.mocked(subscribeToAgentEvents).mockResolvedValue(() => {});
  vi.mocked(subscribeToFileChanges).mockResolvedValue(() => {});
  useAppStore.setState({
    id: null,
    model: null,
    startingSession: false,
    messages: [],
    running: false,
    error: null,
    stopRequested: false,
    pendingPermission: null,
    permissionQueue: [],
    sessionAllowedActions: [],
    agentActions: [],
    changedFiles: [],
    runStartedAt: null,
    runEndedAt: null,
    lastEventLabel: null,
    cwd: '',
    openFile: null,
    tabs: [],
    activeTabId: null,
    contentByPath: {},
    diffTotals: null,
  });
});

describe('loadSession', () => {
  it('loads the target session into chat state', async () => {
    getSessionMock.mockResolvedValue(sessionFileFor('C:/proj', 's1'));
    useAppStore.setState({
      cwd: 'C:/proj',
      running: false,
      id: null,
      sessionAllowedActions: [{ key: 'shell', tool: 'shell', detail: 'run git status' }],
    });

    await useAppStore.getState().loadSession('s1');

    expect(getSessionMock).toHaveBeenCalledWith('C:/proj', 's1');
    const s = useAppStore.getState();
    expect(s.id).toBe('s1');
    expect(s.model).toBe('test-model');
    expect(s.cwd).toBe('C:/proj');
    expect(s.running).toBe(false);
    expect(s.error).toBeNull();
    expect(s.messages.map((m) => m.text)).toEqual(['hello', 'hi there', 'weird role']);
    expect(s.messages[0]!.role).toBe('user');
    expect(s.messages[1]!.role).toBe('assistant');
    expect(s.messages[2]!.role).toBe('info');
    expect(s.agentActions).toEqual([]);
    expect(s.changedFiles).toEqual([]);
    expect(s.sessionAllowedActions).toEqual([]);
  });

  it('is a no-op while a run is active', async () => {
    useAppStore.setState({ cwd: 'C:/proj', running: true, id: 'current' });

    await useAppStore.getState().loadSession('s1');

    expect(getSessionMock).not.toHaveBeenCalled();
    expect(useAppStore.getState().id).toBe('current');
  });

  it('keeps current state when the session file is missing', async () => {
    getSessionMock.mockResolvedValue(null);
    useAppStore.setState({ cwd: 'C:/proj', running: false, id: 'current', model: 'm' });

    await useAppStore.getState().loadSession('missing');

    expect(useAppStore.getState().id).toBe('current');
    expect(useAppStore.getState().model).toBe('m');
  });
});

describe('permission queue', () => {
  it('keeps concurrent requests ordered and resolves each by its own id', async () => {
    useAppStore.setState({ id: 'session-1' });
    const first = {
      type: 'permission_required' as const,
      requestId: 'req-1',
      request: { kind: 'shell' as const, command: 'git status', cwd: '/repo', reason: '' },
    };
    const second = {
      type: 'permission_required' as const,
      requestId: 'req-2',
      request: { kind: 'shell' as const, command: 'git diff', cwd: '/repo', reason: '' },
    };

    useAppStore.getState().applyEvent(first);
    useAppStore.getState().applyEvent(second);

    expect(useAppStore.getState().pendingPermission?.requestId).toBe('req-1');
    expect(useAppStore.getState().permissionQueue.map((item) => item.requestId)).toEqual(['req-2']);

    await expect(useAppStore.getState().resolveCurrentPermission('allow')).resolves.toBe(true);

    expect(grantPermission).toHaveBeenCalledWith('session-1', 'req-1', 'allow');
    expect(useAppStore.getState().pendingPermission?.requestId).toBe('req-2');

    useAppStore.getState().applyEvent({
      type: 'permission_resolved',
      requestId: 'req-2',
      request: second.request,
      decision: 'allow',
    });
    expect(useAppStore.getState().pendingPermission).toBeNull();
    expect(useAppStore.getState().permissionQueue).toEqual([]);
  });

  it('reports a failed IPC grant so it cannot be remembered as approved', async () => {
    useAppStore.setState({ id: 'session-1' });
    useAppStore.getState().applyEvent({
      type: 'permission_required',
      requestId: 'req-failed',
      request: { kind: 'shell', command: 'git status', cwd: '/repo', reason: '' },
    });
    vi.mocked(grantPermission).mockRejectedValueOnce(new Error('permission bridge failed'));

    await expect(useAppStore.getState().resolveCurrentPermission('allow')).resolves.toBe(false);

    expect(useAppStore.getState().pendingPermission?.requestId).toBe('req-failed');
    expect(useAppStore.getState().error).toBe('permission bridge failed');
    expect(useAppStore.getState().sessionAllowedActions).toEqual([]);
  });

  it('ignores duplicate request events instead of showing the same decision twice', () => {
    const event = {
      type: 'permission_required' as const,
      requestId: 'req-1',
      request: { kind: 'shell' as const, command: 'git status', cwd: '/repo', reason: '' },
    };
    useAppStore.getState().applyEvent(event);
    useAppStore.getState().applyEvent(event);

    expect(useAppStore.getState().pendingPermission?.requestId).toBe('req-1');
    expect(useAppStore.getState().permissionQueue).toEqual([]);
    expect(
      useAppStore.getState().messages.filter((message) => message.requestId === 'req-1'),
    ).toHaveLength(1);
  });

  it('reuses a remembered session decision only for the same action', async () => {
    useAppStore.setState({ id: 'session-1' });
    const first = {
      type: 'permission_required' as const,
      requestId: 'req-1',
      request: { kind: 'shell' as const, command: 'git status', cwd: '/repo', reason: '' },
    };
    useAppStore.getState().applyEvent(first);
    const approvedAction = useAppStore.getState().pendingPermission;
    expect(approvedAction).not.toBeNull();
    if (!approvedAction) return;
    useAppStore.getState().rememberSessionAction(approvedAction);
    await useAppStore.getState().resolvePermissionRequest('req-1', 'allow');

    useAppStore.getState().applyEvent({ ...first, requestId: 'req-2' });

    await vi.waitFor(() => {
      expect(grantPermission).toHaveBeenCalledWith('session-1', 'req-2', 'allow');
    });
    expect(useAppStore.getState().pendingPermission).toBeNull();
  });

  it('sends explicit project-scoped approvals through the permission bridge', async () => {
    useAppStore.setState({ id: 'session-1' });
    useAppStore.getState().applyEvent({
      type: 'permission_required',
      requestId: 'req-project',
      request: { kind: 'shell', command: 'git status', cwd: '/repo', reason: '' },
    });

    await expect(useAppStore.getState().resolveCurrentPermission('allow_always')).resolves.toBe(
      true,
    );
    expect(grantPermission).toHaveBeenCalledWith('session-1', 'req-project', 'allow_always');
  });

  it('does not reuse a remembered decision for different arguments', async () => {
    useAppStore.setState({ id: 'session-1' });
    const first = {
      type: 'permission_required' as const,
      requestId: 'req-1',
      request: { kind: 'shell' as const, command: 'git status', cwd: '/repo', reason: '' },
    };
    useAppStore.getState().applyEvent(first);
    const approvedAction = useAppStore.getState().pendingPermission;
    expect(approvedAction).not.toBeNull();
    if (!approvedAction) return;
    useAppStore.getState().rememberSessionAction(approvedAction);
    await useAppStore.getState().resolvePermissionRequest('req-1', 'allow');

    useAppStore.getState().applyEvent({
      type: 'permission_required',
      requestId: 'req-2',
      request: { kind: 'shell', command: 'git diff', cwd: '/repo', reason: '' },
    });

    expect(useAppStore.getState().pendingPermission?.requestId).toBe('req-2');
    expect(grantPermission).toHaveBeenCalledTimes(1);
  });

  it('clears all outstanding prompts when the run ends', () => {
    useAppStore.getState().applyEvent({
      type: 'permission_required',
      requestId: 'req-1',
      request: { kind: 'shell', command: 'git status', cwd: '/repo', reason: '' },
    });
    useAppStore.getState().applyEvent({
      type: 'permission_required',
      requestId: 'req-2',
      request: { kind: 'shell', command: 'git diff', cwd: '/repo', reason: '' },
    });

    vi.mocked(isSessionEnd).mockReturnValue(true);
    useAppStore.getState().applyEvent({
      type: 'session_end',
      reason: 'aborted',
    });

    expect(useAppStore.getState().pendingPermission).toBeNull();
    expect(useAppStore.getState().permissionQueue).toEqual([]);
  });
});

describe('startSession force', () => {
  it('does not start while running without force', async () => {
    useAppStore.setState({ running: true, cwd: 'C:/a' });

    await useAppStore.getState().startSession('C:/b');

    expect(startSessionIpc).not.toHaveBeenCalled();
    expect(useAppStore.getState().cwd).toBe('C:/a');
  });

  it('stops the active run and starts the new session when forced', async () => {
    startSessionIpc.mockResolvedValue({ id: 'new-id', model: 'm2' });
    useAppStore.setState({
      running: true,
      cwd: 'C:/a',
      id: 'old-id',
      sessionAllowedActions: [{ key: 'shell', tool: 'shell', detail: 'run git status' }],
    });

    await useAppStore.getState().startSession('C:/b', undefined, true);

    expect(stopSessionIpc).toHaveBeenCalled();
    expect(startSessionIpc).toHaveBeenCalledWith({ cwd: 'C:/b' });
    const s = useAppStore.getState();
    expect(s.cwd).toBe('C:/b');
    expect(s.id).toBe('new-id');
    expect(s.error).toBeNull();
    expect(s.sessionAllowedActions).toEqual([]);
  });

  it('clears remembered action approvals when the chat resets', () => {
    useAppStore.setState({
      sessionAllowedActions: [{ key: 'shell', tool: 'shell', detail: 'run git status' }],
    });

    useAppStore.getState().reset();

    expect(useAppStore.getState().sessionAllowedActions).toEqual([]);
  });

  it('resets the editor when the project changes', async () => {
    startSessionIpc.mockResolvedValue({ id: 'new-id', model: 'm2' });
    useAppStore.setState({ running: false, cwd: 'C:/a' });
    useAppStore.getState().openTab('src/a.ts');
    useAppStore.setState({
      contentByPath: { 'src/a.ts': { original: 'x', current: 'x', loadedAt: 1 } },
      diffTotals: { added: 1, removed: 0 },
    });

    await useAppStore.getState().startSession('C:/b');

    const s = useAppStore.getState();
    expect(s.tabs).toEqual([]);
    expect(s.activeTabId).toBeNull();
    expect(s.contentByPath).toEqual({});
    expect(s.diffTotals).toBeNull();
    expect(s.openFile).toBeNull();
    const persisted: unknown = JSON.parse(window.localStorage.getItem('helion.editor.tabs.v1')!);
    expect(persisted).toEqual({ paths: [], activePath: null });
  });

  it('keeps the editor when the project does not change', async () => {
    startSessionIpc.mockResolvedValue({ id: 'new-id', model: 'm2' });
    useAppStore.setState({ running: false, cwd: 'C:/a' });
    useAppStore.getState().openTab('src/a.ts');

    await useAppStore.getState().startSession('C:/a');

    expect(useAppStore.getState().tabs).toHaveLength(1);
  });

  it('ignores old sidecar terminal events during and after session replacement', async () => {
    vi.mocked(isSessionEnd).mockImplementation(
      (event: AgentEvent): event is Extract<AgentEvent, { type: 'session_end' }> =>
        event.type === 'session_end',
    );
    const emitters: Array<
      (event: AgentEvent & { session_id?: string; generation?: number }) => void
    > = [];
    vi.mocked(subscribeToAgentEvents).mockImplementation(async (handler) => {
      emitters.push(handler);
      return () => {};
    });

    startSessionIpc.mockResolvedValueOnce({ id: 'old-id', model: 'm1' });
    await useAppStore.getState().startSession('C:/a');
    expect(emitters).toHaveLength(1);

    let resolveStart:
      | ((value: { id: string; model: string; generation: number }) => void)
      | undefined;
    startSessionIpc.mockImplementation(
      () =>
        new Promise<{ id: string; model: string }>((resolve) => {
          resolveStart = resolve;
        }),
    );
    const replacement = useAppStore.getState().startSession('C:/b', undefined, true);
    await vi.waitFor(() => expect(useAppStore.getState().startingSession).toBe(true));
    await vi.waitFor(() => expect(resolveStart).toBeDefined());
    // Startup is not a running turn; an old session's terminal event
    // arriving during replacement is buffered and discarded on flush
    // (its session id does not match the new session), never applied.
    emitters[0]!({ type: 'session_end', reason: 'error', session_id: 'old-id' });
    expect(useAppStore.getState().running).toBe(false);
    expect(useAppStore.getState().error).toBeNull();

    resolveStart?.({ id: 'new-id', model: 'm2', generation: 2 });
    await replacement;
    expect(useAppStore.getState().startingSession).toBe(false);
    expect(useAppStore.getState().running).toBe(false);
    expect(useAppStore.getState().error).toBeNull();
    emitters[0]!({ type: 'session_end', reason: 'error', session_id: 'old-id' });
    expect(useAppStore.getState().error).toBeNull();

    emitters[1]!({ type: 'session_end', reason: 'completed', session_id: 'new-id' });
    expect(useAppStore.getState().running).toBe(false);
  });

  it('buffers events that arrive before startSession resolves and applies them after', async () => {
    const emitters: Array<
      (event: AgentEvent & { session_id?: string; generation?: number }) => void
    > = [];
    vi.mocked(subscribeToAgentEvents).mockImplementation(async (handler) => {
      emitters.push(handler);
      return () => {};
    });
    let resolveStart:
      | ((value: { id: string; model: string; generation: number }) => void)
      | undefined;
    startSessionIpc.mockImplementation(
      () =>
        new Promise<{ id: string; model: string; generation: number }>((resolve) => {
          resolveStart = resolve;
        }),
    );
    const starting = useAppStore.getState().startSession('C:/a');
    await vi.waitFor(() => expect(useAppStore.getState().startingSession).toBe(true));
    await vi.waitFor(() => expect(resolveStart).toBeDefined());
    // Subscribed before the start call, so the acknowledgement lands in
    // the startup buffer instead of being lost.
    expect(emitters).toHaveLength(1);
    emitters[0]!({ type: 'session_start', session_id: 'new-id', generation: 1 } as never);
    resolveStart?.({ id: 'new-id', model: 'm2', generation: 1 });
    await starting;
    const s = useAppStore.getState();
    expect(s.startingSession).toBe(false);
    expect(s.running).toBe(false);
    expect(s.sessionGeneration).toBe(1);
    expect(s.lastEventLabel).toContain('new-id');
    // Stale-generation events are dropped after commit.
    emitters[0]!({ type: 'session_end', reason: 'error', session_id: 'new-id', generation: 0 });
    expect(useAppStore.getState().error).toBeNull();
  });
});

describe('session-bound stop requests', () => {
  it('keeps the run active until the sidecar reports its terminal event', async () => {
    useAppStore.setState({ id: 'current-session', running: true });

    await useAppStore.getState().stopSession('current-session');

    expect(useAppStore.getState().running).toBe(true);
    expect(useAppStore.getState().stopRequested).toBe(true);
    expect(useAppStore.getState().lastEventLabel).toBe('stopping');

    vi.mocked(isSessionEnd).mockImplementation(
      (event: AgentEvent): event is Extract<AgentEvent, { type: 'session_end' }> =>
        event.type === 'session_end',
    );
    useAppStore.getState().applyEvent({ type: 'session_end', reason: 'aborted' });

    expect(useAppStore.getState().running).toBe(false);
    expect(useAppStore.getState().stopRequested).toBe(false);
  });

  it('keeps a failed stop request visible and allows another attempt', async () => {
    useAppStore.setState({ id: 'current-session', running: true });
    stopSessionIpc.mockRejectedValueOnce(new Error('sidecar did not accept abort'));

    await useAppStore.getState().stopSession('current-session');

    expect(useAppStore.getState().running).toBe(true);
    expect(useAppStore.getState().stopRequested).toBe(false);
    expect(useAppStore.getState().error).toBe('sidecar did not accept abort');
    expect(useAppStore.getState().lastEventLabel).toBe('stop failed');
  });

  it('ignores a stop request from a replaced session', async () => {
    useAppStore.setState({ id: 'current-session', running: true });

    await useAppStore.getState().stopSession('replaced-session');

    expect(stopSessionIpc).not.toHaveBeenCalled();
    expect(useAppStore.getState().id).toBe('current-session');
    expect(useAppStore.getState().running).toBe(true);
  });

  it('does not clear a replacement session when an older stop request completes', async () => {
    useAppStore.setState({ id: 'old-session', running: true });
    stopSessionIpc.mockImplementationOnce(async () => {
      useAppStore.setState({ id: 'new-session', running: true });
    });

    await useAppStore.getState().stopSession('old-session');

    expect(stopSessionIpc).toHaveBeenCalledWith('old-session');
    expect(useAppStore.getState().id).toBe('new-session');
    expect(useAppStore.getState().running).toBe(true);
  });
});

describe('applyEvent', () => {
  beforeEach(() => {
    discardPendingDeltas();
    vi.mocked(isTextDelta).mockImplementation(
      (ev: AgentEvent): ev is Extract<AgentEvent, { type: 'text_delta' }> =>
        ev.type === 'text_delta',
    );
    vi.mocked(isUsage).mockImplementation(
      (ev: AgentEvent): ev is Extract<AgentEvent, { type: 'usage' }> => ev.type === 'usage',
    );
    vi.mocked(isSessionEnd).mockImplementation(
      (ev: AgentEvent): ev is Extract<AgentEvent, { type: 'session_end' }> =>
        ev.type === 'session_end',
    );
    vi.mocked(isError).mockImplementation(
      (ev: AgentEvent): ev is Extract<AgentEvent, { type: 'error' }> => ev.type === 'error',
    );
  });

  it('creates a streaming assistant message from the first text_delta', async () => {
    useAppStore.setState({ messages: [], running: true });
    useAppStore.getState().applyEvent({ type: 'text_delta', delta: 'Hel' });
    await nextFrame();

    const s = useAppStore.getState();
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0]!.role).toBe('assistant');
    expect(s.messages[0]!.text).toBe('Hel');
    expect(s.messages[0]!.streaming).toBe(true);
    expect(s.lastEventLabel).toBe('assistant reply');
  });

  it('appends subsequent text_delta events to the streaming assistant message', async () => {
    useAppStore.getState().applyEvent({ type: 'text_delta', delta: 'Hel' });
    useAppStore.getState().applyEvent({ type: 'text_delta', delta: 'lo again' });
    await nextFrame();

    const s = useAppStore.getState();
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0]!.text).toBe('Hello again');
    expect(s.messages[0]!.streaming).toBe(true);
  });

  it('clears the streaming flag on message_end', () => {
    useAppStore.getState().applyEvent({ type: 'text_delta', delta: 'done' });
    useAppStore.getState().applyEvent({ type: 'message_end', finish_reason: 'stop' });

    const s = useAppStore.getState();
    expect(s.messages[0]!.streaming).toBe(false);
    expect(s.messages[0]!.text).toBe('done');
  });

  it('does not duplicate the assistant message when it is already streaming', () => {
    useAppStore.getState().applyEvent({ type: 'message_start', role: 'assistant' });
    useAppStore.getState().applyEvent({ type: 'message_start', role: 'assistant' });

    expect(useAppStore.getState().messages).toHaveLength(1);
  });

  it('builds a thinking message from thinking_delta events', async () => {
    useAppStore.getState().applyEvent({ type: 'thinking_delta', delta: 'pondering ' });
    useAppStore.getState().applyEvent({ type: 'thinking_delta', delta: 'the plan' });
    await nextFrame();

    const s = useAppStore.getState();
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0]!.role).toBe('thinking');
    expect(s.messages[0]!.text).toBe('pondering the plan');
    expect(s.messages[0]!.streaming).toBe(true);
    expect(s.lastEventLabel).toBe('thinking');
  });

  it('records a running tool action and info note on tool_call_start', () => {
    useAppStore.setState({ messages: [], running: true });
    useAppStore.getState().applyEvent({ type: 'tool_call_start', id: 't1', name: 'read_file' });

    const s = useAppStore.getState();
    expect(s.agentActions).toEqual([
      { id: 't1', toolName: 'read_file', label: 'read_file', target: null, status: 'running' },
    ]);
    expect(s.lastEventLabel).toBe('tool read_file');
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0]!.role).toBe('info');
    expect(s.messages[0]!.toolName).toBe('read_file');
  });

  it('updates the tool action label and note on tool_call_end', () => {
    useAppStore.getState().applyEvent({ type: 'tool_call_start', id: 't1', name: 'read_file' });
    useAppStore.getState().applyEvent({
      type: 'tool_call_end',
      id: 't1',
      name: 'read_file',
      arguments: { path: 'src/a.ts' },
    });

    const s = useAppStore.getState();
    expect(s.agentActions[0]!.label).toBe('Read src/a.ts');
    expect(s.agentActions[0]!.target).toBe('src/a.ts');
    expect(s.messages[s.messages.length - 1]!.text).toContain('read_file');
    expect(s.messages[s.messages.length - 1]!.text).toContain('src/a.ts');
  });

  it('marks the matching tool action as error on an errored tool_result', () => {
    useAppStore.getState().applyEvent({ type: 'tool_call_start', id: 't1', name: 'bash' });
    useAppStore.getState().applyEvent({
      type: 'tool_result',
      id: 't1',
      name: 'bash',
      output: 'boom',
      is_error: true,
      duration_ms: 12,
    });

    const s = useAppStore.getState();
    expect(s.agentActions[0]!.status).toBe('error');
    expect(s.messages[s.messages.length - 1]!.role).toBe('error');
  });

  it('marks the matching tool action as done on a successful tool_result', () => {
    useAppStore.getState().applyEvent({ type: 'tool_call_start', id: 't1', name: 'bash' });
    useAppStore.getState().applyEvent({
      type: 'tool_result',
      id: 't1',
      name: 'bash',
      output: 'ok',
      is_error: false,
      duration_ms: 5,
    });

    const s = useAppStore.getState();
    expect(s.agentActions[0]!.status).toBe('done');
    expect(s.messages[s.messages.length - 1]!.role).toBe('info');
  });

  it('records a bounded output excerpt and duration on the tool action', () => {
    useAppStore.getState().applyEvent({ type: 'tool_call_start', id: 't7', name: 'bash' });
    useAppStore.getState().applyEvent({
      type: 'tool_result',
      id: 't7',
      name: 'bash',
      output: `\u001b[31m${'x'.repeat(900)}`,
      is_error: false,
      duration_ms: 1234,
    });

    const action = useAppStore.getState().agentActions[0]!;
    expect(action.status).toBe('done');
    expect(action.durationMs).toBe(1234);
    expect(action.output).not.toContain('\u001b');
    expect(action.output).toContain('chars total');
    expect(action.output!.length).toBeLessThan(700);
  });

  it('stores a usage snapshot from usage events', () => {
    useAppStore.getState().applyEvent({
      type: 'usage',
      input_tokens: 120,
      output_tokens: 45,
      cost_usd: 0.01,
      token_source: 'provider',
      cost_source: 'catalog_estimate',
    });

    expect(useAppStore.getState().lastUsage).toEqual({
      inputTokens: 120,
      outputTokens: 45,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      costUsd: 0.01,
      tokenSource: 'provider',
      costSource: 'catalog_estimate',
    });
  });

  it('sets the error state from error events', () => {
    useAppStore.setState({ running: true });
    useAppStore.getState().applyEvent({ type: 'error', error: { message: 'provider exploded' } });

    const s = useAppStore.getState();
    expect(s.error).toBe('provider exploded');
    expect(s.running).toBe(false);
    expect(s.lastEventLabel).toBe('error');
    expect(s.runEndedAt).not.toBeNull();
  });

  it('shows the plan progress as the steps run (IMP-026)', () => {
    useAppStore.getState().applyEvent({
      type: 'plan_proposed',
      steps: [
        { id: 's1', tool: 'read', args: { path: 'a.ts' }, rationale: 'read it' },
        { id: 's2', tool: 'write', args: { path: 'b.ts' }, rationale: 'write it' },
      ],
      text: '',
    });

    const proposed = useAppStore.getState().messages.at(-1);
    expect(proposed?.planSteps?.map((s) => s.status)).toEqual(['pending', 'pending']);

    useAppStore.getState().applyEvent({
      type: 'plan_step_status',
      planId: 'p1',
      stepId: 's1',
      stepIndex: 0,
      status: 'running',
    });
    useAppStore.getState().applyEvent({
      type: 'plan_step_status',
      planId: 'p1',
      stepId: 's1',
      stepIndex: 0,
      status: 'done',
    });

    const after = useAppStore.getState().messages.at(-1);
    expect(after?.planSteps?.map((s) => s.status)).toEqual(['done', 'pending']);
    // The rendered text shows the progress.
    expect(after?.text).toContain('read');
    expect(after?.text).toContain('write');
  });

  it('shows what the user is approving (IMP-027)', () => {
    useAppStore.getState().applyEvent({
      type: 'permission_required',
      requestId: 'req-1',
      request: {
        kind: 'other',
        tool: 'mcp_github_create_issue',
        origin: 'mcp',
        source: 'github',
        args: { title: 'a bug' },
        reason: 'the model wants to file an issue',
      },
    });

    const pending = useAppStore.getState().pendingPermission;
    expect(pending?.detail).toContain('mcp_github_create_issue');
    expect(pending?.detail).toContain('from mcp github');
    // The arguments are the only thing there is to judge the call by.
    expect(pending?.detail).toContain('a bug');
    expect(pending?.workspace).toBe(useAppStore.getState().cwd);
    expect(pending?.origin).toBe('mcp');
    expect(pending?.source).toBe('github');
    expect(pending?.argsJson).toContain('a bug');
  });

  it('says what a shell permission does (IMP-027)', () => {
    useAppStore.getState().applyEvent({
      type: 'permission_required',
      requestId: 'req-2',
      request: {
        kind: 'shell',
        command: 'rm -rf build',
        cwd: '/repo',
        reason: 'cleaning up',
      },
    });

    const pending = useAppStore.getState().pendingPermission;
    expect(pending?.detail).toBe('run rm -rf build in /repo');
    expect(pending?.command).toBe('rm -rf build');
    expect(pending?.cwd).toBe('/repo');
  });

  it('renders a verification event as an info message with its checks', () => {
    useAppStore.setState({ messages: [], lastEventLabel: null });
    useAppStore.getState().applyEvent({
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

    const state = useAppStore.getState();
    const note = state.messages.at(-1);
    expect(note?.role).toBe('info');
    expect(note?.text).toContain('not verified: 1 check(s) failed');
    expect(note?.text).toContain('test: 1 test failed');
    expect(state.lastEventLabel).toBe('not verified: 1 check(s) failed');
  });
});

describe('streaming delta batching (HELION_SHIP §5)', () => {
  beforeEach(() => {
    discardPendingDeltas();
    vi.mocked(isTextDelta).mockImplementation(
      (ev: AgentEvent): ev is Extract<AgentEvent, { type: 'text_delta' }> =>
        ev.type === 'text_delta',
    );
    useAppStore.setState({ messages: [], running: true, id: 'sess-batch', sessionGeneration: 3 });
  });

  it('coalesces consecutive deltas into one store update per frame', async () => {
    let sets = 0;
    const unsub = useAppStore.subscribe(() => {
      sets += 1;
    });
    for (let i = 0; i < 50; i += 1) {
      useAppStore.getState().applyEvent({ type: 'text_delta', delta: 'x' });
    }
    expect(useAppStore.getState().messages).toHaveLength(0);
    await nextFrame();
    unsub();
    expect(sets).toBe(1);
    const messages = useAppStore.getState().messages;
    expect(messages).toHaveLength(1);
    expect(messages[0]?.text).toBe('x'.repeat(50));
  });

  it('flushes buffered deltas before a structured event, in order', () => {
    useAppStore.getState().applyEvent({ type: 'text_delta', delta: 'answer ' });
    useAppStore.getState().applyEvent({ type: 'tool_call_start', id: 't9', name: 'read_file' });
    const messages = useAppStore.getState().messages;
    expect(messages.map((m) => m.role)).toEqual(['assistant', 'info']);
    expect(messages[0]?.text).toBe('answer ');
  });

  it('drops deltas buffered for a stale generation', async () => {
    useAppStore.getState().applyEvent({ type: 'text_delta', delta: 'stale' });
    useAppStore.setState({ sessionGeneration: 4, messages: [] });
    await nextFrame();
    expect(useAppStore.getState().messages).toHaveLength(0);
  });
});
