export type TelemetryEvent = {
  type: 'session_start' | 'session_end' | 'tool_call' | 'error' | 'model_used' | 'compaction';
  sessionId: string;
  timestamp: number;
  model?: string;
  toolName?: string;
  errorType?: string;
  durationMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  toolCallCount?: number;
  stepCount?: number;
};

export type TelemetryConfig = {
  enabled: boolean;
  endpoint?: string;
  appVersion: string;
  /** Timeout for a single `flush()` POST. Defaults to 10s. */
  flushTimeoutMs?: number;
  /** Maximum events buffered before the oldest are dropped. Defaults to 10_000. */
  maxBufferedEvents?: number;
};

const DEFAULT_FLUSH_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BUFFERED_EVENTS = 10_000;

export class TelemetryClient {
  private readonly config: TelemetryConfig;
  private buffer: TelemetryEvent[] = [];

  constructor(config: TelemetryConfig) {
    this.config = config;
  }

  isEnabled(): boolean {
    return this.config.enabled;
  }

  record(event: TelemetryEvent): void {
    if (!this.config.enabled) return;
    const safe: TelemetryEvent = {
      type: event.type,
      sessionId: event.sessionId,
      timestamp: event.timestamp,
    };
    if (event.model !== undefined) safe.model = event.model;
    if (event.toolName !== undefined) safe.toolName = event.toolName;
    if (event.errorType !== undefined) safe.errorType = event.errorType;
    if (event.durationMs !== undefined) safe.durationMs = event.durationMs;
    if (event.inputTokens !== undefined) safe.inputTokens = event.inputTokens;
    if (event.outputTokens !== undefined) safe.outputTokens = event.outputTokens;
    if (event.costUsd !== undefined) safe.costUsd = event.costUsd;
    if (event.toolCallCount !== undefined) safe.toolCallCount = event.toolCallCount;
    if (event.stepCount !== undefined) safe.stepCount = event.stepCount;
    const max = this.config.maxBufferedEvents ?? DEFAULT_MAX_BUFFERED_EVENTS;
    if (this.buffer.length >= max) {
      this.buffer.shift();
    }
    this.buffer.push(safe);
  }

  async flush(): Promise<{ sent: number; ok: boolean }> {
    if (!this.config.enabled || this.buffer.length === 0) {
      return { sent: 0, ok: true };
    }
    if (!this.config.endpoint) {
      this.buffer = [];
      return { sent: 0, ok: true };
    }
    const payload = JSON.stringify({ appVersion: this.config.appVersion, events: this.buffer });
    const sent = this.buffer.length;
    try {
      const res = await fetch(this.config.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: payload,
        signal: AbortSignal.timeout(this.config.flushTimeoutMs ?? DEFAULT_FLUSH_TIMEOUT_MS),
      });
      this.buffer = [];
      return { sent: res.ok ? sent : 0, ok: res.ok };
    } catch {
      return { sent: 0, ok: false };
    }
  }

  pendingCount(): number {
    return this.buffer.length;
  }

  static noop(): TelemetryClient {
    return new TelemetryClient({ enabled: false, appVersion: '0.0.0' });
  }
}
