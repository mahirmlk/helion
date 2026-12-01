import { randomBytes, timingSafeEqual } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { type Server, type Socket, createServer } from 'node:net';
import path from 'node:path';
import type { Message, ModelProvider, Tool } from '@helion/agent-core';
import type { FileStore } from '@helion/fs';
import {
  type DaemonRequest,
  type DaemonResponse,
  LineDecoder,
  asMessages,
  asStdinLine,
  asStringParams,
  encodeLine,
  messageOf,
  parseDaemonRequest,
} from './protocol.js';
import { SessionRunner } from './session-runner.js';

const MAX_DAEMON_CLIENTS = 32;
const MAX_DAEMON_CLIENT_BUFFER_BYTES = 16 * 1024 * 1024;

export type DaemonOptions = {
  host?: string;
  port?: number;
  dataDir: string;
  sessionDirFor: (cwd: string) => string;
  provider: ModelProvider;
  tools: Tool[];
  systemPrompt: string;
  env?: Readonly<Record<string, string>>;
  /** The FileStore the built-in tools capture; sessions journal through it. */
  fileStore?: FileStore;
  /** Optional fixed auth token. When omitted, a random one is generated per instance. */
  authToken?: string;
};

export type SessionSnapshot = {
  messages: Message[];
  running: boolean;
};

/**
 * The persistent daemon. Owns the `SessionRunner`s (one per active session),
 * accepts JSON-lines RPC over TCP on 127.0.0.1, and fans session events out to
 * every subscribed socket. Runners outlive individual clients.
 */
export class HelionDaemon {
  private server: Server | null = null;
  private readonly runners = new Map<string, SessionRunner>();
  private readonly subscriptions = new Map<string, Set<Socket>>();
  private readonly sockets = new Set<Socket>();
  private boundPort = 0;
  private authToken: string;

  constructor(private readonly opts: DaemonOptions) {
    this.authToken = opts.authToken ?? randomBytes(32).toString('hex');
  }

  get port(): number {
    return this.boundPort;
  }

  get token(): string {
    return this.authToken;
  }

