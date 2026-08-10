// IPC client over a UDS (POSIX) or Named Pipe (Windows). Used by tests and by
// tooling that talks to a sidecar. The Tauri host has its own Rust client; see
// `apps/desktop/src-tauri/src/ipc.rs`.

import { type Socket, connect as netConnect } from 'node:net';
import { createFrameStream, encodeFrame } from './frame.js';

export type IpcClientOptions = {
  onMessage: (value: unknown) => void;
  onConnect?: () => void;
  onClose?: () => void;
  onError?: (err: Error) => void;
};

export class IpcClient {
  private socket: Socket | null = null;
  private stream = createFrameStream((value) => this.opts.onMessage(value));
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
