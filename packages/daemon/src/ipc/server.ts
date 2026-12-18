// One-connection-at-a-time IPC server over a UDS (POSIX) or Named Pipe
// (Windows). The sidecar binds this socket; the Tauri host connects as a
// client. Node's `node:net` treats `\\.\pipe\<name>` as a Named Pipe on
// Windows and any other absolute path as a UNIX socket on POSIX.
//
// Authentication
// --------------
// The socket path is not a secret: it is derived from the process id and can
// be listed by any local process. A client that connects must therefore
// prove it is the intended peer by presenting a shared secret in its first
// frame (see `authFrame`). Until it does, the server:
//
//   - routes nothing to the application,
//   - does not release the buffered event backlog,
//   - and drops the connection if the secret does not match.
//
// The comparison is constant-time, and a client that fails to authenticate
// within `authTimeoutMs` is dropped so an unauthenticated socket cannot be
// held open indefinitely.

import { timingSafeEqual } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import { type Server, type Socket, createServer } from 'node:net';
import { createFrameStream, encodeFrame } from './frame.js';

/** Max pre-connect frames to buffer; oldest are dropped beyond this. */
export const MAX_BACKLOG_FRAMES = 1000;
/** Max bytes retained before a client authenticates, in addition to the frame-count cap. */
export const MAX_BACKLOG_BYTES = 16 * 1024 * 1024;
const MAX_CLIENT_BUFFER_BYTES = 16 * 1024 * 1024;
/** Maximum frames accepted from one client during a quota window. */
export const MAX_CLIENT_INBOUND_FRAMES = 1_000;
/** Maximum bytes accepted from one client during a quota window. */
export const MAX_CLIENT_INBOUND_BYTES = 4 * 1024 * 1024;
/** Quota window for authenticated client requests. */
export const CLIENT_INBOUND_QUOTA_WINDOW_MS = 10_000;

/** Default time a client has to authenticate before it is dropped. */
export const DEFAULT_AUTH_TIMEOUT_MS = 5_000;

export type IpcServerOptions = {
  /** Socket path: `/path/to.sock` on POSIX, `\\.\pipe\name` on Windows. */
  path: string;
  /**
   * Shared secret the client must present in its first frame. Required: the
   * server never serves an unauthenticated client.
   */
  authToken: string;
  /** Called for every decoded incoming MessagePack value. */
  onMessage: (value: unknown) => void;
  onClient?: () => void;
  onDisconnect?: () => void;
  onError?: (err: Error) => void;
  /** How long an unauthenticated client may stay connected. */
  authTimeoutMs?: number;
};

/** The frame a client must send first to authenticate. */
export function authFrame(token: string): { type: 'auth'; protocol_version: 1; token: string } {
  return { type: 'auth', protocol_version: 1, token };
}

