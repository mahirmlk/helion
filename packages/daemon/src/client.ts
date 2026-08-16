import { type Socket, connect } from 'node:net';
import type { AgentEvent, Message } from '@helion/agent-core';
import {
  type DaemonRequest,
  type DaemonResponse,
  type DaemonStdinLine,
  LineDecoder,
  encodeLine,
} from './protocol.js';

export type DaemonClientOptions = {
  host?: string;
  port: number;
  /** Auth token issued by the daemon (read from the daemon address file). */
  token?: string;
  connectTimeoutMs?: number;
  requestTimeoutMs?: number;
};

type PendingRequest = {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  tolerateClose: boolean;
  timer: ReturnType<typeof setTimeout>;
};

/**
 * Thin client for a Helion daemon. Events for subscribed sessions are routed to
 * the handler registered via `onEvent`. A client can disconnect and reconnect
 * without disturbing the server-side session.
 */
export class DaemonClient {
  private socket: Socket | null = null;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly decoder = new LineDecoder();
  private counter = 0;
  private eventHandler: ((sessionId: string, event: AgentEvent) => void) | null = null;

  constructor(private readonly opts: DaemonClientOptions) {}

  onEvent(handler: (sessionId: string, event: AgentEvent) => void): void {
    this.eventHandler = handler;
  }

  async connect(): Promise<void> {
    const socket = connect({ host: this.opts.host ?? '127.0.0.1', port: this.opts.port });
    this.socket = socket;
    socket.setEncoding('utf8');
    const timeoutMs = this.opts.connectTimeoutMs ?? 5_000;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error('daemon connect timeout'));
      }, timeoutMs);
      socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    socket.on('data', (chunk: string) => {
      for (const line of this.decoder.push(chunk)) this.handleLine(line);
    });
    socket.on('error', (err) => this.rejectAll(err));
    socket.on('close', () => this.onSocketClose());
  }

  close(): void {
    this.socket?.destroy();
    this.socket = null;
  }

  ping(): Promise<unknown> {
    return this.request('ping');
  }

  list(): Promise<unknown> {
    return this.request('list');
  }

  start(sessionId: string, cwd: string, messages: Message[]): Promise<unknown> {
    return this.request('start', { session_id: sessionId, cwd, messages });
  }

  send(sessionId: string, line: DaemonStdinLine): Promise<unknown> {
    return this.request('send', { session_id: sessionId, line });
  }

  abort(sessionId: string): Promise<unknown> {
    return this.request('abort', { session_id: sessionId });
  }

  subscribe(sessionId: string): Promise<unknown> {
    return this.request('subscribe', { session_id: sessionId });
  }

  unsubscribe(sessionId: string): Promise<unknown> {
    return this.request('unsubscribe', { session_id: sessionId });
  }

  snapshot(sessionId: string): Promise<unknown> {
    return this.request('snapshot', { session_id: sessionId });
  }

  shutdown(): Promise<unknown> {
    return this.request('shutdown', undefined, { tolerateClose: true });
  }

  private request(
    method: string,
    params?: Record<string, unknown>,
    opts?: { tolerateClose?: boolean },
  ): Promise<unknown> {
    const socket = this.socket;
    if (!socket || socket.destroyed) throw new Error('daemon client is not connected');
    const id = `r${++this.counter}`;
    const req: DaemonRequest = {
      ...(this.opts.token !== undefined ? { token: this.opts.token } : {}),
      id,
      method,
      ...(params ? { params } : {}),
    };
    const timeoutMs = this.opts.requestTimeoutMs ?? 30_000;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.settle(id, (p) => p.reject(new Error(`daemon request timed out: ${method}`)));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, {
        resolve,
        reject,
        tolerateClose: opts?.tolerateClose ?? false,
        timer,
      });
      socket.write(encodeLine(req), (err) => {
        if (err) this.settle(id, (p) => p.reject(err));
      });
    });
  }

  /** Removes a pending request, cancels its timeout, and settles it once. */
  private settle(id: string, fn: (pending: PendingRequest) => void): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    clearTimeout(pending.timer);
    fn(pending);
  }

  private handleLine(line: string): void {
    let res: DaemonResponse;
    try {
      res = JSON.parse(line) as DaemonResponse;
    } catch {
      // A corrupt line means its reply is lost; the request timeout will
      // reject the caller instead of hanging forever.
      return;
    }
    if (res.type === 'event') {
      this.eventHandler?.(res.session_id, res.event);
      return;
    }
    if (res.type === 'ok') {
      this.settle(res.id, (p) => p.resolve(res.data));
      return;
    }
    if (res.type === 'error') {
      this.settle(res.id, (p) => p.reject(new Error(res.error.message)));
    }
  }

  private rejectAll(err: Error): void {
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(err);
    }
    this.pending.clear();
  }

  private onSocketClose(): void {
    for (const id of [...this.pending.keys()]) {
      this.settle(id, (p) => {
        if (p.tolerateClose) {
          p.resolve({ closed: true });
        } else {
          p.reject(new Error('daemon connection closed'));
        }
      });
    }
  }
}
