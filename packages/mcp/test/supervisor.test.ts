import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpClient } from '../src/client.js';
import { McpSupervisor } from '../src/supervisor.js';
import type { McpServerStatus, McpToolDescriptor } from '../src/types.js';

function makeFake(
  initial: McpServerStatus,
  failOnStart = false,
): {
  client: McpClient;
  startFn: ReturnType<typeof vi.fn>;
  stopFn: ReturnType<typeof vi.fn>;
  emitStatus: (s: McpServerStatus) => void;
} {
  let status: McpServerStatus = initial;
  const handlers: Array<(s: McpServerStatus) => void> = [];
  const startFn = vi.fn(async () => {
    if (failOnStart) throw new Error('boom');
    status = 'connected';
    for (const h of handlers) h('connected');
  });
  const stopFn = vi.fn(async () => {
    status = 'idle';
    for (const h of handlers) h('idle');
  });
  const client: McpClient = {
    start: startFn,
    stop: stopFn,
    getStatus: () => status,
    getServerInfo: () => null,
    getTools: () => [] as McpToolDescriptor[],
    callTool: async () => ({ content: [], isError: false }),
    refreshTools: async () => [],
  } as unknown as McpClient;
  (client as unknown as { onStatusChange: (s: McpServerStatus) => void }).onStatusChange = (s) => {
    handlers.push(() => undefined);
    void s;
  };
  Object.defineProperty(client, 'onStatusChange', {
    get() {
      return undefined;
    },
    set(fn: (s: McpServerStatus) => void) {
      handlers.push(fn);
    },
    configurable: true,
  });
  return {
    client,
    startFn,
    stopFn,
    emitStatus: (s) => {
      status = s;
      for (const h of handlers) h(s);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('McpSupervisor', () => {
  it('starts the underlying client and reports status events', async () => {
    const events: Array<{ type: string; status?: string }> = [];
    const { client, startFn } = makeFake('idle');
    const sup = new McpSupervisor({
      serverId: 'a',
      server: { type: 'stdio', command: 'noop' },
      onEvent: (e) => events.push(e as { type: string; status?: string }),
      maxRetries: 0,
      clientFactory: () => client,
    });
    await sup.start();
    expect(startFn).toHaveBeenCalled();
    const statuses = events.filter((e) => e.type === 'status').map((e) => e.status);
    expect(statuses).toContain('connected');
  });

  it('emits a crash event when start throws', async () => {
    const events: Array<{ type: string }> = [];
    const { client } = makeFake('idle', true);
    const sup = new McpSupervisor({
      serverId: 'a',
      server: { type: 'stdio', command: 'noop' },
      onEvent: (e) => events.push(e as { type: string }),
      maxRetries: 0,
      clientFactory: () => client,
    });
    await sup.start();
    expect(events.find((e) => e.type === 'crash')).toBeDefined();
  });

  it('schedules a reconnect on error after a successful start', async () => {
    const events: Array<{ type: string; status?: string }> = [];
    const { client, startFn, emitStatus } = makeFake('idle');
    const sup = new McpSupervisor({
      serverId: 'a',
      server: { type: 'stdio', command: 'noop' },
      onEvent: (e) => events.push(e as { type: string; status?: string }),
      maxRetries: 2,
      initialBackoffMs: 5,
      maxBackoffMs: 50,
      clientFactory: () => client,
    });
    await sup.start();
    expect(startFn).toHaveBeenCalledTimes(1);
    emitStatus('error');
    expect(events.some((e) => e.type === 'status' && e.status === 'error')).toBe(true);
    await vi.advanceTimersByTimeAsync(20);
    expect(startFn.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('stops and does not reconnect after explicit stop', async () => {
    const events: Array<{ type: string }> = [];
    const { client, emitStatus } = makeFake('idle');
    const sup = new McpSupervisor({
      serverId: 'a',
      server: { type: 'stdio', command: 'noop' },
      onEvent: (e) => events.push(e as { type: string }),
      maxRetries: 2,
      initialBackoffMs: 5,
      maxBackoffMs: 50,
      clientFactory: () => client,
    });
    await sup.start();
    await sup.stop();
    emitStatus('error');
    await vi.advanceTimersByTimeAsync(200);
    expect(events.filter((e) => e.type === 'crash')).toHaveLength(0);
  });

  it('a start failure that also emits status error schedules only one reconnect', async () => {
    // When start() both emits 'error' AND throws, the old code set a second
    // timer from attemptStart's catch, clobbering the one scheduled by
    // handleStatusChange → retries ran out ~2x faster.
    const statusHandlers: Array<(s: McpServerStatus) => void> = [];
    let status: McpServerStatus = 'idle';
    const startFn = vi.fn(async () => {
      status = 'error';
      for (const h of statusHandlers) h('error');
      throw new Error('boom');
    });
    const stopFn = vi.fn(async () => {
      status = 'idle';
      for (const h of statusHandlers) h('idle');
    });
    const client = {
      start: startFn,
      stop: stopFn,
      getStatus: () => status,
      getServerInfo: () => null,
      getTools: () => [] as McpToolDescriptor[],
      callTool: async () => ({ content: [], isError: false }),
      refreshTools: async () => [],
    } as unknown as McpClient;
    Object.defineProperty(client, 'onStatusChange', {
      get: () => undefined,
      set: (fn: (s: McpServerStatus) => void) => statusHandlers.push(fn),
      configurable: true,
    });

    const sup = new McpSupervisor({
      serverId: 'a',
      server: { type: 'stdio', command: 'noop' },
      maxRetries: 10,
      initialBackoffMs: 5,
      maxBackoffMs: 50,
      clientFactory: () => client,
    });
    await sup.start();
    expect(startFn).toHaveBeenCalledTimes(1);

    // First reconnect fires at 5ms. A leaked second timer would fire too and
    // trigger an extra start attempt in the same window.
    await vi.advanceTimersByTimeAsync(4);
    expect(startFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6);
    expect(startFn).toHaveBeenCalledTimes(2);
  });
});