/** Constant-time comparison; a length mismatch fails fast. */
export function tokenMatches(presented: unknown, expected: string): boolean {
  if (typeof presented !== 'string') return false;
  const a = Buffer.from(presented, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export class IpcServer {
  private server: Server;
  private client: Socket | null = null;
  private clientAuthenticated = false;
  private authTimer: NodeJS.Timeout | null = null;
  private inboundWindowStartedAt = 0;
  private inboundFrameCount = 0;
  private inboundByteCount = 0;
  private inboundQuotaExceeded = false;
  /** Frames queued before a client connects (e.g. session_start). */
  private backlog: Buffer[] = [];
  private backlogBytes = 0;
  private backlogDropped = 0;
  private connectHandler = createFrameStream(
    (value) => this.onFrame(value),
    (error) => {
      this.opts.onError?.(error);
      this.client?.destroy();
    },
  );

  constructor(private readonly opts: IpcServerOptions) {
    this.server = createServer((socket) => this.onSocket(socket));
  }

  private onSocket(socket: Socket): void {
    // The socket's own error handler is attached before anything can
    // destroy it: a socket that errors after being destroyed has no
    // listener, and Node turns that into an uncaught exception.
    socket.on('error', () => {
      // Only the socket that currently holds the slot may clear it. A
      // displaced stranger that errors must not drop the authenticated host.
      if (this.client === socket) this.dropClient();
    });
    socket.on('close', () => {
      // After a quota disconnect the partial oversized frame is already
      // reported by the quota error; ending the frame stream would add a
      // spurious "frame ended early" error and misclassify the failure.
      if (this.client === socket && !this.inboundQuotaExceeded) this.connectHandler.end();
      if (this.client === socket) {
        this.dropClient();
        this.opts.onDisconnect?.();
      }
    });

    if (this.client) {
      if (this.clientAuthenticated) {
        // The real host is connected: reject the stranger.
        socket.destroy();
        return;
      }
      // The slot is held by a socket that has not authenticated. The
      // newcomer takes the slot — it may be the real host, and a local
      // process must not be able to lock the host out by connecting first
      // and holding the slot.
      //
      // The displaced socket is *destroyed*, not merely unreferenced: one
      // that is still open would keep feeding the shared frame parser, and
      // once the host has authenticated its frames would be routed into
      // the session.
      const displaced = this.client;
      this.dropClient();
      displaced.destroy();
    }
    this.client = socket;
    this.clientAuthenticated = false;
    this.connectHandler.reset();
    this.inboundWindowStartedAt = Date.now();
    this.inboundFrameCount = 0;
    this.inboundByteCount = 0;
    this.inboundQuotaExceeded = false;
    socket.on('data', (chunk: Buffer) => {
      if (this.inboundQuotaExceeded) return;
      if (!this.consumeInboundBytes(chunk.length)) {
        this.inboundQuotaExceeded = true;
        this.opts.onError?.(new Error('IPC client exceeded the inbound byte quota'));
        socket.destroy();
        return;
      }
      this.connectHandler.push(chunk);
    });
    // An unauthenticated socket is not allowed to linger.
    this.authTimer = setTimeout(() => {
      if (this.client === socket && !this.clientAuthenticated) {
        this.opts.onError?.(new Error('IPC client failed to authenticate in time'));
        socket.destroy();
      }
    }, this.opts.authTimeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS);
    this.authTimer.unref?.();
  }

  /**
   * Handle one decoded frame from the connected client.
   *
   * The first frame must be the authentication frame. Anything else is
   * dropped and the connection is closed — the application never sees a
   * message from an unauthenticated peer.
   */
  private onFrame(value: unknown): void {
    if (this.inboundQuotaExceeded) return;
    if (!this.consumeInboundFrame()) {
      this.inboundQuotaExceeded = true;
      this.opts.onError?.(new Error('IPC client exceeded the inbound frame quota'));
      this.client?.destroy();
      return;
    }
    if (!this.clientAuthenticated) {
      const presented =
        typeof value === 'object' && value !== null
          ? (value as { type?: unknown; protocol_version?: unknown; token?: unknown })
          : null;
      const hasUnexpectedAuthFields =
        typeof value === 'object' &&
        value !== null &&
        Object.keys(value).some((key) => !['type', 'protocol_version', 'token'].includes(key));
      if (
        presented?.type !== 'auth' ||
        hasUnexpectedAuthFields ||
        presented.protocol_version !== 1 ||
        !tokenMatches(presented.token, this.opts.authToken)
      ) {
        this.opts.onError?.(new Error('IPC client failed to authenticate'));
        this.client?.destroy();
        return;
      }
      this.clientAuthenticated = true;
      if (this.authTimer) {
        clearTimeout(this.authTimer);
        this.authTimer = null;
      }
      // Only now may the buffered backlog be released.
      if (this.backlog.length > 0) {
        for (const frame of this.backlog) this.writeToClient(frame);
        this.backlog = [];
        this.backlogBytes = 0;
      }
      this.opts.onClient?.();
      return;
    }
    this.opts.onMessage(value);
  }

  private resetInboundWindowIfElapsed(now: number): void {
    if (now - this.inboundWindowStartedAt < CLIENT_INBOUND_QUOTA_WINDOW_MS) return;
    this.inboundWindowStartedAt = now;
    this.inboundFrameCount = 0;
    this.inboundByteCount = 0;
  }

  private consumeInboundBytes(bytes: number): boolean {
    const now = Date.now();
    this.resetInboundWindowIfElapsed(now);
    if (this.inboundByteCount + bytes > MAX_CLIENT_INBOUND_BYTES) return false;
    this.inboundByteCount += bytes;
    return true;
  }

  private consumeInboundFrame(): boolean {
    const now = Date.now();
    this.resetInboundWindowIfElapsed(now);
    if (this.inboundFrameCount >= MAX_CLIENT_INBOUND_FRAMES) return false;
    this.inboundFrameCount += 1;
    return true;
  }

  private dropClient(): void {
    this.client = null;
    this.clientAuthenticated = false;
    if (this.authTimer) {
      clearTimeout(this.authTimer);
      this.authTimer = null;
    }
  }

  async listen(): Promise<void> {
    // UDS path may be stale from a previous process that crashed; clear it.
    if (process.platform !== 'win32') {
      try {
        unlinkSync(this.opts.path);
      } catch {
        // not present, or already removed — fine either way
      }
    }
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(
        {
          path: this.opts.path,
          // Keep Windows IPC unavailable to other users. These are Node's
          // defaults, but spelling them out makes the pipe access policy
          // explicit at the creation boundary.
          readableAll: false,
          writableAll: false,
        },
        () => {
          this.server.removeListener('error', reject);
          resolve();
        },
      );
    });
  }

  get connected(): boolean {
    return this.client !== null && this.clientAuthenticated;
  }

  /** Encode a value and write it to the connected client (or buffer it). */
  send(value: unknown): void {
    const frame = encodeFrame(value);
    if (this.client && this.clientAuthenticated) {
      this.writeToClient(frame);
    } else {
      // Cap both frame count and bytes so large snapshots cannot exhaust
      // memory while no authenticated host is connected.
      while (
        this.backlog.length > 0 &&
        (this.backlog.length >= MAX_BACKLOG_FRAMES ||
          this.backlogBytes + frame.length > MAX_BACKLOG_BYTES)
      ) {
        const dropped = this.backlog.shift();
        if (dropped) this.backlogBytes -= dropped.length;
        this.backlogDropped += 1;
      }
      if (frame.length > MAX_BACKLOG_BYTES) {
        this.backlogDropped += 1;
        return;
      }
      this.backlog.push(frame);
      this.backlogBytes += frame.length;
    }
  }

  private writeToClient(frame: Buffer): void {
    const client = this.client;
    if (!client || !this.clientAuthenticated) return;
    if (client.writableLength + frame.length > MAX_CLIENT_BUFFER_BYTES) {
      this.opts.onError?.(new Error('IPC client exceeded the outbound buffer limit'));
      this.clientAuthenticated = false;
      client.destroy();
      return;
    }
    client.write(frame);
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      const client = this.client;
      this.client = null;
      this.clientAuthenticated = false;
      this.backlog = [];
      this.backlogBytes = 0;
      if (this.authTimer) {
        clearTimeout(this.authTimer);
        this.authTimer = null;
      }
      // Force the connected client closed so server.close() resolves even when
      // a peer is still attached (e.g. the session was aborted server-side).
      client?.destroy();
      if (this.server.listening) this.server.close(() => resolve());
      else resolve();
    });
  }
}