  async listen(): Promise<number> {
    const server = createServer((socket) => this.handleSocket(socket));
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.opts.port ?? 0, this.opts.host ?? '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    if (addr && typeof addr === 'object') {
      this.boundPort = addr.port;
      return addr.port;
    }
    throw new Error('could not determine daemon port');
  }

  async close(): Promise<void> {
    for (const runner of [...this.runners.values()]) {
      await runner.stop();
    }
    this.runners.clear();
    for (const socket of [...this.sockets]) socket.destroy();
    await new Promise<void>((resolve) => {
      if (!this.server) {
        resolve();
        return;
      }
      this.server.close(() => resolve());
    });
    this.server = null;
  }

  private handleSocket(socket: Socket): void {
    if (this.sockets.size >= MAX_DAEMON_CLIENTS) {
      socket.destroy();
      return;
    }
    this.sockets.add(socket);
    socket.setEncoding('utf8');
    const decoder = new LineDecoder();
    socket.on('data', (chunk: string) => {
      try {
        for (const line of decoder.push(chunk)) this.handleLine(socket, line);
      } catch {
        socket.destroy();
      }
    });
    socket.on('close', () => {
      this.sockets.delete(socket);
      for (const subs of this.subscriptions.values()) subs.delete(socket);
    });
    socket.on('error', () => {
      // ignore; the close handler cleans up
    });
  }

  private handleLine(socket: Socket, line: string): void {
    let raw: unknown;
    try {
      raw = JSON.parse(line) as unknown;
    } catch {
      this.reply(socket, {
        type: 'error',
        id: '0',
        error: { message: 'invalid json', code: 'bad_request' },
      });
      return;
    }
    const token =
      typeof raw === 'object' && raw !== null && !Array.isArray(raw)
        ? Reflect.get(raw, 'token')
        : undefined;
    if (!tokenMatches(token, this.authToken)) {
      const id =
        typeof raw === 'object' && raw !== null && !Array.isArray(raw)
          ? Reflect.get(raw, 'id')
          : undefined;
      this.reply(socket, {
        type: 'error',
        id: typeof id === 'string' && id.length <= 128 ? id : '0',
        error: { message: 'unauthorized', code: 'unauthorized' },
      });
      return;
    }
    const req: DaemonRequest | null = parseDaemonRequest(raw);
    if (!req) {
      this.reply(socket, {
        type: 'error',
        id: '0',
        error: { message: 'invalid request schema', code: 'bad_request' },
      });
      return;
    }
    void this.handleRequest(socket, req).then(
      (data) => {
        this.reply(socket, {
          type: 'ok',
          id: req.id,
          ...(data ? { data } : {}),
        });
      },
      (err: unknown) => {
        this.reply(socket, {
          type: 'error',
          id: req.id,
          error: { message: messageOf(err) },
        });
      },
    );
  }

  private async handleRequest(
    socket: Socket,
    req: DaemonRequest,
  ): Promise<Record<string, unknown> | undefined> {
    if (req.method !== 'ping' && req.method !== 'shutdown' && req.method !== 'list') {
      const { session_id } = asStringParams(req.params, ['session_id']);
      assertValidSessionId(session_id);
    }
    switch (req.method) {
      case 'ping':
        return { pong: true, port: this.boundPort };
      case 'list': {
        const sessions = [...this.runners.entries()].map(([session_id, runner]) => ({
          session_id,
          cwd: runner.cwd,
          running: runner.isRunning(),
        }));
        return { sessions };
      }
      case 'subscribe': {
        const { session_id } = asStringParams(req.params, ['session_id']);
        const runner = this.runners.get(session_id);
        this.addSubscription(socket, session_id);
        return { running: runner?.isRunning() ?? false };
      }
      case 'unsubscribe': {
        const { session_id } = asStringParams(req.params, ['session_id']);
        this.removeSubscription(socket, session_id);
        return { ok: true };
      }
      case 'start': {
        const { session_id, cwd } = asStringParams(req.params, ['session_id', 'cwd']);
        assertValidCwd(cwd);
        const messages = asMessages(req.params?.messages);
        const canonicalCwd = await canonicalWorkspace(cwd);
        const runner = this.runnerFor(session_id, canonicalCwd);
        this.addSubscription(socket, session_id);
        for (const m of messages) {
          if (m.role === 'user' && typeof m.content === 'string') {
            runner.enqueue({ type: 'user_message', content: m.content });
          }
        }
        runner.start();
        return { running: true };
      }
      case 'send': {
        const { session_id } = asStringParams(req.params, ['session_id']);
        const line = asStdinLine(req.params?.line);
        const runner = this.runners.get(session_id);
        if (!runner) throw new Error(`no active session: ${session_id}`);
        runner.enqueue(line);
        runner.start();
        return { ok: true };
      }
      case 'abort': {
        const { session_id } = asStringParams(req.params, ['session_id']);
        const runner = this.runners.get(session_id);
        if (runner) runner.abortRun();
        return { ok: true };
      }
      case 'snapshot': {
        const { session_id } = asStringParams(req.params, ['session_id']);
        const runner = this.runners.get(session_id);
        if (!runner) return { messages: [], running: false };
        const snap = await runner.snapshot();
        return { messages: snap.messages, running: snap.running };
      }
      case 'shutdown':
        setTimeout(() => void this.close(), 50);
        return { shutting_down: true };
      default:
        throw new Error(`unknown method: ${req.method}`);
    }
  }

  private runnerFor(sessionId: string, cwd: string): SessionRunner {
    const existing = this.runners.get(sessionId);
    if (existing) {
      if (canonicalPathKey(existing.cwd) !== canonicalPathKey(cwd)) {
        throw new Error(`session "${sessionId}" is already bound to a different workspace`);
      }
      return existing;
    }
    const runner = new SessionRunner({
      provider: this.opts.provider,
      tools: this.opts.tools,
      systemPrompt: this.opts.systemPrompt,
      cwd,
      env: this.opts.env ?? {},
      sessionId,
      sessionDir: this.opts.sessionDirFor(cwd),
      leaseDirectory: path.join(this.opts.dataDir, 'workspace-leases'),
      ...(this.opts.fileStore !== undefined ? { fileStore: this.opts.fileStore } : {}),
      onEvent: (event) => this.fanOut(sessionId, event),
    });
    this.runners.set(sessionId, runner);
    return runner;
  }

  private addSubscription(socket: Socket, sessionId: string): void {
    let subs = this.subscriptions.get(sessionId);
    if (!subs) {
      subs = new Set<Socket>();
      this.subscriptions.set(sessionId, subs);
    }
    subs.add(socket);
  }

  private removeSubscription(socket: Socket, sessionId: string): void {
    this.subscriptions.get(sessionId)?.delete(socket);
  }

  private fanOut(sessionId: string, event: import('@helion/agent-core').AgentEvent): void {
    const subs = this.subscriptions.get(sessionId);
    if (!subs) return;
    const payload = encodeLine({ type: 'event', session_id: sessionId, event });
    for (const socket of subs) {
      this.writeToSocket(socket, payload);
    }
  }

  private reply(socket: Socket, response: DaemonResponse): void {
    this.writeToSocket(socket, encodeLine(response));
  }

  private writeToSocket(socket: Socket, payload: string): void {
    if (socket.destroyed) return;
    if (
      socket.writableLength + Buffer.byteLength(payload, 'utf8') >
      MAX_DAEMON_CLIENT_BUFFER_BYTES
    ) {
      socket.destroy();
      return;
    }
    socket.write(payload);
  }
}

const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Rejects session ids that could escape the session directory (path traversal). */
function assertValidSessionId(sessionId: string): void {
  if (!SESSION_ID_PATTERN.test(sessionId)) {
    throw new Error(`invalid session_id: "${sessionId}"`);
  }
}

/** Rejects cwd values that are not absolute paths. */
function assertValidCwd(cwd: string): void {
  if (!path.isAbsolute(cwd)) {
    throw new Error(`invalid cwd: "${cwd}"`);
  }
}

async function canonicalWorkspace(cwd: string): Promise<string> {
  try {
    return await realpath(cwd);
  } catch {
    throw new Error('workspace path does not exist or cannot be resolved');
  }
}

function canonicalPathKey(cwd: string): string {
  const normalized = path.normalize(cwd);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/** Constant-time token comparison; length mismatch fails fast. */
function tokenMatches(presented: unknown, expected: string): boolean {
  if (typeof presented !== 'string') return false;
  const a = Buffer.from(presented, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
