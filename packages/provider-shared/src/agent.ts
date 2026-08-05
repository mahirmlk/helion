import { HttpsAgent } from 'agentkeepalive';

export type PoolOptions = {
  maxSockets?: number;
  maxFreeSockets?: number;
  timeout?: number;
  keepAlive?: boolean;
  keepAliveMsecs?: number;
  freeSocketTimeout?: number;
};

export type PooledAgent = HttpsAgent;

const DEFAULTS = {
  keepAlive: true,
  maxSockets: 10,
  maxFreeSockets: 10,
  timeout: 30_000,
  keepAliveMsecs: 30_000,
} as const;

/**
 * Create a keep-alive HTTP(S) agent with a bounded connection pool. TLS handshakes
 * and sockets are reused across requests instead of being torn down per request.
 */
export function createPooledAgent(options: PoolOptions = {}): HttpsAgent {
  return new HttpsAgent({
    keepAlive: options.keepAlive ?? DEFAULTS.keepAlive,
    maxSockets: options.maxSockets ?? DEFAULTS.maxSockets,
    maxFreeSockets: options.maxFreeSockets ?? DEFAULTS.maxFreeSockets,
    timeout: options.timeout ?? DEFAULTS.timeout,
    keepAliveMsecs: options.keepAliveMsecs ?? DEFAULTS.keepAliveMsecs,
    ...(options.freeSocketTimeout !== undefined
      ? { freeSocketTimeout: options.freeSocketTimeout }
      : {}),
  });
}

/**
 * Process-wide shared pool. Provider instances that do not opt into their own
 * pool share this one, so connections are pooled across provider instances.
 */
export const DEFAULT_AGENT = createPooledAgent();
