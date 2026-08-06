import { describe, expect, it } from 'vitest';
import { formatToolName, mcpToolToHelion, stringifyToolResult } from '../src/adapter.js';
import type { McpClient } from '../src/client.js';
import type { McpToolDescriptor, McpToolResult } from '../src/types.js';

function fakeClient(result: McpToolResult): McpClient {
  return {
    callTool: async (name: string, _args: unknown): Promise<McpToolResult> => {
      void name;
      return result;
    },
  } as unknown as McpClient;
}

describe('formatToolName', () => {
  it('joins server and tool with the mcp_ prefix', () => {
    expect(formatToolName('github', 'create_issue')).toBe('mcp_github_create_issue');
  });

  it('replaces non-identifier characters with underscores', () => {
    expect(formatToolName('my server', 'read-file')).toBe('mcp_my_server_read_file');
  });
});

describe('stringifyToolResult', () => {
  it('joins text content with newlines', () => {
    const out = stringifyToolResult({
      content: [
        { type: 'text', text: 'first' },
        { type: 'text', text: 'second' },
      ],
      isError: false,
    });
    expect(out).toBe('first\nsecond');
  });

  it('mentions attached images and audio', () => {
    const out = stringifyToolResult({
      content: [
        { type: 'text', text: 'ok' },
        { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' },
        { type: 'audio', data: 'aGVsbG8=', mimeType: 'audio/mpeg' },
      ],
      isError: false,
    });
    expect(out).toContain('ok');
    expect(out).toContain('1 image attached');
    expect(out).toContain('1 audio attached');
  });

  it('returns empty string for an empty content list', () => {
    expect(stringifyToolResult({ content: [], isError: false })).toBe('');
  });

  it('throws when isError is true', () => {
    expect(() =>
      stringifyToolResult({
        content: [{ type: 'text', text: 'broken' }],
        isError: true,
      }),
    ).toThrow(/broken/);
  });
});

describe('mcpToolToHelion', () => {
  it('wraps a tool with the mcp_<server>_<name> pattern', () => {
    const descriptor: McpToolDescriptor = {
      name: 'echo',
      description: 'echo a value',
      inputSchema: {
        type: 'object',
        properties: { value: { type: 'string' } },
        required: ['value'],
      },
    };
    const tool = mcpToolToHelion({
      client: fakeClient({ content: [{ type: 'text', text: 'ok' }], isError: false }),
      descriptor,
      serverId: 'demo',
    });
    expect(tool.name).toBe('mcp_demo_echo');
    expect(tool.description).toContain('echo a value');
    expect(tool.tags).toContain('mcp');
    expect(tool.tags).toContain('mcp:demo');
  });

  it('execute calls the underlying client and stringifies the result', async () => {
    const descriptor: McpToolDescriptor = {
      name: 'echo',
      description: 'echo',
      inputSchema: { type: 'object' },
    };
    const calls: Array<{ name: string; args: unknown }> = [];
    const tool = mcpToolToHelion({
      client: {
        callTool: async (name: string, args: unknown) => {
          calls.push({ name, args });
          return { content: [{ type: 'text', text: 'pong' }], isError: false };
        },
      } as unknown as McpClient,
      descriptor,
      serverId: 'demo',
    });
    const out = await tool.execute(
      { value: 'ping' },
      {
        cwd: process.cwd(),
        env: {},
        abortSignal: new AbortController().signal,
        permissions: { check: () => 'allow' },
      },
    );
    expect(out).toBe('pong');
    expect(calls).toEqual([{ name: 'echo', args: { value: 'ping' } }]);
  });

  it('execute surfaces errors from the server', async () => {
    const descriptor: McpToolDescriptor = {
      name: 'broken',
      description: '',
      inputSchema: { type: 'object' },
    };
    const tool = mcpToolToHelion({
      client: fakeClient({ content: [{ type: 'text', text: 'bad' }], isError: true }),
      descriptor,
      serverId: 'demo',
    });
    await expect(
      tool.execute(
        {},
        {
          cwd: process.cwd(),
          env: {},
          abortSignal: new AbortController().signal,
          permissions: { check: () => 'allow' },
        },
      ),
    ).rejects.toThrow(/bad/);
  });

  it('forwards toolTimeoutMs to the client so the request is actually canceled', async () => {
    const descriptor: McpToolDescriptor = {
      name: 'echo',
      description: 'echo',
      inputSchema: { type: 'object' },
    };
    const seen: Array<{ name: string; timeout?: number }> = [];
    const tool = mcpToolToHelion({
      client: {
        callTool: async (name: string, _args: unknown, timeoutMs?: number) => {
          seen.push({ name, timeout: timeoutMs });
          return { content: [{ type: 'text', text: 'ok' }], isError: false };
        },
      } as unknown as McpClient,
      descriptor,
      serverId: 'demo',
      toolTimeoutMs: 1234,
    });
    await tool.execute(
      {},
      {
        cwd: process.cwd(),
        env: {},
        abortSignal: new AbortController().signal,
        permissions: { check: () => 'allow' },
      },
    );
    expect(seen[0]).toEqual({ name: 'echo', timeout: 1234 });
  });
});
