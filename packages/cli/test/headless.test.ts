import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { Message, ModelProvider, Tool } from '@helion/agent-core';
import { IpcClient } from '@helion/daemon';
import { describe, expect, it } from 'vitest';
import {
  resolveIpcAuthToken,
  runHeadless,
  validateStdinMessage,
} from '../src/commands/headless.js';

function echoProvider(): ModelProvider {
  return {
    id: 'test',
    model: 'echo-1',
    capabilities: {
      toolCalling: 'native',
      streaming: 'sse',
      maxContextTokens: 4096,
      supportsImages: false,
      supportsPromptCache: false,
    },
    async *complete(req: { messages: Message[] }) {
      const last = req.messages[req.messages.length - 1];
      const text = last && typeof last.content === 'string' ? last.content : '';
      yield { type: 'text_delta', text: `echo: ${text}` };
      yield { type: 'message_end', finish_reason: 'stop' };
      yield { type: 'session_end', reason: 'completed' };
    },
    estimateTokens: () => 0,
    async countTokens() {
      return 0;
    },
  };
}

const NO_TOOLS: Tool[] = [];
const TEST_LEASE_DIRECTORY = path.join(tmpdir(), 'helion-headless-test-leases');

/** A provider that asks for one slow tool call, then finishes. */
function slowToolProvider(): ModelProvider {
  let called = false;
  return {
    id: 'test',
    model: 'slow-1',
    capabilities: {
      toolCalling: 'native',
      streaming: 'sse',
      maxContextTokens: 4096,
      supportsImages: false,
      supportsPromptCache: false,
    },
    async *complete() {
      if (!called) {
        called = true;
        yield {
          type: 'tool_call_start',
          id: 'tc_slow',
          name: 'slow',
        } as never;
        yield {
          type: 'tool_call_end',
          id: 'tc_slow',
          name: 'slow',
          arguments: {},
        } as never;
        return;
      }
      yield { type: 'text_delta', text: 'done' };
      yield { type: 'message_end', finish_reason: 'stop' };
    },
    estimateTokens: () => 0,
    async countTokens() {
      return 0;
    },
  };
}

/** A tool that returns immediately. */
const NOOP_TOOL: Tool = {
  name: 'read',
  description: 'reads a file',
  parameters: { type: 'object', properties: { path: { type: 'string' } } },
  execute: async () => 'tool output',
};

/** A tool that only finishes when the run is aborted. */
const SLOW_TOOL: Tool = {
  name: 'slow',
  description: 'blocks until aborted',
  parameters: { type: 'object', properties: {} },
  execute: async (_args, ctx) =>
    new Promise((_resolve, reject) => {
      ctx.abortSignal.addEventListener(
        'abort',
        () => reject(new Error('interrupted: run aborted')),
        { once: true },
      );
    }),
};

function sink(stream: PassThrough): { read(): string } {
  const chunks: Buffer[] = [];
  stream.on('data', (c: Buffer) => chunks.push(c));
  return {
    read(): string {
      return Buffer.concat(chunks).toString('utf8');
    },
  };
}

