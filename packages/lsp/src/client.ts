// LspClient: spawns a language server over stdio and speaks JSON-RPC to it.
//
// Uses Content-Length framing (see framing.ts). Supports the initialize
// handshake, didOpen/didChange/didClose notifications, collection of
// `textDocument/publishDiagnostics`, and request/response for semantic
// queries (definition, references). The transport is injectable so tests can
// use an in-memory peer instead of a real server binary.

import { spawn } from 'node:child_process';
import { decodeMessages, encodeMessage, parseLspMessage } from './framing.js';
import type {
  Diagnostic,
  InitializeResult,
  Location,
  LspMessage,
  Position,
  PublishDiagnosticsParams,
} from './protocol.js';

export type LspClientOptions = {
  command: string;
  args?: string[];
  cwd: string;
  env?: Readonly<Record<string, string>>;
  rootUri: string;
  clientInfo?: { name?: string; version?: string };
  handshakeTimeoutMs?: number;
  requestTimeoutMs?: number;
  transport?: LspTransportFactory;
};

export interface LspTransport {
  send(message: string): void;
  close(): void;
}

export type LspTransportFactory = (handlers: {
  onData: (chunk: Buffer) => void;
  onError: (err: Error) => void;
  onClose: () => void;
  onStderr?: (chunk: Buffer) => void;
}) => LspTransport;

