import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AgentEvent,
  CompletionChunk,
  CompletionRequest,
  Message,
  ModelProvider,
  ProviderId,
  Tool,
} from '@helion/agent-core';
import { DaemonClient, HelionDaemon } from '@helion/daemon';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

type Script = {
  text?: string;
  toolCalls?: Array<{ id: string; name: string; arguments: unknown }>;
  gate?: Promise<void>;
};

class FakeProvider implements ModelProvider {
  readonly id: ProviderId = 'custom';
  readonly model = 'fake/test';
  readonly capabilities = {
    toolCalling: 'native' as const,
    streaming: 'sse' as const,
    maxContextTokens: 200_000,
    supportsImages: false,
    supportsPromptCache: false,
  };
  callCount = 0;
  scripts: Script[];

  constructor(scripts: Script[]) {
    this.scripts = scripts;
  }

  async *complete(_req: CompletionRequest): AsyncIterable<CompletionChunk> {
    const script = this.scripts[this.callCount];
    this.callCount += 1;
    yield { type: 'message_start' };
    if (script?.gate) await script.gate;
    if (script?.text) yield { type: 'text_delta', text: script.text };
    for (const tc of script?.toolCalls ?? []) {
      yield { type: 'tool_call_start', id: tc.id, name: tc.name };
      yield { type: 'tool_call_delta', id: tc.id, arguments_delta: '' };
      yield { type: 'tool_call_end', id: tc.id, name: tc.name, arguments: tc.arguments };
    }
    yield {
      type: 'message_end',
      finish_reason: script?.toolCalls?.length ? 'tool_use' : 'stop',
    };
  }

  estimateTokens(_text: string): number {
    return 0;
  }

  async countTokens(_text: string): Promise<number> {
    return 0;
  }
}

const readTool: Tool = {
  name: 'read',
  description: 'Read a file',
  parameters: { type: 'object', properties: { path: { type: 'string' } } },
  execute: async () => 'file content',
};

type Sink = {
  events: AgentEvent[];
  count: (type: string) => number;
  waitFor: (predicate: (ev: AgentEvent) => boolean, timeoutMs?: number) => Promise<AgentEvent>;
};

