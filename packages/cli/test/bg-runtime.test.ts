import type { AgentEvent, Message } from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type BgClient,
  runBgAbort,
  runBgAttach,
  runBgList,
  runBgStart,
} from '../src/commands/bg-runtime.js';

class FakeBgClient implements BgClient {
  sessions = new Map<string, { running: boolean; messages: Message[] }>();
  events: AgentEvent[] = [];
  handler: ((sessionId: string, event: AgentEvent) => void) | null = null;
  started: string[] = [];
  aborted: string[] = [];
  closed = false;

  async connect(): Promise<void> {
    // nothing to do
  }

  close(): void {
    this.closed = true;
  }

  async start(sessionId: string, _cwd: string, messages: Message[]): Promise<unknown> {
    this.started.push(sessionId);
    this.sessions.set(sessionId, { running: true, messages });
    return { running: true };
  }

  async list(): Promise<unknown> {
    return {
      sessions: [...this.sessions.entries()].map(([session_id, s]) => ({
        session_id,
        cwd: '/tmp',
        running: s.running,
      })),
    };
  }

  async subscribe(sessionId: string): Promise<unknown> {
    return { running: this.sessions.get(sessionId)?.running ?? false };
  }

  async snapshot(sessionId: string): Promise<unknown> {
    const s = this.sessions.get(sessionId);
    return { messages: s?.messages ?? [], running: s?.running ?? false };
  }

  async abort(sessionId: string): Promise<unknown> {
    this.aborted.push(sessionId);
    return { ok: true };
  }

  onEvent(handler: (sessionId: string, event: AgentEvent) => void): void {
    this.handler = handler;
  }

  emit(sessionId: string, event: AgentEvent): void {
    this.events.push(event);
    this.handler?.(sessionId, event);
  }

  complete(sessionId: string): void {
    const s = this.sessions.get(sessionId);
    if (s) s.running = false;
    this.emit(sessionId, { type: 'session_end', reason: 'completed' });
  }
}

describe('bg-runtime', () => {
  let client: FakeBgClient;

  beforeEach(() => {
    client = new FakeBgClient();
  });

  afterEach(() => {
    client.close();
  });

  it('starts a background task and returns the generated session id', async () => {
    const sessionId = await runBgStart(
      { task: 'write tests', cwd: '/tmp' },
      { ensureClient: async () => client, genId: () => 'bg_abc' },
    );
    expect(sessionId).toBe('bg_abc');
    expect(client.started).toEqual(['bg_abc']);
    expect(client.sessions.get('bg_abc')?.messages[0]?.content).toBe('write tests');
    expect(client.closed).toBe(true);
  });

  it('lists known daemon sessions with running state', async () => {
    await runBgStart(
      { task: 'one', cwd: '/tmp' },
      { ensureClient: async () => client, genId: () => 'bg_1' },
    );
    const sessions = await runBgList({ cwd: '/tmp' }, { ensureClient: async () => client });
    expect(sessions).toEqual([{ session_id: 'bg_1', cwd: '/tmp', running: true }]);
  });

  it('attaches to a completed session and returns its transcript', async () => {
    client.sessions.set('bg_done', {
      running: false,
      messages: [{ role: 'user', content: 'hi' }],
    });
    const res = await runBgAttach(
      { sessionId: 'bg_done', cwd: '/tmp' },
      { ensureClient: async () => client },
    );
    expect(res.running).toBe(false);
    expect(res.messages).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('streams live events until the session ends', async () => {
    const seen: AgentEvent[] = [];
    const attachPromise = runBgAttach(
      { sessionId: 'bg_live', cwd: '/tmp' },
      {
        ensureClient: async () => client,
        onEvent: (ev) => seen.push(ev),
      },
    );
    client.sessions.set('bg_live', {
      running: true,
      messages: [{ role: 'user', content: 'go' }],
    });
    await new Promise((r) => setTimeout(r, 0));
    client.emit('bg_live', { type: 'text_delta', delta: 'working' });
    client.complete('bg_live');
    const res = await attachPromise;
    expect(seen.some((e) => e.type === 'text_delta')).toBe(true);
    expect(res.running).toBe(false);
  });

  it('abort sends the abort and reports whether the session is unwinding', async () => {
    client.sessions.set('bg_x', {
      running: true,
      messages: [{ role: 'user', content: 'long task' }],
    });
    const res = await runBgAbort(
      { sessionId: 'bg_x', cwd: '/tmp' },
      { ensureClient: async () => client },
    );
    expect(res.ok).toBe(true);
    expect(res.running).toBe(true);
    expect(client.aborted).toEqual(['bg_x']);
  });

  it('abort on an idle session reports idle', async () => {
    client.sessions.set('bg_idle', {
      running: false,
      messages: [{ role: 'user', content: 'done task' }],
    });
    const res = await runBgAbort(
      { sessionId: 'bg_idle', cwd: '/tmp' },
      { ensureClient: async () => client },
    );
    expect(res.ok).toBe(true);
    expect(res.running).toBe(false);
  });
});
