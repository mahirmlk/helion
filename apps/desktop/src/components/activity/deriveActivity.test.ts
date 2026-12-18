import { describe, expect, it } from 'vitest';
import type { AgentAction } from '../../state/slices/chat.js';
import type { ChatMessage } from '../../state/types.js';
import {
  type ActivityEvent,
  deriveActivityEvents,
  filterActivityEvents,
} from './deriveActivity.js';

function action(
  id: string,
  toolName: string,
  label: string,
  target: string | null,
  status: AgentAction['status'],
): AgentAction {
  return { id, toolName, label, target, status };
}

function startMessage(id: string, toolName: string, createdAt: number): ChatMessage {
  return { id, role: 'info', text: `\u2699 ${toolName}(...)`, toolName, createdAt };
}

function message(
  id: string,
  role: ChatMessage['role'],
  text: string,
  createdAt: number,
): ChatMessage {
  return { id, role, text, createdAt };
}

function run(input: {
  messages?: ChatMessage[];
  agentActions?: AgentAction[];
  changedFiles?: string[];
  pendingPermission?: {
    requestId: string;
    actionKey: string;
    tool: string;
    detail: string;
    reason: string;
    receivedAt: number;
    path?: string;
  } | null;
  now?: number;
}): ActivityEvent[] {
  return deriveActivityEvents({
    messages: input.messages ?? [],
    agentActions: input.agentActions ?? [],
    changedFiles: input.changedFiles ?? [],
    pendingPermission: input.pendingPermission ?? null,
    now: input.now ?? 10_000,
  });
}

describe('deriveActivityEvents', () => {
  it('maps agent actions to file and agent categories with message timestamps', () => {
    const events = run({
      messages: [startMessage('m1', 'Edit', 100), startMessage('m2', 'Search', 200)],
      agentActions: [
        action('a1', 'Edit', 'Edit src/auth.ts', 'src/auth.ts', 'done'),
        action('a2', 'Search', 'Search "token"', null, 'done'),
      ],
    });
    const byId = new Map(events.map((e) => [e.id, e]));
    expect(byId.get('action:a1')).toMatchObject({
      at: 100,
      category: 'files',
      target: 'src/auth.ts',
      status: 'ok',
    });
    expect(byId.get('action:a2')).toMatchObject({ at: 200, category: 'agent', target: null });
  });

  it('classifies shell tools as terminal events', () => {
    const events = run({
      messages: [startMessage('m1', 'Bash', 50)],
      agentActions: [action('a1', 'Bash', 'Run npm test', null, 'done')],
    });
    expect(events[0]).toMatchObject({ category: 'terminal', at: 50, label: 'Run npm test' });
  });

  it('marks errored actions as error events', () => {
    const events = run({
      messages: [startMessage('m1', 'Bash', 50)],
      agentActions: [action('a1', 'Bash', 'Run npm test', null, 'error')],
    });
    expect(events[0]).toMatchObject({ category: 'errors', status: 'error' });
  });

  it('adds a permission event for the pending permission', () => {
    const events = run({
      pendingPermission: {
        requestId: 'r1',
        actionKey: 'shell:git-status',
        tool: 'shell',
        detail: 'd',
        reason: 'needs approval',
        receivedAt: 300,
      },
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: 'permission:r1',
      category: 'permissions',
      at: 300,
      label: 'Needs permission: shell',
      status: 'running',
      target: null,
    });
  });

  it('adds file events for changed files not covered by actions', () => {
    const events = run({
      messages: [startMessage('m1', 'Edit', 100)],
      agentActions: [action('a1', 'Edit', 'Edit src/auth.ts', 'src/auth.ts', 'done')],
      changedFiles: ['src/auth.ts', 'docs/readme.md'],
      now: 900,
    });
    const fileEvents = events.filter((e) => e.id.startsWith('file:'));
    expect(fileEvents).toHaveLength(1);
    expect(fileEvents[0]).toMatchObject({
      id: 'file:docs/readme.md',
      category: 'files',
      label: 'Edited readme.md',
      at: 900,
      status: 'ok',
    });
  });

  it('adds standalone error messages as error events', () => {
    const events = run({
      messages: [message('m1', 'error', 'runtime blew up', 700)],
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ category: 'errors', label: 'runtime blew up', at: 700 });
  });

  it('sorts newest first and falls back to now when no timestamp matches', () => {
    const events = run({
      messages: [startMessage('m1', 'Edit', 100)],
      agentActions: [
        action('a1', 'Edit', 'Edit a.ts', 'a.ts', 'done'),
        action('a2', 'Unknown', 'Unknown', null, 'done'),
      ],
    });
    expect(events.map((e) => e.id)).toEqual(['action:a2', 'action:a1']);
    expect(events.find((e) => e.id === 'action:a2')?.at).toBe(10_000);
  });

  it('filterActivityEvents narrows by category and passes all through', () => {
    const events = run({
      messages: [startMessage('m1', 'Bash', 50), startMessage('m2', 'Search', 60)],
      agentActions: [
        action('a1', 'Bash', 'Run npm test', null, 'done'),
        action('a2', 'Search', 'Search "token"', null, 'done'),
      ],
    });
    expect(filterActivityEvents(events, 'all')).toHaveLength(2);
    expect(filterActivityEvents(events, 'terminal').map((e) => e.id)).toEqual(['action:a1']);
    expect(filterActivityEvents(events, 'permissions')).toEqual([]);
  });
});
