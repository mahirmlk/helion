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
  getSandboxStatus,
  grantPermission,
  isCompaction,
  isError,
  isPermissionRequired,
  isPlanProposed,
  isSessionEnd,
  isTextDelta,
  isToolCallEnd,
  isToolCallStart,
  isToolResult,
  isUsage,
  ping,
  revokeProjectPermissions,
  sendUserMessage,
  startSession,
  stopSession,
  subscribeToAgentEvents,
  subscribeToFileChanges,
  switchModel,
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
        backendName: 'none — OS-level containment is disabled',
        shellAllowed: true,
        guarantee: 'no OS-level containment — commands run unrestricted',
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

describe('ipc sendUserMessage', () => {
  it('forwards session id and content', async () => {
    invokeMock.mockResolvedValueOnce(undefined);
    await sendUserMessage('sess_1', 'hi');
    expect(invokeMock).toHaveBeenCalledWith('send_user_message', {
      req: { session_id: 'sess_1', content: 'hi' },
    });
  });
});

describe('ipc stopSession', () => {
  it('binds the rust stop_session command to its originating session', async () => {
    invokeMock.mockResolvedValueOnce(undefined);
    await stopSession('sess_1');
    expect(invokeMock).toHaveBeenCalledWith('stop_session', {
      req: { session_id: 'sess_1' },
    });
  });
});

describe('ipc grantPermission', () => {
  it('invokes the rust grant_permission command', async () => {
    invokeMock.mockResolvedValueOnce(undefined);
    await grantPermission('sess_1', 'req_42', 'allow');
    expect(invokeMock).toHaveBeenCalledWith('grant_permission', {
      req: { session_id: 'sess_1', request_id: 'req_42', decision: 'allow' },
    });
  });
});

describe('ipc switchModel', () => {
  it('invokes the rust switch_model command', async () => {
    invokeMock.mockResolvedValueOnce(undefined);
    await switchModel('sess_1', 'claude-sonnet-4-5');
    expect(invokeMock).toHaveBeenCalledWith('switch_model', {
      req: { session_id: 'sess_1', model: 'claude-sonnet-4-5' },
    });
  });
});

describe('ipc revokeProjectPermissions', () => {
  it('forwards the active workspace to the sidecar command', async () => {
    invokeMock.mockResolvedValueOnce('Revoked persistent project permissions.');
    await expect(revokeProjectPermissions('/tmp/project')).resolves.toBe(
      'Revoked persistent project permissions.',
    );
    expect(invokeMock).toHaveBeenCalledWith('revoke_project_permissions', {
      cwd: '/tmp/project',
    });
  });
});

describe('ipc ping', () => {
  it('returns pong', async () => {
    expect(await ping()).toBe('pong');
  });
});

describe('ipc sandbox status', () => {
  it('accepts the Windows AppContainer backend reported by the native host', async () => {
    invokeMock.mockResolvedValueOnce({
      backend: 'WindowsAppContainer',
      backendName: 'Windows AppContainer',
      shellAllowed: true,
      guarantee: 'workspace and network isolation',
      allowNetwork: false,
      policyPath: 'policy.toml',
      policyLoaded: true,
    });

    const status = await getSandboxStatus();

    expect(status.backend).toBe('WindowsAppContainer');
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
  it('isToolResult', () => {
    expect(
      isToolResult({ type: 'tool_result', id: 'a', name: 'read', content: [] } as AgentEvent),
    ).toBe(true);
  });
  it('isUsage', () => {
    expect(
      isUsage({ type: 'usage', inputTokens: 1, outputTokens: 1, model: 'm' } as AgentEvent),
    ).toBe(true);
  });
  it('isCompaction', () => {
    expect(isCompaction({ type: 'compaction', reason: 'context window full' } as AgentEvent)).toBe(
      true,
    );
  });
  it('isPlanProposed', () => {
    expect(isPlanProposed({ type: 'plan_proposed', steps: [] } as AgentEvent)).toBe(true);
  });
});
