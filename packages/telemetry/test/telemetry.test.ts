import { describe, expect, it } from 'vitest';
import { TelemetryClient } from '../src/index.js';

describe('TelemetryClient', () => {
  it('is a no-op when disabled', () => {
    const c = new TelemetryClient({ enabled: false, appVersion: '0.1.0' });
    c.record({ type: 'tool_call', sessionId: 's1', timestamp: 0, toolName: 'read' });
    expect(c.pendingCount()).toBe(0);
    expect(c.isEnabled()).toBe(false);
  });

  it('buffers events when enabled with no endpoint', () => {
    const c = new TelemetryClient({ enabled: true, appVersion: '0.1.0' });
    c.record({ type: 'session_start', sessionId: 's1', timestamp: 0 });
    expect(c.pendingCount()).toBe(1);
  });

  it('flush clears the buffer when no endpoint is set', async () => {
    const c = new TelemetryClient({ enabled: true, appVersion: '0.1.0' });
    c.record({ type: 'session_start', sessionId: 's1', timestamp: 0 });
    const r = await c.flush();
    expect(r.ok).toBe(true);
    expect(c.pendingCount()).toBe(0);
  });

  it('sends to endpoint and clears on success', async () => {
    const received: unknown[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      received.push({ url, body: init?.body });
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    try {
      const c = new TelemetryClient({
        enabled: true,
        endpoint: 'https://example.invalid/v1/events',
        appVersion: '0.1.0',
      });
      c.record({ type: 'session_start', sessionId: 's1', timestamp: 0 });
      const r = await c.flush();
      expect(r.ok).toBe(true);
      expect(c.pendingCount()).toBe(0);
      expect(received.length).toBe(1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('strips out non-allowlisted fields (privacy)', () => {
    const c = new TelemetryClient({ enabled: true, appVersion: '0.1.0' });
    const ev = {
      type: 'tool_call' as const,
      sessionId: 's1',
      timestamp: 0,
      toolName: 'read',
      // These would be stripped by the allowlist:
      content: 'leaked content',
      env: { SECRET: 'leak' },
    };
    c.record(ev);
    const pending = (c as unknown as { buffer: Array<Record<string, unknown>> }).buffer;
    expect(pending[0]?.content).toBeUndefined();
    expect(pending[0]?.env).toBeUndefined();
    expect(pending[0]?.toolName).toBe('read');
  });
});
