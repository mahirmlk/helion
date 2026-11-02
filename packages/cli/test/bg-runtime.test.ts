import type { AgentEvent, Message } from '@helion/agent-core';
import type { DaemonStdinLine } from '@helion/daemon';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type BgClient,
  runBgAbort,
  runBgAttach,
  runBgList,
  runBgSend,
  runBgStart,
} from '../src/commands/bg-runtime.js';

class FakeBgClient implements BgClient {
  sessions = new Map<string, { running: boolean; messages: Message[] }>();
  events: AgentEvent[] = [];
  handler: ((sessionId: string, event: AgentEvent) => void) | null = null;
  started: string[] = [];
  aborted: string[] = [];
  sent: Array<{ sessionId: string; content: string }> = [];
  failSendFor = new Set<string>();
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

  async send(sessionId: string, line: DaemonStdinLine): Promise<unknown> {
    if (this.failSendFor.has(sessionId)) {
      throw new Error(`no active session: ${sessionId}`);
    }
    const content = line.type === 'user_message' ? line.content : '';
    this.sent.push({ sessionId, content });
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

describe('bg-runtime send', () => {
  let client: FakeBgClient;

  beforeEach(() => {
    client = new FakeBgClient();
  });

  afterEach(() => {
    client.close();
  });

  it('sends a follow-up user message to a running session', async () => {
    await runBgSend(
      { sessionId: 'bg_live', message: 'also run the linter', cwd: '/tmp' },
      { ensureClient: async () => client },
    );
    expect(client.sent).toEqual([{ sessionId: 'bg_live', content: 'also run the linter' }]);
    expect(client.closed).toBe(true);
  });

  it('propagates the daemon error when the session is gone', async () => {
    client.failSendFor.add('bg_dead');
    await expect(
      runBgSend(
        { sessionId: 'bg_dead', message: 'hi', cwd: '/tmp' },
        { ensureClient: async () => client },
      ),
    ).rejects.toThrow('no active session: bg_dead');
  });
});

describe('bg-runtime attach final transcript', () => {
  let client: FakeBgClient;

  beforeEach(() => {
    client = new FakeBgClient();
  });

  afterEach(() => {
    client.close();
  });

  it('re-snapshots after the run ends so the transcript includes what happened', async () => {
    client.sessions.set('bg_run', {
      running: true,
      messages: [{ role: 'user', content: 'go' }],
    });
    const attachPromise = runBgAttach(
      { sessionId: 'bg_run', cwd: '/tmp' },
      { ensureClient: async () => client },
    );
    await new Promise((r) => setTimeout(r, 0));
    client.sessions.get('bg_run')?.messages.push({ role: 'assistant', content: 'all done' });
    client.complete('bg_run');
    const res = await attachPromise;
    expect(res.messages).toEqual([
      { role: 'user', content: 'go' },
      { role: 'assistant', content: 'all done' },
    ]);
  });
});
