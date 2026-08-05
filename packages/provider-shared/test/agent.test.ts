import { HttpsAgent } from 'agentkeepalive';
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT, createPooledAgent } from '../src/index.js';

describe('createPooledAgent', () => {
  it('returns a keep-alive HttpsAgent by default', () => {
    const agent = createPooledAgent();
    expect(agent).toBeInstanceOf(HttpsAgent);
    expect(agent.options.keepAlive).toBe(true);
    expect(agent.options.maxSockets).toBe(10);
    expect(agent.options.keepAliveMsecs).toBe(30_000);
  });

  it('lets options override pool defaults', () => {
    const agent = createPooledAgent({ maxSockets: 3, keepAliveMsecs: 60_000, keepAlive: false });
    expect(agent.options.maxSockets).toBe(3);
    expect(agent.options.keepAliveMsecs).toBe(60_000);
    expect(agent.options.keepAlive).toBe(false);
  });

  it('produces a fresh agent per call', () => {
    expect(createPooledAgent()).not.toBe(createPooledAgent());
  });
});

describe('DEFAULT_AGENT', () => {
  it('is a shared keep-alive HttpsAgent', () => {
    expect(DEFAULT_AGENT).toBeInstanceOf(HttpsAgent);
    expect(DEFAULT_AGENT.options.keepAlive).toBe(true);
  });
});
