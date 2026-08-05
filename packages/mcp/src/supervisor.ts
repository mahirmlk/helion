import { McpClient } from './client.js';
import type { McpServer } from './config.js';
import type { McpEvent, McpServerStatus } from './types.js';

export type SupervisorClientFactory = (serverId: string, server: McpServer) => McpClient;

export type SupervisorOptions = {
  serverId: string;
  server: McpServer;
  clientName?: string;
  clientVersion?: string;
  maxRetries?: number;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  onEvent?: (event: McpEvent) => void;
  now?: () => number;
  clientFactory?: SupervisorClientFactory;
};

export class McpSupervisor {
  readonly serverId: string;
  private readonly client: McpClient;
  private readonly maxRetries: number;
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly onEvent: (e: McpEvent) => void;
  private readonly now: () => number;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(opts: SupervisorOptions) {
    this.serverId = opts.serverId;
    this.maxRetries = opts.maxRetries ?? 3;
    this.initialBackoffMs = opts.initialBackoffMs ?? 500;
    this.maxBackoffMs = opts.maxBackoffMs ?? 30_000;
    this.onEvent = opts.onEvent ?? (() => undefined);
    this.now = opts.now ?? Date.now;
    const factory: SupervisorClientFactory =
      opts.clientFactory ??
      ((id, server) =>
        new McpClient({
          serverId: id,
          server,
          ...(opts.clientName ? { clientName: opts.clientName } : {}),
          ...(opts.clientVersion ? { clientVersion: opts.clientVersion } : {}),
        }));
    this.client = factory(opts.serverId, opts.server);
    (this.client as unknown as { onStatusChange?: (s: McpServerStatus) => void }).onStatusChange = (
      status,
    ) => this.handleStatusChange(status);
  }

  getClient(): McpClient {
    return this.client;
  }

  _notifyStatusForTest(status: McpServerStatus): void {
    this.handleStatusChange(status);
  }

  async start(): Promise<void> {
    this.stopped = false;
    await this.attemptStart();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    await this.client.stop();
  }

  private async attemptStart(): Promise<void> {
    try {
      await this.client.start();
      this.attempt = 0;
    } catch (err) {
      this.attempt += 1;
      const message = err instanceof Error ? err.message : String(err);
      this.onEvent({ type: 'crash', serverId: this.serverId, error: message });
      if (this.stopped || this.attempt > this.maxRetries) return;
      const delay = Math.min(this.maxBackoffMs, this.initialBackoffMs * 2 ** (this.attempt - 1));
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        void this.attemptStart();
      }, delay);
    }
  }

  private handleStatusChange(status: McpServerStatus): void {
    this.onEvent({ type: 'status', serverId: this.serverId, status });
    if (status === 'error' && !this.stopped) {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.attempt += 1;
    if (this.attempt > this.maxRetries) return;
    const delay = Math.min(this.maxBackoffMs, this.initialBackoffMs * 2 ** (this.attempt - 1));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.client.stop().then(() => this.attemptStart());
    }, delay);
  }
}
