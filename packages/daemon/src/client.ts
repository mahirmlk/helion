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
};

type PendingRequest = {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  tolerateClose: boolean;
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
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('error', reject);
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
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, {
        resolve,
        reject,
        tolerateClose: opts?.tolerateClose ?? false,
      });
      socket.write(encodeLine(req), (err) => {
        if (err) {
          const pending = this.pending.get(id);
          if (pending) {
            this.pending.delete(id);
            pending.reject(err);
          }
        }
      });
    });
  }

  private handleLine(line: string): void {
    let res: DaemonResponse;
    try {
      res = JSON.parse(line) as DaemonResponse;
    } catch {
      return;
    }
    if (res.type === 'event') {
      this.eventHandler?.(res.session_id, res.event);
      return;
    }
    if (res.type === 'ok') {
      const pending = this.pending.get(res.id);
      if (pending) {
        this.pending.delete(res.id);
        pending.resolve(res.data);
      }
      return;
    }
    if (res.type === 'error') {
      const pending = this.pending.get(res.id);
      if (pending) {
        this.pending.delete(res.id);
        pending.reject(new Error(res.error.message));
      }
    }
  }

  private rejectAll(err: Error): void {
    for (const [, pending] of this.pending) pending.reject(err);
    this.pending.clear();
  }

  private onSocketClose(): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      if (pending.tolerateClose) {
        pending.resolve({ closed: true });
      } else {
        pending.reject(new Error('daemon connection closed'));
      }
    }
  }
}