function makeSink(): { sink: Sink; handler: (ev: AgentEvent) => void } {
  const events: AgentEvent[] = [];
  const waiters: Array<{
    pred: (ev: AgentEvent) => boolean;
    resolve: (ev: AgentEvent) => void;
    timer: NodeJS.Timeout;
  }> = [];

  const handler = (_sid: string, ev: AgentEvent): void => {
    events.push(ev);
    for (let i = 0; i < waiters.length; i++) {
      const waiter = waiters[i];
      if (waiter?.pred(ev)) {
        waiters.splice(i, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(ev);
        i -= 1;
      }
    }
  };

  const waitFor = (pred: (ev: AgentEvent) => boolean, timeoutMs = 4_000): Promise<AgentEvent> => {
    const existing = events.find(pred);
    if (existing) return Promise.resolve(existing);
    return new Promise<AgentEvent>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.findIndex((w) => w.pred === pred);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(new Error(`timeout waiting for event; got ${events.map((e) => e.type).join(',')}`));
      }, timeoutMs);
      waiters.push({ pred, resolve, timer });
    });
  };

  return {
    sink: {
      events,
      count: (type: string) => events.filter((e) => e.type === type).length,
      waitFor,
    },
    handler,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('HelionDaemon — protocol', () => {
  let tmpDir: string;
  let daemon: HelionDaemon;
  let port: number;
  let provider: FakeProvider;
  let tools: Tool[];

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-daemon-'));
    provider = new FakeProvider([{ text: 'hello world' }]);
    tools = [readTool];
    daemon = new HelionDaemon({
      dataDir: tmpDir,
      sessionDirFor: () => path.join(tmpDir, 'sessions'),
      provider,
      tools,
      systemPrompt: 'be brief',
      env: {},
    });
    port = await daemon.listen();
  });

  afterEach(async () => {
    await daemon.close();
    await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  async function connectClient(): Promise<DaemonClient> {
    const client = new DaemonClient({ port, token: daemon.token });
    await client.connect();
    return client;
  }

  it('rejects requests without the auth token', async () => {
    const raw = await new Promise<string>((resolve, reject) => {
      const { connect } = require('node:net') as typeof import('node:net');
      const sock = connect({ port });
      sock.setEncoding('utf8');
      let out = '';
      sock.once('connect', () => sock.write(`${JSON.stringify({ id: 'x', method: 'ping' })}\n`));
      sock.on('data', (d: string) => {
        out += d;
        sock.destroy();
      });
      sock.on('close', () => resolve(out));
      sock.on('error', reject);
    });
    expect(raw).toContain('unauthorized');
  });

  it('rejects invalid session ids', async () => {
    const client = await connectClient();
    await expect(client.start('../../etc/passwd', '/tmp', [])).rejects.toThrow(
      'invalid session_id',
    );
    client.close();
  });

  it('rejects relative cwd values', async () => {
    const client = await connectClient();
    await expect(client.start('sess_ok', 'relative/path', [])).rejects.toThrow('invalid cwd');
    client.close();
  });

  it('does not let a session id move to another canonical workspace', async () => {
    const client = await connectClient();
    const otherWorkspace = path.join(tmpDir, 'other-workspace');
    await fsp.mkdir(otherWorkspace);
    await client.start('sess_scoped', tmpDir, []);
    await expect(client.start('sess_scoped', otherWorkspace, [])).rejects.toThrow(
      'already bound to a different workspace',
    );
    client.close();
  });

  it('answers ping and lists active sessions', async () => {
    const client = await connectClient();
    const pong = await client.ping();
    expect(pong).toMatchObject({ pong: true });
    const list = (await client.list()) as { sessions: Array<{ session_id: string }> };
    expect(list.sessions).toEqual([]);
    client.close();
  });

  it('streams agent events for a started session', async () => {
    const client = await connectClient();
    const { sink, handler } = makeSink();
    client.onEvent(handler);
    await client.subscribe('sess_1');
    await client.start('sess_1', tmpDir, [{ role: 'user', content: 'hi' }]);

    await sink.waitFor((e) => e.type === 'session_end');
    expect(sink.count('session_start')).toBe(1);
    const delta = sink.events.find((e) => e.type === 'text_delta') as { delta: string } | undefined;
    expect(delta?.delta).toBe('hello world');
    client.close();
  });

  it('ends a failed run exactly once (IMP-024)', async () => {
    // A provider that fails mid-stream: the run fails, and the consumer
    // must still be told that it ended — once.
    const gate = new Promise<void>((_resolve, reject) => {
      setTimeout(() => reject(new Error('provider exploded')), 20);
    });
    // The run may be abandoned before the rejection is observed; that must
    // not be an unhandled rejection.
    gate.catch(() => {});
    provider.scripts = [{ gate }];
    const client = await connectClient();
    const { sink, handler } = makeSink();
    client.onEvent(handler);
    await client.subscribe('sess_1');
    await client.start('sess_1', tmpDir, [{ role: 'user', content: 'hi' }]);

    await sink.waitFor((e) => e.type === 'session_end');
    // Give a second terminal event a chance to arrive.
    await new Promise((r) => setTimeout(r, 150));
    expect(sink.count('session_end')).toBe(1);
    client.close();
  });

  it('supports multiple turns on one session', async () => {
    provider.scripts.push({ text: 'second answer' });
    const client = await connectClient();
    const { sink, handler } = makeSink();
    client.onEvent(handler);
    await client.start('sess_1', tmpDir, [{ role: 'user', content: 'first question' }]);
    await sink.waitFor((e) => e.type === 'session_end');

    await client.send('sess_1', { type: 'user_message', content: 'second question' });
    await sink.waitFor(
      (e) => e.type === 'text_delta' && (e as { delta: string }).delta === 'second answer',
    );
    await sink.waitFor((e) => e.type === 'session_end');
    expect(sink.count('session_start')).toBe(2);
    client.close();
  });

  it('routes permission decisions from the client to the running tool call', async () => {
    provider.scripts = [
      { toolCalls: [{ id: 'tc_1', name: 'read', arguments: { path: 'a.txt' } }] },
      { text: 'done' },
    ];
    const client = await connectClient();
    const { sink, handler } = makeSink();
    client.onEvent(handler);
    await client.start('sess_1', tmpDir, [{ role: 'user', content: 'read a file' }]);

    const perm = await sink.waitFor((e) => e.type === 'permission_required');
    const requestId = (perm as { requestId: string }).requestId;
    await client.send('sess_1', {
      type: 'permission_decision',
      request_id: requestId,
      decision: 'allow',
    });
    await sink.waitFor((e) => e.type === 'tool_result' && e.name === 'read');
    await sink.waitFor((e) => e.type === 'session_end');

    const result = sink.events.find((e) => e.type === 'tool_result') as
      | { output: string }
      | undefined;
    expect(result?.output).toBe('file content');
    client.close();
  });

  it('keeps a session alive across a client disconnect', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    provider.scripts = [{ text: 'first answer' }, { text: 'second answer', gate }];

    const clientA = await connectClient();
    const { sink: sinkA, handler: handlerA } = makeSink();
    clientA.onEvent(handlerA);
    await clientA.start('sess_1', tmpDir, [{ role: 'user', content: 'first question' }]);
    await sinkA.waitFor((e) => e.type === 'session_end');

    await clientA.send('sess_1', { type: 'user_message', content: 'second question' });
    await sleep(50);
    clientA.close();

    const clientB = await connectClient();
    const { sink: sinkB, handler: handlerB } = makeSink();
    clientB.onEvent(handlerB);
    const sub = (await clientB.subscribe('sess_1')) as { running: boolean };
    expect(sub.running).toBe(true);
    const snap = (await clientB.snapshot('sess_1')) as { messages: Message[]; running: boolean };
    expect(snap.running).toBe(true);
    expect(snap.messages.some((m) => m.content === 'first answer')).toBe(true);

    release?.();
    await sinkB.waitFor(
      (e) => e.type === 'text_delta' && (e as { delta: string }).delta === 'second answer',
    );
    await sinkB.waitFor((e) => e.type === 'session_end');
    clientB.close();
  });

  it('aborts a run that is waiting on a slow tool', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    provider.scripts = [
      { toolCalls: [{ id: 'tc_1', name: 'slow', arguments: {} }] },
      { text: 'never' },
    ];
    tools.push({
      name: 'slow',
      description: 's',
      parameters: { type: 'object', properties: {} },
      execute: async () => {
        await gate;
        return 'ok';
      },
    });

    const client = await connectClient();
    const { sink, handler } = makeSink();
    client.onEvent(handler);
    await client.start('sess_1', tmpDir, [{ role: 'user', content: 'go' }]);

    const perm = await sink.waitFor((e) => e.type === 'permission_required');
    await client.send('sess_1', {
      type: 'permission_decision',
      request_id: (perm as { requestId: string }).requestId,
      decision: 'allow',
    });
    await sink.waitFor((e) => e.type === 'tool_call_start');
    await sleep(50);

    await client.abort('sess_1');
    release?.();
    const end = await sink.waitFor((e) => e.type === 'session_end');
    expect((end as { reason: string }).reason).toBe('aborted');
    client.close();
  });
});