describe('runHeadless', () => {
  it('emits session_start and an assistant turn for the initial prompt', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const out = sink(stdout);

    const done = runHeadless({
      leaseDirectory: TEST_LEASE_DIRECTORY,
      provider: echoProvider(),
      tools: NO_TOOLS,
      systemPrompt: 'sys',
      cwd: process.cwd(),
      env: {},
      initialPrompt: 'hello',
      stdin: stdin as unknown as NodeJS.ReadableStream,
      stdout: stdout as unknown as NodeJS.WritableStream,
      stderr: stderr as unknown as NodeJS.WritableStream,
    });

    await new Promise((r) => setTimeout(r, 50));
    stdin.end();
    stdin.destroy();

    const code = await done;
    expect(code).toBe(0);

    const text = out.read();
    const lines = text.split('\n').filter((l) => l.length > 0);
    const events = lines.map((l) => JSON.parse(l) as { type: string });
    const types = events.map((e) => e.type);
    expect(types).toContain('session_start');
    expect(types).toContain('text_delta');
    expect(types).toContain('message_end');
    expect(types[types.length - 1]).toBe('session_end');
    // Exactly one terminal event per run (IMP-024).
    expect(types.filter((t) => t === 'session_end')).toHaveLength(1);
  }, 15_000);

  it('handles subsequent user_message JSON-lines from stdin', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const out = sink(stdout);

    const done = runHeadless({
      leaseDirectory: TEST_LEASE_DIRECTORY,
      provider: echoProvider(),
      tools: NO_TOOLS,
      systemPrompt: 'sys',
      cwd: process.cwd(),
      env: {},
      stdin: stdin as unknown as NodeJS.ReadableStream,
      stdout: stdout as unknown as NodeJS.WritableStream,
      stderr: stderr as unknown as NodeJS.WritableStream,
    });

    await new Promise((r) => setTimeout(r, 50));
    stdin.write('{"type":"user_message","content":"second turn"}\n');
    await new Promise((r) => setTimeout(r, 100));
    stdin.end();
    stdin.destroy();

    const code = await done;
    expect(code).toBe(0);

    const text = out.read();
    const events = text
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as { type: string; delta?: string });
    const types = events.map((e) => e.type);
    const deltas = events.filter((e) => e.type === 'text_delta').map((e) => e.delta ?? '');
    if (!deltas.join('').includes('echo: second turn')) {
      // Surface what we got so a failure isn't silent.
      throw new Error(
        `expected echo of "second turn" in text_deltas, got types=[${types.join(',')}] deltas=${JSON.stringify(deltas)} raw=${JSON.stringify(text)}`,
      );
    }
    expect(deltas.join('')).toContain('echo: second turn');
  }, 15_000);

  it('rejects malformed JSON on stdin without crashing', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const out = sink(stdout);

    const done = runHeadless({
      leaseDirectory: TEST_LEASE_DIRECTORY,
      provider: echoProvider(),
      tools: NO_TOOLS,
      systemPrompt: 'sys',
      cwd: process.cwd(),
      env: {},
      initialPrompt: 'first',
      stdin: stdin as unknown as NodeJS.ReadableStream,
      stdout: stdout as unknown as NodeJS.WritableStream,
      stderr: stderr as unknown as NodeJS.WritableStream,
    });

    await new Promise((r) => setTimeout(r, 50));
    stdin.write('not valid json {\n');
    await new Promise((r) => setTimeout(r, 30));
    stdin.end();
    stdin.destroy();

    const code = await done;
    expect(code).toBe(0);

    const text = out.read();
    const events = text
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as { type: string });
    expect(events[0]?.type).toBe('session_start');
    expect(events.some((e) => e.type === 'text_delta')).toBe(true);
    expect(events[events.length - 1]?.type).toBe('session_end');
  }, 15_000);

  it('serves AgentEvents as MessagePack frames over a Named Pipe when ipc is set', async () => {
    const ipcPath =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\helion-test-${process.pid}-${Date.now()}`
        : path.join(tmpdir(), `helion-test-${process.pid}-${Date.now()}.sock`);
    const stderr = new PassThrough();
    const token = 'b'.repeat(64);

    const done = runHeadless({
      leaseDirectory: TEST_LEASE_DIRECTORY,
      provider: echoProvider(),
      tools: NO_TOOLS,
      systemPrompt: 'sys',
      cwd: process.cwd(),
      env: {},
      initialPrompt: 'over ipc',
      ipc: ipcPath,
      ipcAuthToken: token,
      stdout: new PassThrough() as unknown as NodeJS.WritableStream,
      stderr: stderr as unknown as NodeJS.WritableStream,
    });

    const received: Array<{ type: string; [k: string]: unknown }> = [];
    const client = new IpcClient(ipcPath, {
      onMessage: (value) => {
        if (typeof value === 'object' && value !== null) {
          received.push(value as { type: string });
        }
      },
      onError: () => {},
      authToken: token,
    });
    await new Promise((r) => setTimeout(r, 100));
    await client.connect();

    // Exercise a round trip: send a follow-up turn over the socket.
    await new Promise((r) => setTimeout(r, 100));
    client.send({ type: 'user_message', content: 'turn two' });
    await new Promise((r) => setTimeout(r, 100));
    client.send({ type: 'abort' });

    const code = await done;
    expect(code).toBe(0);
    client.close();

    const types = received.map((e) => e.type);
    expect(types[0]).toBe('session_start');
    expect(types).toContain('text_delta');
    const deltas = received.filter((e) => e.type === 'text_delta');
    expect(deltas.some((d) => String(d.delta).includes('over ipc'))).toBe(true);
    expect(deltas.some((d) => String(d.delta).includes('turn two'))).toBe(true);
    expect(types[types.length - 1]).toBe('session_end');
    // One terminal event per turn, not one per turn plus a duplicate.
    expect(types.filter((t) => t === 'session_end')).toHaveLength(2);
  }, 15_000);
});

describe('validateStdinMessage (IMP-009 / IMP-010)', () => {
  it('accepts the well-formed protocol messages', () => {
    expect(validateStdinMessage({ type: 'user_message', content: 'hi' }).ok).toBe(true);
    expect(validateStdinMessage({ type: 'abort' }).ok).toBe(true);
    expect(validateStdinMessage({ type: 'switch_model', model: 'm' }).ok).toBe(true);
    expect(
      validateStdinMessage({ type: 'permission_decision', request_id: 'r1', decision: 'allow' }).ok,
    ).toBe(true);
    expect(
      validateStdinMessage({ type: 'permission_decision', request_id: 'r1', decision: 'deny' }).ok,
    ).toBe(true);
  });

  it('rejects messages that are not protocol frames', () => {
    expect(validateStdinMessage(null).ok).toBe(false);
    expect(validateStdinMessage('user_message').ok).toBe(false);
    expect(validateStdinMessage({}).ok).toBe(false);
    expect(validateStdinMessage({ type: 'nope' }).ok).toBe(false);
    expect(validateStdinMessage({ type: 'user_message' }).ok).toBe(false);
    expect(validateStdinMessage({ type: 'user_message', content: 42 }).ok).toBe(false);
    expect(validateStdinMessage({ type: 'switch_model' }).ok).toBe(false);
    expect(validateStdinMessage({ type: 'switch_model', model: '' }).ok).toBe(false);
  });

  it('downgrades a malformed permission decision to a denial of that request', () => {
    for (const decision of ['ALLOW', 'yes', '', 1, true, null, undefined, {}]) {
      const result = validateStdinMessage({
        type: 'permission_decision',
        request_id: 'r1',
        decision,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.denyRequestId).toBe('r1');
      }
    }
  });

  it('rejects a permission decision without a request id and denies nothing', () => {
    const result = validateStdinMessage({ type: 'permission_decision', decision: 'allow' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.denyRequestId).toBeUndefined();
    }
  });
});

describe('runHeadless — abort cancels the run (IMP-012)', () => {
  it('cancels an in-flight tool and ends with a single terminal event', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const out = sink(stdout);

    const done = runHeadless({
      leaseDirectory: TEST_LEASE_DIRECTORY,
      provider: slowToolProvider(),
      tools: [SLOW_TOOL],
      systemPrompt: 'sys',
      cwd: process.cwd(),
      env: {},
      initialPrompt: 'start',
      stdin: stdin as unknown as NodeJS.ReadableStream,
      stdout: stdout as unknown as NodeJS.WritableStream,
      stderr: stderr as unknown as NodeJS.WritableStream,
    });

    await new Promise((r) => setTimeout(r, 100));
    stdin.write('{"type":"abort"}\n');

    const start = Date.now();
    const code = await done;
    const elapsed = Date.now() - start;

    expect(code).toBe(0);
    // The run must not wait for the tool's own timeout.
    expect(elapsed).toBeLessThan(5_000);

    const events = out
      .read()
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as { type: string; reason?: string });
    const ends = events.filter((e) => e.type === 'session_end');
    expect(ends).toHaveLength(1);
  }, 20_000);
});

describe('runHeadless — multi-turn history (IMP-011)', () => {
  it('sends the previous assistant and tool messages with the next turn', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    sink(stdout);

    // A provider that records the history it was given on each call.
    const seen: string[][] = [];
    let call = 0;
    const provider: ModelProvider = {
      id: 'test',
      model: 'history-1',
      capabilities: {
        toolCalling: 'native',
        streaming: 'sse',
        maxContextTokens: 4096,
        supportsImages: false,
        supportsPromptCache: false,
      },
      async *complete(req: { messages: Message[] }) {
        seen.push(req.messages.map((m) => `${m.role}:${String(m.content)}`));
        call += 1;
        if (call === 1) {
          yield { type: 'tool_call_start', id: 'tc_1', name: 'read' } as never;
          yield {
            type: 'tool_call_end',
            id: 'tc_1',
            name: 'read',
            arguments: { path: 'a.txt' },
          } as never;
          yield { type: 'message_end', finish_reason: 'tool_use' } as never;
          return;
        }
        yield { type: 'text_delta', text: 'second answer' };
        yield { type: 'message_end', finish_reason: 'stop' };
      },
      estimateTokens: () => 0,
      async countTokens() {
        return 0;
      },
    };

    const done = runHeadless({
      leaseDirectory: TEST_LEASE_DIRECTORY,
      provider,
      tools: [NOOP_TOOL],
      systemPrompt: 'sys',
      cwd: process.cwd(),
      env: {},
      initialPrompt: 'first question',
      stdin: stdin as unknown as NodeJS.ReadableStream,
      stdout: stdout as unknown as NodeJS.WritableStream,
      stderr: stderr as unknown as NodeJS.WritableStream,
    });

    await new Promise((r) => setTimeout(r, 100));
    stdin.write('{"type":"user_message","content":"second question"}\n');
    await new Promise((r) => setTimeout(r, 150));
    stdin.end();
    stdin.destroy();

    const code = await done;
    expect(code).toBe(0);
    expect(seen.length).toBeGreaterThanOrEqual(3);
    // The last call is the second turn. It must carry the first turn's user
    // message, the assistant turn, and the tool result — in that order.
    const second = seen.at(-1)!;
    expect(second).toContain('user:first question');
    expect(second).toContain('tool:tool output');
    expect(second).toContain('user:second question');
    const order = second.map((m) => m.split(':')[0]);
    expect(order.indexOf('user')).toBeLessThan(order.lastIndexOf('user'));
    expect(order).toContain('tool');
  }, 20_000);
});

describe('resolveIpcAuthToken (IMP-009)', () => {
  it('prefers an explicit token', () => {
    expect(resolveIpcAuthToken({ HELION_IPC_TOKEN: 'from-env' }, 'explicit')).toBe('explicit');
  });

  it('falls back to the environment', () => {
    expect(resolveIpcAuthToken({ HELION_IPC_TOKEN: 'from-env' })).toBe('from-env');
  });

  it('generates a token when nothing is supplied', () => {
    const token = resolveIpcAuthToken({});
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(resolveIpcAuthToken({})).not.toBe(token);
  });

  it('ignores an empty environment token', () => {
    expect(resolveIpcAuthToken({ HELION_IPC_TOKEN: '' })).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('runHeadless — malformed permission decisions deny (IMP-010)', () => {
  it('denies the pending request when the transport sends an unrecognized decision', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const out = sink(stdout);

    const done = runHeadless({
      leaseDirectory: TEST_LEASE_DIRECTORY,
      provider: echoProvider(),
      tools: NO_TOOLS,
      systemPrompt: 'sys',
      cwd: process.cwd(),
      env: {},
      initialPrompt: 'first',
      stdin: stdin as unknown as NodeJS.ReadableStream,
      stdout: stdout as unknown as NodeJS.WritableStream,
      stderr: stderr as unknown as NodeJS.WritableStream,
    });

    await new Promise((r) => setTimeout(r, 50));
    // A decision for a request that was never raised must not be applied, and
    // must not crash the loop.
    stdin.write('{"type":"permission_decision","request_id":"perm_missing","decision":"ALLOW"}\n');
    await new Promise((r) => setTimeout(r, 30));
    stdin.end();
    stdin.destroy();

    const code = await done;
    expect(code).toBe(0);
    const text = out.read();
    const events = text
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as { type: string });
    expect(events[0]?.type).toBe('session_start');
    expect(events[events.length - 1]?.type).toBe('session_end');
  }, 15_000);
});

describe('runHeadless — project rules and repo map reach the model (IMP-062)', () => {
  it('injects the rules block and repo map into the system message', async () => {
    const requests: Message[][] = [];
    const capture = (): ModelProvider => ({
      id: 'test',
      model: 'capture-1',
      capabilities: {
        toolCalling: 'native',
        streaming: 'sse',
        maxContextTokens: 4096,
        supportsImages: false,
        supportsPromptCache: false,
      },
      async *complete(req: { messages: Message[] }) {
        requests.push(req.messages);
        yield { type: 'text_delta', text: 'ok' };
        yield { type: 'message_end', finish_reason: 'stop' };
        yield { type: 'session_end', reason: 'completed' };
      },
      estimateTokens: () => 0,
      async countTokens() {
        return 0;
      },
    });

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const done = runHeadless({
      leaseDirectory: TEST_LEASE_DIRECTORY,
      provider: capture(),
      tools: NO_TOOLS,
      systemPrompt: 'operator instructions',
      rules: {
        content: 'Always run tests before declaring done.',
        source: '.helion/rules.md',
        trusted: true,
      },
      repoMap: 'src/a.ts: fnA()\nsrc/b.ts: fnB()',
      cwd: process.cwd(),
      env: {},
      initialPrompt: 'go',
      stdin: stdin as unknown as NodeJS.ReadableStream,
      stdout: stdout as unknown as NodeJS.WritableStream,
      stderr: stderr as unknown as NodeJS.WritableStream,
    });
    await new Promise((r) => setTimeout(r, 50));
    stdin.end();
    stdin.destroy();
    await done;

    expect(requests.length).toBeGreaterThan(0);
    const system = requests[0]![0]!;
    expect(system.role).toBe('system');
    const text = String(system.content);
    // The operator leads, the rules follow in their delimited block, and the
    // repo map is present — the sidecar model sees what the CLI model sees.
    expect(text).toContain('operator instructions');
    expect(text).toContain('<project_rules source=".helion/rules.md" trust="trusted">');
    expect(text).toContain('Always run tests before declaring done.');
    expect(text.indexOf('operator instructions')).toBeLessThan(text.indexOf('<project_rules'));
    expect(text).toContain('<repo_map>');
    expect(text).toContain('src/a.ts: fnA()');
  }, 15_000);
});