export function stdioTransport(
  cmd: string,
  args: string[],
  cwd: string,
  env: Readonly<Record<string, string>>,
): LspTransportFactory {
  return (handlers) => {
    const child = spawn(cmd, args, { cwd, env: { ...env } as Record<string, string> });
    child.on('error', handlers.onError);
    child.on('close', handlers.onClose);
    child.on('exit', handlers.onClose);
    child.stdout?.on('data', handlers.onData);
    if (handlers.onStderr) child.stderr?.on('data', handlers.onStderr);
    // An EPIPE on stdin means the server died — swallow it instead of
    // crashing the host with an uncaught 'error' event.
    child.stdin.on('error', () => {});
    return {
      send: (m: string) => {
        if (child.stdin.destroyed || child.stdin.writableEnded) return;
        child.stdin.write(m, (err) => {
          if (err && !child.stdin.destroyed) child.stdin.destroy();
        });
      },
      close: () => {
        if (!child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.end();
        // Kill the child process tree to prevent orphaned LSP servers.
        // Without this, a server that ignores stdin-EOF is orphaned on exit.
        try {
          child.kill('SIGTERM');
        } catch {
          // Best-effort: process may already be dead.
        }
      },
    };
  };
}

export class LspClient {
  private readonly opts: LspClientOptions;
  private readonly transport: LspTransport;
  private buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  private nextId = 1;
  private readonly pending = new Map<
    number | string,
    {
      resolve: (v: unknown) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly diagnosticsByUri = new Map<string, Diagnostic[]>();
  private readonly listeners = new Map<string, Set<(params: unknown) => void>>();
  private initialized = false;
  private closed = false;

  constructor(opts: LspClientOptions) {
    this.opts = opts;
    const factory: LspTransportFactory =
      opts.transport ??
      stdioTransport(opts.command, opts.args ?? [], opts.cwd, normalizeEnv(opts.env));
    this.transport = factory({
      onData: (chunk) => this.handleData(chunk),
      onError: (err) => this.handleError(err),
      onClose: () => this.handleClose(),
      onStderr: (chunk) => this.handleStderr(chunk),
    });
  }

  on(method: string, handler: (params: unknown) => void): void {
    let set = this.listeners.get(method);
    if (!set) {
      set = new Set();
      this.listeners.set(method, set);
    }
    set.add(handler);
  }

  off(method: string, handler: (params: unknown) => void): void {
    this.listeners.get(method)?.delete(handler);
  }

  onDiagnostics(handler: (params: PublishDiagnosticsParams) => void): void {
    this.on('textDocument/publishDiagnostics', (params) => {
      handler(params as PublishDiagnosticsParams);
    });
  }

  async initialize(): Promise<InitializeResult> {
    const result = (await this.request(
      'initialize',
      {
        processId: process.pid,
        clientInfo: this.opts.clientInfo ?? { name: 'helion', version: '0.1.0' },
        rootUri: this.opts.rootUri,
        capabilities: {
          workspace: { configuration: true },
          textDocument: {
            publishDiagnostics: { versionSupport: false },
          },
        },
      },
      'initialize',
    )) as InitializeResult;
    this.initialized = true;
    this.notify('initialized', {});
    return result;
  }

  openDocument(uri: string, languageId: string, text: string, version = 1): void {
    this.notify('textDocument/didOpen', {
      textDocument: { uri, languageId, version, text },
    });
  }

  changeDocument(uri: string, text: string, version: number): void {
    this.notify('textDocument/didChange', {
      textDocument: { uri, version },
      contentChanges: [{ text }],
    });
  }

  closeDocument(uri: string): void {
    this.notify('textDocument/didClose', { textDocument: { uri } });
  }

  async definition(uri: string, position: Position): Promise<Location[]> {
    const result = (await this.request(
      'textDocument/definition',
      { textDocument: { uri }, position },
      'textDocument/definition',
    )) as Location | Location[] | null;
    return normalizeLocations(result);
  }

  async references(uri: string, position: Position): Promise<Location[]> {
    const result = (await this.request(
      'textDocument/references',
      { textDocument: { uri }, position, context: { includeDeclaration: true } },
      'textDocument/references',
    )) as Location[] | null;
    return normalizeLocations(result);
  }

  diagnostics(uri: string): Diagnostic[] {
    return this.diagnosticsByUri.get(uri) ?? [];
  }

  get isInitialized(): boolean {
    return this.initialized;
  }

  async shutdown(): Promise<void> {
    if (this.closed) return;
    try {
      await this.request('shutdown', null, 'shutdown');
    } catch {
      // server may already be gone
    }
    this.notify('exit', null);
    this.close();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error('LSP connection closed'));
    }
    this.pending.clear();
    try {
      this.transport.close();
    } catch {
      // ignore
    }
  }

  private handleData(chunk: Buffer): void {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    const { frames, rest } = decodeMessages(this.buffer);
    this.buffer = rest;
    for (const frame of frames) {
      const message = parseLspMessage(frame);
      // A crashed/garbage-speaking server must not take the host process
      // down: skip frames that are not valid JSON-RPC objects.
      if (message) this.handleMessage(message);
    }
  }

  private handleMessage(message: LspMessage): void {
    const isServerRequest =
      'method' in message &&
      typeof message.method === 'string' &&
      'id' in message &&
      message.id !== null &&
      message.id !== undefined;
    // Server → client requests must be answered or the server will stall on a
    // request it thinks is pending (e.g. workspace/configuration after we
    // advertised `configuration: true` during initialize).
    if (isServerRequest) {
      this.respondToServerRequest(message.method as string, message.id as number | string);
      return;
    }
    if ('id' in message && message.id !== null) {
      const pending = this.pending.get(message.id);
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete(message.id);
        if (message.error) {
          pending.reject(new Error(message.error.message ?? 'LSP error'));
        } else {
          pending.resolve(message.result);
        }
      }
      return;
    }
    if ('method' in message && typeof message.method === 'string') {
      this.dispatchNotification(message.method, message.params);
    }
  }

  private respondToServerRequest(method: string, id: number | string): void {
    if (this.closed) return;
    const result = method === 'workspace/configuration' ? [] : null;
    this.transport.send(encodeMessage({ jsonrpc: '2.0', id, result }));
  }

  private dispatchNotification(method: string, params: unknown): void {
    if (method === 'textDocument/publishDiagnostics') {
      const p = params as PublishDiagnosticsParams;
      this.diagnosticsByUri.set(p.uri, p.diagnostics);
    }
    const handlers = this.listeners.get(method);
    if (handlers) {
      for (const h of handlers) h(params);
    }
  }

  private request(
    method: string,
    params: unknown,
    tag: string,
    timeoutMs?: number,
  ): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error(`LSP ${method} on closed connection`));
    const id = this.nextId;
    this.nextId += 1;
    const t = timeoutMs ?? this.opts.requestTimeoutMs ?? 15_000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`LSP ${tag} timed out after ${t}ms`));
      }, t);
      this.pending.set(id, { resolve, reject, timer });
      this.transport.send(encodeMessage({ jsonrpc: '2.0', id, method, params }));
    });
  }

  private notify(method: string, params: unknown): void {
    if (this.closed) return;
    this.transport.send(encodeMessage({ jsonrpc: '2.0', id: null, method, params }));
  }

  private handleError(err: Error): void {
    for (const { reject } of this.pending.values()) reject(err);
    this.pending.clear();
  }

  private handleClose(): void {
    if (this.closed) return;
    this.closed = true;
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error('LSP server exited'));
    }
    this.pending.clear();
  }

  private handleStderr(chunk: Buffer): void {
    // surface stderr to callers that opted in; default is silent
    const text = chunk.toString('utf8');
    const handlers = this.listeners.get('$stderr');
    if (handlers) for (const h of handlers) h(text);
  }
}

function normalizeLocations(result: Location | Location[] | null | undefined): Location[] {
  if (!result) return [];
  if (Array.isArray(result)) return result;
  return [result];
}

function normalizeEnv(env?: Readonly<Record<string, string>>): Record<string, string> {
  if (env) return { ...env };
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

export function createClient(opts: LspClientOptions): LspClient {
  return new LspClient(opts);
}
