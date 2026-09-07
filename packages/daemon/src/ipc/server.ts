// One-connection-at-a-time IPC server over a UDS (POSIX) or Named Pipe
// (Windows). The sidecar binds this socket; the Tauri host connects as a
// client. Node's `node:net` treats `\\.\pipe\<name>` as a Named Pipe on
// Windows and any other absolute path as a UNIX socket on POSIX.

import { unlinkSync } from 'node:fs';
import { type Server, type Socket, createServer } from 'node:net';
import { createFrameStream, encodeFrame } from './frame.js';

/** Max pre-connect frames to buffer; oldest are dropped beyond this. */
export const MAX_BACKLOG_FRAMES = 1000;

export type IpcServerOptions = {
  /** Socket path: `/path/to.sock` on POSIX, `\\.\pipe\name` on Windows. */
  path: string;
  /** Called for every decoded incoming MessagePack value. */
  onMessage: (value: unknown) => void;
  onClient?: () => void;
  onDisconnect?: () => void;
  onError?: (err: Error) => void;
};

export class IpcServer {
  private server: Server;
  private client: Socket | null = null;
  /** Frames queued before a client connects (e.g. session_start). */
  private backlog: Buffer[] = [];
  private backlogDropped = 0;
  private connectHandler = createFrameStream((value) => this.opts.onMessage(value));

  constructor(private readonly opts: IpcServerOptions) {
    this.server = createServer((socket) => this.onSocket(socket));
  }

  private onSocket(socket: Socket): void {
    if (this.client) {
      // Only one client at a time; reject stragglers.
      socket.end();
      return;
    }
    this.client = socket;
    this.connectHandler.reset();
    socket.on('data', (chunk) => this.connectHandler.push(chunk));
    socket.on('error', () => this.dropClient());
    socket.on('close', () => {
      if (this.client === socket) {
        this.dropClient();
        this.opts.onDisconnect?.();
      }
    });
    if (this.backlog.length > 0) {
      for (const frame of this.backlog) socket.write(frame);
      this.backlog = [];
    }
    this.opts.onClient?.();
  }

  private dropClient(): void {
    this.client = null;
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
      this.server.listen(this.opts.path, () => {
        this.server.removeListener('error', reject);
        resolve();
      });
    });
  }

  get connected(): boolean {
    return this.client !== null;
  }

  /** Encode a value and write it to the connected client (or buffer it). */
  send(value: unknown): void {
    const frame = encodeFrame(value);
    if (this.client) {
      this.client.write(frame);
    } else {
      // Cap the pre-connect backlog so a long session with no subscriber
      // cannot grow memory without bound — drop oldest first.
      if (this.backlog.length >= MAX_BACKLOG_FRAMES) {
        this.backlog.shift();
        this.backlogDropped += 1;
      }
      this.backlog.push(frame);
    }
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      const client = this.client;
      this.client = null;
      // Force the connected client closed so server.close() resolves even when
      // a peer is still attached (e.g. the session was aborted server-side).
      client?.destroy();
      if (this.server.listening) this.server.close(() => resolve());
      else resolve();
    });
  }
}
