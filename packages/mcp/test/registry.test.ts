import { permissionArgumentsDigest, stringifyToolResult } from '@helion/agent-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpClient } from '../src/client.js';
import type { McpServer, McpStdioServer } from '../src/config.js';
import { McpRegistry } from '../src/registry.js';
import type { McpServerStatus, McpToolDescriptor } from '../src/types.js';

function fakeClient(
  serverId: string,
  tools: McpToolDescriptor[],
  status: McpServerStatus = 'connected',
  captureStatus?: (emit: (next: McpServerStatus) => void) => void,
): McpClient {
  let s: McpServerStatus = status;
  const handlers: Array<(next: McpServerStatus) => void> = [];
  const emitStatus = (next: McpServerStatus): void => {
    s = next;
    for (const handler of handlers) handler(next);
  };
  const client = {
    getStatus: () => s,
    getServerInfo: () => ({ name: serverId, version: '0.0.0' }),
    getTools: () => tools.slice(),
    refreshTools: async () => tools.slice(),
    start: async () => {
      s = 'connected';
      for (const h of handlers) h('connected');
    },
    stop: async () => {
      s = 'idle';
      for (const h of handlers) h('idle');
    },
    callTool: async (name: string, _args: unknown) => ({
      content: [{ type: 'text' as const, text: `called ${serverId}/${name}` }],
      isError: false,
    }),
  } as unknown as McpClient;
  Object.defineProperty(client, 'onStatusChange', {
    get() {
      return undefined;
    },
    set(fn: (next: McpServerStatus) => void) {
      handlers.push(fn);
    },
    configurable: true,
  });
  captureStatus?.(emitStatus);
  return client;
}

function makeServer(): McpServer {
  return { type: 'stdio', command: 'noop' } satisfies McpStdioServer;
}

describe('McpRegistry', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it('starts a server, indexes its tools, and exposes them', async () => {
    const reg = new McpRegistry({
      maxRetries: 0,
      clientFactory: (id) =>
        fakeClient(id, [{ name: 'foo', description: 'foo tool', inputSchema: { type: 'object' } }]),
    });
    await reg.startServer('demo', makeServer());
    expect(reg.list()).toHaveLength(1);
    const tools = reg.tools();
    expect(tools).toHaveLength(1);
    expect(tools[0]?.name).toBe('mcp_demo_foo');
    expect(tools[0]?.description).toContain('[demo]');
    await reg.stopAll();
  });

  it('removes tools while a server is unavailable and re-advertises them on reconnect', async () => {
    let emitStatus: ((next: McpServerStatus) => void) | undefined;
    const reg = new McpRegistry({
      maxRetries: 0,
      onEvent: (event) => {
        if (event.type === 'status' && event.status === 'error') {
          expect(reg.tools()).toHaveLength(0);
        }
      },
      clientFactory: (id) =>
        fakeClient(
          id,
          [{ name: 'foo', description: 'foo tool', inputSchema: { type: 'object' } }],
          'idle',
          (emit) => {
            emitStatus = emit;
          },
        ),
    });
    await reg.startServer('demo', makeServer());
    expect(reg.tools()).toHaveLength(1);

    emitStatus?.('error');
    expect(reg.tools()).toHaveLength(0);
    expect(reg.getHelionTool('mcp_demo_foo')).toBeUndefined();
    expect(reg.get('demo')?.tools).toEqual([]);

    emitStatus?.('connected');
    expect(reg.tools()).toHaveLength(1);
    expect(reg.getHelionTool('mcp_demo_foo')).toBeDefined();
    await reg.stopAll();
  });

  it('calls the underlying client when the helion tool is executed', async () => {
    const reg = new McpRegistry({
      maxRetries: 0,
      clientFactory: (id) =>
        fakeClient(id, [{ name: 'echo', description: '', inputSchema: { type: 'object' } }]),
    });
    await reg.startServer('s', makeServer());
    const tool = reg.getHelionTool('mcp_s_echo');
    expect(tool).toBeDefined();
    const args = { msg: 'hi' };
    const out = await tool!.execute(args, {
      cwd: process.cwd(),
      env: {},
      abortSignal: new AbortController().signal,
      permissions: { check: async () => 'allow' },
      approvedActions: [
        {
          kind: 'other',
          tool: tool!.name,
          origin: 'mcp',
          ...(tool!.source !== undefined ? { source: tool!.source } : {}),
          args,
          argsDigest: permissionArgumentsDigest(args),
        },
      ],
      authorizeEffect: async () => true,
    });
    expect(stringifyToolResult(out)).toBe('called s/echo');
    await reg.stopAll();
  });

  it('rejects duplicate server ids', async () => {
    const reg = new McpRegistry({
      maxRetries: 0,
      clientFactory: (id) => fakeClient(id, []),
    });
    await reg.startServer('a', makeServer());
    await expect(reg.startServer('a', makeServer())).rejects.toThrow(/already registered/);
    await reg.stopAll();
  });

  it('rejects normalized tool-name collisions without replacing the existing server tool', async () => {
    const reg = new McpRegistry({
      maxRetries: 0,
      clientFactory: (id) =>
        fakeClient(id, [{ name: 'read_file', description: id, inputSchema: { type: 'object' } }]),
    });
    await reg.startServer('a-b', makeServer());

    await expect(reg.startServer('a_b', makeServer())).rejects.toThrow(/tool name collision/);

    expect(reg.tools()).toHaveLength(1);
    expect(reg.getHelionTool('mcp_a_b_read_file')?.description).toContain('[a-b]');
    expect(reg.get('a_b')).toBeUndefined();
    await reg.stopAll();
  });

  it('rejects collisions between tools from the same server before indexing either one', async () => {
    const reg = new McpRegistry({
      maxRetries: 0,
      clientFactory: (id) =>
        fakeClient(id, [
          { name: 'read-file', description: 'hyphen', inputSchema: { type: 'object' } },
          { name: 'read_file', description: 'underscore', inputSchema: { type: 'object' } },
        ]),
    });

    await expect(reg.startServer('demo', makeServer())).rejects.toThrow(/tool name collision/);
    expect(reg.tools()).toHaveLength(0);
    expect(reg.get('demo')).toBeUndefined();
  });

  it('returns undefined for unknown tool lookups', () => {
    const reg = new McpRegistry();
    expect(reg.getHelionTool('mcp_x_y')).toBeUndefined();
    expect(reg.getHelionTool('mcp_x_y') ?? null).toBeNull();
  });

  it('stopAll clears supervisors and tools', async () => {
    const reg = new McpRegistry({
      maxRetries: 0,
      clientFactory: (id) => fakeClient(id, []),
    });
    await reg.startServer('a', makeServer());
    expect(reg.list()).toHaveLength(1);
    await reg.stopAll();
    expect(reg.list()).toHaveLength(0);
    expect(reg.tools()).toHaveLength(0);
  });

  it('a failed start does not leave a stuck registration behind', async () => {
    const reg = new McpRegistry({
      maxRetries: 0,
      clientFactory: () => {
        throw new Error('boom');
      },
    });
    await expect(reg.startServer('a', makeServer())).rejects.toThrow('boom');
    expect(reg.list()).toHaveLength(0);
    // A later start with a working factory succeeds for the same id.
    const reg2 = new McpRegistry({
      maxRetries: 0,
      clientFactory: (id) => fakeClient(id, []),
    });
    await reg2.startServer('a', makeServer());
    expect(reg2.list()).toHaveLength(1);
    await reg2.stopAll();
  });
});
