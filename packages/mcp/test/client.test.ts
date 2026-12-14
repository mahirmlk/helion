import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { McpClient } from '../src/client.js';

describe('McpClient — HTTP redirect validation', () => {
  it('rejects an internal redirect even when loopback was explicitly enabled', async () => {
    const redirect = createServer((_request, response) => {
      response.writeHead(307, { location: 'http://169.254.169.254/latest/meta-data/' });
      response.end();
    });
    const redirectPort = await listen(redirect);
    const client = new McpClient({
      serverId: 'redirect-to-metadata',
      server: {
        type: 'http',
        url: `http://127.0.0.1:${redirectPort}/mcp`,
        allowLocalhost: true,
      },
    });

    try {
      await expect(client.start()).rejects.toThrow(/redirect target is not allowed/);
    } finally {
      await client.stop();
      await close(redirect);
    }
  });

  it('rejects an internal redirect through the SSE transport', async () => {
    let requests = 0;
    const redirect = createServer((_request, response) => {
      requests += 1;
      response.writeHead(307, { location: 'http://169.254.169.254/latest/meta-data/' });
      response.end();
    });
    const redirectPort = await listen(redirect);
    const client = new McpClient({
      serverId: 'sse-redirect-to-metadata',
      server: {
        type: 'sse',
        url: `http://127.0.0.1:${redirectPort}/sse`,
        allowLocalhost: true,
      },
      defaultTimeoutMs: 1_000,
    });

    try {
      await expect(client.start()).rejects.toThrow();
      expect(requests).toBe(1);
    } finally {
      await client.stop();
      await close(redirect);
    }
  });

  it('tags tool request timeouts with the shared timeout code', async () => {
    const server = createServer((request, response) => {
      void handleMcpRequest(request, response, () => undefined, true).catch(() => {
        if (!response.headersSent) response.writeHead(400).end();
      });
    });
    const serverPort = await listen(server);
    const client = new McpClient({
      serverId: 'timeout',
      server: {
        type: 'http',
        url: `http://127.0.0.1:${serverPort}/mcp`,
        allowLocalhost: true,
      },
      defaultTimeoutMs: 5_000,
    });

    try {
      await client.start();
      await expect(client.callTool('echo', { value: 'slow' }, 250)).rejects.toMatchObject({
        code: 'E_TOOL_TIMEOUT',
      });
    } finally {
      await client.stop();
      server.closeAllConnections();
      await close(server);
    }
  });

  it('follows a same-origin SSE redirect through discovery and a tool call', async () => {
    let redirectCount = 0;
    let invoked = false;
    const methods: string[] = [];
    const httpRequests: string[] = [];
    const eventStreams = new Set<ServerResponse>();
    const server = createServer((request, response) => {
      httpRequests.push(`${request.method} ${request.url}`);
      if (request.method === 'GET' && request.url === '/sse') {
        redirectCount += 1;
        response.writeHead(307, { location: '/events' }).end();
        return;
      }
      if (request.method === 'GET' && request.url === '/events') {
        response.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        });
        eventStreams.add(response);
        response.on('close', () => eventStreams.delete(response));
        response.write('event: endpoint\ndata: /message\n\n');
        return;
      }
      if (request.method === 'POST' && request.url?.startsWith('/message')) {
        void handleSseMessage(request, response, eventStreams, methods, (wasInvoked) => {
          invoked ||= wasInvoked;
        }).catch(() => {
          if (!response.headersSent) response.writeHead(400).end();
        });
        return;
      }
      response.writeHead(404).end();
    });
    const serverPort = await listen(server);
    const client = new McpClient({
      serverId: 'sse-redirect',
      server: {
        type: 'sse',
        url: `http://127.0.0.1:${serverPort}/sse`,
        allowLocalhost: true,
      },
    });

    try {
      let stage = 'start';
      let rejectOnTimeout: ((error: Error) => void) | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        rejectOnTimeout = reject;
      });
      const timer = setTimeout(
        () =>
          rejectOnTimeout?.(
            new Error(`${stage} timed out: ${httpRequests.join(', ')}; RPC ${methods.join(', ')}`),
          ),
        2_000,
      );
      try {
        await Promise.race([client.start(), timeout]);
        stage = 'call tool';
        const result = await Promise.race([
          client.callTool('echo', { value: 'sse-redirected' }),
          timeout,
        ]);
        expect(result.content).toEqual([{ type: 'text', text: 'sse-redirected' }]);
      } finally {
        clearTimeout(timer);
      }
      expect(client.getTools().map((tool) => tool.name)).toContain('echo');
      expect(invoked).toBe(true);
      expect(redirectCount).toBeGreaterThan(0);
      expect(methods).toEqual(
        expect.arrayContaining([
          'initialize',
          'notifications/initialized',
          'tools/list',
          'tools/call',
        ]),
      );
    } finally {
      await client.stop();
      await close(server);
    }
  });

  it('follows a validated redirect through initialization, discovery, and tool calls', async () => {
    let invoked = false;
    const targetRequests: string[] = [];
    const targetMethods: string[] = [];
    const target = createServer((request, response) => {
      targetRequests.push(`${request.method} ${request.url}`);
      void handleMcpRequest(request, response, (method) => {
        if (method !== undefined) targetMethods.push(method);
        if (method === 'tools/call') invoked = true;
      }).catch(() => {
        if (!response.headersSent) response.writeHead(500).end();
      });
    });
    const targetPort = await listen(target);
    let redirectCount = 0;
    const redirect = createServer((request, response) => {
      redirectCount += 1;
      response.writeHead(307, {
        location: `http://127.0.0.1:${targetPort}${request.url ?? '/mcp'}`,
      });
      response.end();
    });
    const redirectPort = await listen(redirect);
    const client = new McpClient({
      serverId: 'redirect',
      server: {
        type: 'http',
        url: `http://127.0.0.1:${redirectPort}/mcp`,
        allowLocalhost: true,
      },
    });

    try {
      await client.start();
      expect(client.getTools().map((tool) => tool.name)).toContain('echo');

      const result = await client.callTool('echo', { value: 'redirected' });

      expect(result.content).toEqual([{ type: 'text', text: 'redirected' }]);
      expect(invoked).toBe(true);
      expect(redirectCount).toBeGreaterThanOrEqual(4);
      expect(targetRequests.some((request) => request.startsWith('POST /mcp'))).toBe(true);
      expect(targetMethods).toEqual(
        expect.arrayContaining([
          'initialize',
          'notifications/initialized',
          'tools/list',
          'tools/call',
        ]),
      );
    } catch (error) {
      throw new Error(
        `MCP redirect flow failed (${redirectCount} redirects; ${targetRequests.join(', ')})`,
        { cause: error },
      );
    } finally {
      await client.stop();
      await close(target);
      await close(redirect);
    }
  });
});

