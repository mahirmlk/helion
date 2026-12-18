// IPC client over a UDS (POSIX) or Named Pipe (Windows). Used by tests and by
// tooling that talks to a sidecar. The Tauri host has its own Rust client; see
// `apps/desktop/src-tauri/src/ipc.rs`.
//
// The client authenticates by sending the shared secret as its first frame.
// The server routes nothing until it does.

import { type Socket, connect as netConnect } from 'node:net';
import { createFrameStream, encodeFrame } from './frame.js';
import { type IpcServerOptions, authFrame } from './server.js';

export type IpcClientOptions = {
  onMessage: (value: unknown) => void;
  onConnect?: () => void;
  onClose?: () => void;
  onError: (err: Error) => void;
  /** Shared secret presented to the server as the first frame. */
  authToken?: IpcServerOptions['authToken'];
};

export class IpcClient {
  private socket: Socket | null = null;
  private stream = createFrameStream(
    (value) => this.opts.onMessage(value),
    (error) => {
      this.opts.onError(error);
      this.socket?.destroy();
    },
  );
  private closed = false;

  constructor(
    private readonly path: string,
    private readonly opts: IpcClientOptions,
  ) {}

  connect(timeoutMs = 5000): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = netConnect({ path: this.path });
      this.socket = socket;
      const timer = setTimeout(() => {
        socket.destroy();
        reject(new Error(`IPC connect to ${this.path} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      socket.on('connect', () => {
        clearTimeout(timer);
        // Authenticate before anything else: the server routes no frame
        // until the shared secret has been presented.
        if (this.opts.authToken !== undefined) {
          socket.write(encodeFrame(authFrame(this.opts.authToken)));
        }
        this.opts.onConnect?.();
        resolve();
      });
      socket.on('data', (chunk) => this.stream.push(chunk));
      socket.on('error', (err) => {
        clearTimeout(timer);
        if (this.closed) return;
        this.opts.onError?.(err);
        reject(err);
      });
      socket.on('close', () => {
        clearTimeout(timer);
        this.stream.end();
        this.closed = true;
        this.opts.onClose?.();
      });
    });
  }

  send(value: unknown): void {
    if (!this.socket || this.closed) throw new Error('IPC client is not connected');
    this.socket.write(encodeFrame(value));
  }

  close(): void {
    this.closed = true;
    this.socket?.destroy();
  }
}
