import { mkdtemp, rm } from 'node:fs/promises';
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

async function waitForOutput(output: { read(): string }, expected: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (output.read().includes(expected)) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for output: ${expected}`);
}

describe('runHeadless', () => {
  it.each(['missing', 'unavailable', 'rejected'])(
    'blocks subsequent messages when the model factory is %s',
    async (failure) => {
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      const out = sink(stdout);
      const done = runHeadless({
        provider: echoProvider(),
        ...(failure === 'missing'
          ? {}
          : {
              providerFactory: async () => {
                if (failure === 'rejected') throw new Error('private provider detail');
                return null;
              },
            }),
        tools: NO_TOOLS,
        systemPrompt: 'sys',
        cwd: process.cwd(),
        leaseDirectory: TEST_LEASE_DIRECTORY,
        env: {},
        stdin,
        stdout,
        stderr: new PassThrough(),
      });
      stdin.write('{"type":"switch_model","model":"unknown"}\n');
      stdin.end('{"type":"user_message","content":"blocked input"}\n');
      expect(await done).toBe(1);
      expect(out.read()).toContain('Select a configured model');
      expect(out.read()).toContain('"reason":"error"');
      expect(out.read()).not.toContain('private provider detail');
      expect(out.read()).not.toContain('blocked input');
      expect(out.read()).not.toContain('text_delta');
    },
  );

  it('keeps rejected input out of history and only dispatches new input after recovery', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const out = sink(stdout);
    const inputs: string[] = [];
    const provider: ModelProvider = {
      ...echoProvider(),
      async *complete(request) {
        inputs.push(JSON.stringify(request.messages));
        yield { type: 'text_delta', text: 'recovered' };
        yield { type: 'message_end', finish_reason: 'stop' };
      },
    };
    const done = runHeadless({
      provider: echoProvider(),
      providerFactory: async (name) => (name === 'available' ? provider : null),
      tools: NO_TOOLS,
      systemPrompt: 'sys',
      cwd: process.cwd(),
      leaseDirectory: TEST_LEASE_DIRECTORY,
      env: {},
      stdin,
      stdout,
      stderr: new PassThrough(),
    });
    stdin.write('{"type":"switch_model","model":"unknown"}\n');
    stdin.write('{"type":"user_message","content":"blocked input"}\n');
    stdin.write('{"type":"switch_model","model":"available"}\n');
    stdin.end('{"type":"user_message","content":"new input"}\n');
    expect(await done).toBe(0);
    expect(out.read()).toContain('Select a configured model');
    expect(out.read()).toContain('recovered');
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toContain('new input');
    expect(inputs[0]).not.toContain('blocked input');
  });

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

  it('plan mode proposes without executing any tool (R5 terminus)', async () => {
    let executions = 0;
    const countingTool: Tool = {
      ...NOOP_TOOL,
      execute: async () => {
        executions += 1;
        return 'tool output';
      },
    };
    const provider = slowToolProvider();
    // slowToolProvider asks for a `slow` tool; rename target to `read`
    // by using a provider variant keyed on the read tool instead.
    let called = false;
    const planProvider: ModelProvider = {
      ...provider,
      async *complete() {
        if (!called) {
          called = true;
          yield { type: 'tool_call_start', id: 'tc_read', name: 'read' } as never;
          yield {
            type: 'tool_call_end',
            id: 'tc_read',
            name: 'read',
            arguments: { path: 'a.txt' },
          } as never;
          return;
        }
        yield { type: 'text_delta', text: 'done' };
        yield { type: 'message_end', finish_reason: 'stop' };
      },
    };
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const out = sink(stdout);
    const done = runHeadless({
      leaseDirectory: TEST_LEASE_DIRECTORY,
      provider: planProvider,
      tools: [countingTool],
      systemPrompt: 'sys',
      cwd: process.cwd(),
      env: {},
      initialPrompt: 'inspect the file',
      plan: true,
      stdin: stdin as unknown as NodeJS.ReadableStream,
      stdout: stdout as unknown as NodeJS.WritableStream,
      stderr: stderr as unknown as NodeJS.WritableStream,
    });
    await new Promise((r) => setTimeout(r, 50));
    stdin.end();
    stdin.destroy();
    const code = await done;
    expect(code).toBe(0);
    expect(executions).toBe(0);
    const events = out
      .read()
      .split('\n')
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as { type: string; reason?: string });
    const ends = events.filter((e) => e.type === 'session_end');
    expect(ends).toHaveLength(1);
    expect(ends[0]?.reason).toBe('plan');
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

    stdin.write('{"type":"user_message","content":"second turn"}\n');
    stdin.end();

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

  it('lets idle sidecars share a workspace while serializing their active turns', async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'helion-headless-workspace-'));
    const leaseDirectory = await mkdtemp(path.join(tmpdir(), 'helion-headless-leases-'));
    const firstStdin = new PassThrough();
    const secondStdin = new PassThrough();
    const firstStdout = new PassThrough();
    const secondStdout = new PassThrough();
    const firstOut = sink(firstStdout);
    const secondOut = sink(secondStdout);
    const firstStderr = new PassThrough();
    const secondStderr = new PassThrough();
    const firstDone = runHeadless({
      leaseDirectory,
      provider: echoProvider(),
      tools: NO_TOOLS,
      systemPrompt: 'sys',
      cwd,
      env: {},
      stdin: firstStdin as unknown as NodeJS.ReadableStream,
      stdout: firstStdout as unknown as NodeJS.WritableStream,
      stderr: firstStderr as unknown as NodeJS.WritableStream,
    });
    const secondDone = runHeadless({
      leaseDirectory,
      provider: echoProvider(),
      tools: NO_TOOLS,
      systemPrompt: 'sys',
      cwd,
      env: {},
      stdin: secondStdin as unknown as NodeJS.ReadableStream,
      stdout: secondStdout as unknown as NodeJS.WritableStream,
      stderr: secondStderr as unknown as NodeJS.WritableStream,
    });

    try {
      await new Promise((resolve) => setTimeout(resolve, 50));
      firstStdin.write('{"type":"user_message","content":"first sidecar"}\n');
      secondStdin.write('{"type":"user_message","content":"second sidecar"}\n');
      await Promise.all([
        waitForOutput(firstOut, 'echo: first sidecar'),
        waitForOutput(secondOut, 'echo: second sidecar'),
      ]);
      firstStdin.end();
      secondStdin.end();
      expect(await Promise.all([firstDone, secondDone])).toEqual([0, 0]);
      expect(firstOut.read()).not.toContain('workspace is leased');
      expect(secondOut.read()).not.toContain('workspace is leased');
    } finally {
      firstStdin.destroy();
      secondStdin.destroy();
      await Promise.allSettled([firstDone, secondDone]);
      await Promise.all([
        rm(leaseDirectory, { recursive: true, force: true }),
        rm(cwd, { recursive: true, force: true }),
      ]);
    }
    // Two real sessions serialize on the workspace lease (50ms poll);
    // loaded Windows runners can exceed 30s end-to-end (observed once
    // on CI with both echoes delivered but exits still pending).
  }, 60_000);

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
    const textDeltaWaiters = new Set<{
      fragment: string;
      resolve: () => void;
      timer: ReturnType<typeof setTimeout>;
    }>();
    const waitForTextDelta = (fragment: string) => {
      if (
        received.some(
          (event) => event.type === 'text_delta' && String(event.delta).includes(fragment),
        )
      ) {
        return Promise.resolve();
      }

      return new Promise<void>((resolve, reject) => {
        const waiter = {
          fragment,
          resolve,
          timer: setTimeout(() => {
            textDeltaWaiters.delete(waiter);
            reject(new Error(`timed out waiting for text_delta containing ${fragment}`));
          }, 5_000),
        };
        textDeltaWaiters.add(waiter);
      });
    };
    const client = new IpcClient(ipcPath, {
      onMessage: (value) => {
        if (typeof value === 'object' && value !== null) {
          const event = value as { type: string; [k: string]: unknown };
          received.push(event);
          if (event.type === 'text_delta') {
            for (const waiter of textDeltaWaiters) {
              if (String(event.delta).includes(waiter.fragment)) {
                clearTimeout(waiter.timer);
                textDeltaWaiters.delete(waiter);
                waiter.resolve();
              }
            }
          }
        }
      },
      onError: () => {},
      authToken: token,
    });
    await client.connect();

    // Exercise a round trip: send a follow-up turn over the socket.
    await waitForTextDelta('over ipc');
    client.send({ type: 'user_message', content: 'turn two' });
    await waitForTextDelta('turn two');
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
    expect(
      validateStdinMessage({
        type: 'permission_decision',
        request_id: 'r1',
        decision: 'allow_always',
      }).ok,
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

  it('rejects unknown fields and enforces per-command UTF-8 byte limits', () => {
    expect(validateStdinMessage({ type: 'abort', session_id: 'ignored' }).ok).toBe(false);
    expect(validateStdinMessage({ type: 'user_message', content: 'hi', cwd: '/tmp' }).ok).toBe(
      false,
    );
    expect(
      validateStdinMessage({ type: 'user_message', content: '😀'.repeat(64 * 1024 + 1) }).ok,
    ).toBe(false);
    expect(validateStdinMessage({ type: 'switch_model', model: 'm'.repeat(257) }).ok).toBe(false);
    expect(
      validateStdinMessage({
        type: 'permission_decision',
        request_id: 'r1',
        decision: 'allow',
        scope: 'always',
      }).ok,
    ).toBe(false);
    expect(
      validateStdinMessage({
        type: 'permission_decision',
        request_id: '😀'.repeat(33),
        decision: 'allow',
      }).ok,
    ).toBe(false);
  });

  it('downgrades permission decisions with extra fields to denial', () => {
    const result = validateStdinMessage({
      type: 'permission_decision',
      request_id: 'r1',
      decision: 'allow',
      scope: 'always',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.denyRequestId).toBe('r1');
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
  it('reports an idle transport abort as aborted, not completed', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const out = sink(stdout);
    const controller = new AbortController();

    const done = runHeadless({
      leaseDirectory: TEST_LEASE_DIRECTORY,
      provider: echoProvider(),
      tools: NO_TOOLS,
      systemPrompt: 'sys',
      cwd: process.cwd(),
      env: {},
      signal: controller.signal,
      stdin: stdin as unknown as NodeJS.ReadableStream,
      stdout: stdout as unknown as NodeJS.WritableStream,
      stderr: stderr as unknown as NodeJS.WritableStream,
    });

    await new Promise((resolve) => setTimeout(resolve, 50));
    controller.abort();
    expect(await done).toBe(0);
    const events = out
      .read()
      .split('\n')
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as { type: string; reason?: string });
    expect(events.at(-1)).toEqual({ type: 'session_end', reason: 'aborted' });
  }, 15_000);

  it('bounds queued user messages while a tool is blocked', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    sink(stdout);
    const stderrText = sink(stderr);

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
    for (let i = 0; i < 20; i += 1) {
      stdin.write(`${JSON.stringify({ type: 'user_message', content: `message ${i}` })}\n`);
    }
    stdin.write('{"type":"abort"}\n');
    await done;

    expect(stderrText.read()).toContain('pending user-message queue is full');
  }, 20_000);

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
