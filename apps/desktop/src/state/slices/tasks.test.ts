import { describe, expect, it } from 'vitest';
import { deriveAgentTasks } from './tasks.js';

const permission = {
  requestId: 'r1',
  tool: 'shell',
  detail: 'rm -rf build',
  receivedAt: 500,
};

describe('deriveAgentTasks', () => {
  it('derives a running task for the current run', () => {
    const tasks = deriveAgentTasks({
      running: true,
      sessionId: 's1',
      sessionTitle: 'Refactor auth',
      prompt: 'Refactor the auth module',
      currentAction: 'Edit src/auth.ts',
      runStartedAt: 100,
      pendingPermission: null,
    });
    expect(tasks).toEqual([
      {
        id: 'run:s1',
        title: 'Refactor auth',
        status: 'running',
        sessionId: 's1',
        prompt: 'Refactor the auth module',
        currentAction: 'Edit src/auth.ts',
        startedAt: 100,
      },
    ]);
  });

  it('derives a blocked task from a pending permission', () => {
    const tasks = deriveAgentTasks({
      running: true,
      sessionId: 's1',
      sessionTitle: 'Refactor auth',
      prompt: null,
      currentAction: null,
      runStartedAt: 100,
      pendingPermission: permission,
    });
    expect(tasks).toEqual([
      {
        id: 'blocked:r1',
        title: 'Waiting for permission: shell',
        status: 'blocked',
        sessionId: 's1',
        prompt: undefined,
        currentAction: 'rm -rf build',
        startedAt: 500,
      },
      {
        id: 'run:s1',
        title: 'Refactor auth',
        status: 'running',
        sessionId: 's1',
        prompt: undefined,
        currentAction: undefined,
        startedAt: 100,
      },
    ]);
  });

  it('returns no running task when idle or without a session', () => {
    expect(
      deriveAgentTasks({
        running: false,
        sessionId: 's1',
        sessionTitle: 'Refactor auth',
        prompt: null,
        currentAction: null,
        runStartedAt: null,
        pendingPermission: null,
      }),
    ).toEqual([]);
    expect(
      deriveAgentTasks({
        running: true,
        sessionId: null,
        sessionTitle: 'Session',
        prompt: null,
        currentAction: null,
        runStartedAt: null,
        pendingPermission: null,
      }),
    ).toEqual([]);
  });

  it('appends queued tasks only when provided', () => {
    const queued = [{ id: 'q1', title: 'Update docs', status: 'queued' as const }];
    const tasks = deriveAgentTasks({
      running: true,
      sessionId: 's1',
      sessionTitle: 'Refactor auth',
      prompt: null,
      currentAction: null,
      runStartedAt: null,
      pendingPermission: null,
      queued,
    });
    expect(tasks).toEqual([
      {
        id: 'run:s1',
        title: 'Refactor auth',
        status: 'running',
        sessionId: 's1',
        prompt: undefined,
        currentAction: undefined,
        startedAt: undefined,
      },
      queued[0],
    ]);
  });
});