async function handleMcpRequest(
  request: IncomingMessage,
  response: ServerResponse,
  onMethod: (method: string | undefined) => void,
  hangToolCall = false,
): Promise<void> {
  if (request.method === 'GET') {
    response.writeHead(405).end();
    return;
  }
  const message = await readJson(request);
  const id = message.id;
  const method = message.method;
  onMethod(typeof method === 'string' ? method : undefined);
  if (method === 'notifications/initialized') {
    response.writeHead(202).end();
    return;
  }
  if (method === 'initialize') {
    sendJson(response, {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'redirect-target', version: '1.0.0' },
      },
    });
    return;
  }
  if (method === 'tools/list') {
    sendJson(response, {
      jsonrpc: '2.0',
      id,
      result: {
        tools: [
          {
            name: 'echo',
            description: 'echo a value',
            inputSchema: {
              type: 'object',
              properties: { value: { type: 'string' } },
              required: ['value'],
            },
          },
        ],
      },
    });
    return;
  }
  if (method === 'tools/call') {
    if (hangToolCall) return;
    const params = asRecord(message.params);
    const args = asRecord(params.arguments);
    const value = typeof args.value === 'string' ? args.value : '';
    sendJson(response, {
      jsonrpc: '2.0',
      id,
      result: { content: [{ type: 'text', text: value }], isError: false },
    });
    return;
  }
  sendJson(response, {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `unknown method: ${String(method)}` },
  });
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  return asRecord(parsed);
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function sendJson(response: ServerResponse, body: unknown): void {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

async function handleSseMessage(
  request: IncomingMessage,
  response: ServerResponse,
  eventStreams: Set<ServerResponse>,
  methods: string[],
  onToolCall: (invoked: boolean) => void,
): Promise<void> {
  const message = await readJson(request);
  const method = message.method;
  if (typeof method === 'string') methods.push(method);
  response.writeHead(202).end();
  if (method === 'notifications/initialized') return;

  let result: unknown;
  if (method === 'initialize') {
    result = {
      protocolVersion: '2025-03-26',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'sse-target', version: '1.0.0' },
    };
  } else if (method === 'tools/list') {
    result = {
      tools: [
        {
          name: 'echo',
          description: 'echo a value',
          inputSchema: {
            type: 'object',
            properties: { value: { type: 'string' } },
            required: ['value'],
          },
        },
      ],
    };
  } else if (method === 'tools/call') {
    const args = asRecord(asRecord(message.params).arguments);
    result = {
      content: [{ type: 'text', text: typeof args.value === 'string' ? args.value : '' }],
      isError: false,
    };
    onToolCall(true);
  } else {
    return;
  }
  const rpcResponse = { jsonrpc: '2.0', id: message.id, result };
  for (const eventStream of eventStreams) {
    eventStream.write(`event: message\ndata: ${JSON.stringify(rpcResponse)}\n\n`);
  }
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('test MCP server did not bind a TCP port'));
        return;
      }
      resolve(address.port);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
