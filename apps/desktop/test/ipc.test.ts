// @vitest-environment jsdom
import type { AgentEvent } from '@helion/agent-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
const listenMock = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: (...args: unknown[]) => listenMock(...args),
}));

import {
  formatAbortMessage,
  formatPermissionDecision,
  formatUserMessage,
  isError,
  isPermissionRequired,
  isSessionEnd,
  isTextDelta,
  isToolCallEnd,
  isToolCallStart,
  ping,
  resolvePermission,
  sendStdin,
  startSession,
  stopSession,
  subscribeToAgentEvents,
  subscribeToFileChanges,
} from '../src/state/ipc.js';

beforeEach(() => {
  invokeMock.mockReset();
  listenMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === 'start_session') return { session_id: 'sess_default', model: 'default-model' };
    if (cmd === 'ping') return 'pong';
    if (cmd === 'get_sandbox_status')
      return {
        backend: 'None',
        allowNetwork: false,
        policyPath: '',
        policyLoaded: false,
      };
    return undefined;
  });
});

describe('ipc startSession', () => {
  it('invokes the rust command with the right payload', async () => {
    invokeMock.mockResolvedValueOnce({ session_id: 'sess_abc', model: 'claude-sonnet-4-5' });
    const info = await startSession({ cwd: '/tmp/proj', env: { FOO: '1' } });
    expect(invokeMock).toHaveBeenCalledWith('start_session', {
      req: { cwd: '/tmp/proj', env: { FOO: '1' } },
    });
    expect(info.id).toBe('sess_abc');
    expect(info.cwd).toBe('/tmp/proj');
    expect(info.model).toBe('claude-sonnet-4-5');
  });
});

describe('ipc sendStdin', () => {
  it('forwards session id and line', async () => {
    invokeMock.mockResolvedValueOnce(undefined);
    await sendStdin('sess_1', { type: 'user_message', content: 'hi' });
    expect(invokeMock).toHaveBeenCalledWith('send_stdin', {
      req: { session_id: 'sess_1', line: { type: 'user_message', content: 'hi' } },
    });
  });
});

describe('ipc stopSession', () => {
  it('invokes the rust stop_session command', async () => {
    invokeMock.mockResolvedValueOnce(undefined);
    await stopSession();
    expect(invokeMock).toHaveBeenCalledWith('stop_session');
  });
});

describe('ipc resolvePermission', () => {
  it('invokes the rust resolve_permission command', async () => {
    invokeMock.mockResolvedValueOnce(undefined);
    await resolvePermission('sess_1', 'req_42', 'allow');
    expect(invokeMock).toHaveBeenCalledWith('resolve_permission', {
      req: { session_id: 'sess_1', request_id: 'req_42', decision: 'allow' },
    });
  });
});

describe('ipc ping', () => {
  it('returns pong', async () => {
    expect(await ping()).toBe('pong');
  });
});

describe('ipc event subscriptions', () => {
  it('subscribeToAgentEvents calls listen on agent://event and returns unlisten', async () => {
    const unlisten = vi.fn();
    listenMock.mockResolvedValueOnce(unlisten);
    const result = await subscribeToAgentEvents(() => undefined);
    expect(listenMock).toHaveBeenCalledWith('agent://event', expect.any(Function));
    expect(result).toBe(unlisten);
  });

  it('subscribeToFileChanges calls listen on fs://change', async () => {
    const unlisten = vi.fn();
    listenMock.mockResolvedValueOnce(unlisten);
    const result = await subscribeToFileChanges(() => undefined);
    expect(listenMock).toHaveBeenCalledWith('fs://change', expect.any(Function));
    expect(result).toBe(unlisten);
  });

  it('subscribeToAgentEvents unwraps the event payload', async () => {
    let captured: ((e: { payload: AgentEvent }) => void) | null = null;
    listenMock.mockImplementationOnce(
      async (_event: string, cb: (e: { payload: AgentEvent }) => void) => {
        captured = cb;
        return () => undefined;
      },
    );
    const handler = vi.fn();
    await subscribeToAgentEvents(handler);
    const ev: AgentEvent = { type: 'text_delta', delta: 'hi' };
    captured?.({ payload: ev });
    expect(handler).toHaveBeenCalledWith(ev);
  });
});

describe('ipc message formatters', () => {
  it('formatUserMessage produces a user_message payload', () => {
    expect(formatUserMessage('hello')).toEqual({ type: 'user_message', content: 'hello' });
  });

  it('formatAbortMessage produces an abort payload', () => {
    expect(formatAbortMessage()).toEqual({ type: 'abort' });
  });

  it('formatPermissionDecision builds a permission_decision payload', () => {
    expect(formatPermissionDecision('req_1', 'deny')).toEqual({
      type: 'permission_decision',
      request_id: 'req_1',
      decision: 'deny',
    });
  });
});

describe('ipc event type guards', () => {
  it('isTextDelta matches text_delta events', () => {
    expect(isTextDelta({ type: 'text_delta', delta: 'x' } as AgentEvent)).toBe(true);
    expect(isTextDelta({ type: 'message_start', role: 'assistant' } as AgentEvent)).toBe(false);
  });
  it('isToolCallStart / isToolCallEnd', () => {
    expect(isToolCallStart({ type: 'tool_call_start', id: 'a', name: 'read' } as AgentEvent)).toBe(
      true,
    );
    expect(
      isToolCallEnd({
        type: 'tool_call_end',
        id: 'a',
        name: 'read',
        arguments: {},
      } as AgentEvent),
    ).toBe(true);
  });
  it('isSessionEnd', () => {
    expect(isSessionEnd({ type: 'session_end', reason: 'completed' } as AgentEvent)).toBe(true);
  });
  it('isError narrows the event', () => {
    const ev = { type: 'error', error: { message: 'boom' } } as AgentEvent;
    if (isError(ev)) {
      expect(ev.error.message).toBe('boom');
    } else {
      throw new Error('expected isError to match');
    }
  });
  it('isPermissionRequired', () => {
    const ev = {
      type: 'permission_required',
      request: { kind: 'shell', command: 'ls', cwd: '/tmp', reason: 'user asked' },
      requestId: 'perm_test',
    } as AgentEvent;
    expect(isPermissionRequired(ev)).toBe(true);
  });
});
