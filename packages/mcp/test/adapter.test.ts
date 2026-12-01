import { permissionArgumentsDigest } from '@helion/agent-core';
import { describe, expect, it } from 'vitest';
import {
  formatMcpToolResult,
  formatToolName,
  mcpToolToHelion,
  toToolResult,
} from '../src/adapter.js';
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

describe('formatMcpToolResult', () => {
  it('joins text content with newlines', () => {
    const out = formatMcpToolResult({
      content: [
        { type: 'text', text: 'first' },
        { type: 'text', text: 'second' },
      ],
      isError: false,
    });
    expect(out).toBe('first\nsecond');
  });

  it('mentions attached images and audio', () => {
    const out = formatMcpToolResult({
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
    expect(formatMcpToolResult({ content: [], isError: false })).toBe('');
  });
});

describe('toToolResult', () => {
  it('maps isError to a structured error result', () => {
    const out = toToolResult({ content: [{ type: 'text', text: 'broken' }], isError: true });
    expect(out.type).toBe('error');
  });

  it('maps a lone image to a structured image result', () => {
    const out = toToolResult({
      content: [{ type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' }],
      isError: false,
    });
    expect(out.type).toBe('image');
  });

  it('flattens mixed content to text', () => {
    const out = toToolResult({
      content: [
        { type: 'text', text: 'ok' },
        { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' },
      ],
      isError: false,
    });
    expect(out.type).toBe('text');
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
        permissions: { check: async () => 'allow' },
      },
    );
    expect(out).toEqual({ type: 'text', content: 'pong' });
    expect(calls).toEqual([{ name: 'echo', args: { value: 'ping' } }]);
  });

  it('refuses arguments that differ from the approved MCP call', async () => {
    const descriptor: McpToolDescriptor = {
      name: 'echo',
      description: 'echo',
      inputSchema: { type: 'object' },
    };
    let called = false;
    const tool = mcpToolToHelion({
      client: {
        callTool: async () => {
          called = true;
          return { content: [], isError: false };
        },
      } as unknown as McpClient,
      descriptor,
      serverId: 'demo',
    });
    const approvedArgs = { value: 'approved' };
    const result = await tool.execute(
      { value: 'tampered' },
      {
        cwd: process.cwd(),
        env: {},
        abortSignal: new AbortController().signal,
        permissions: { check: async () => 'allow' },
        approvedActions: [
          {
            kind: 'other',
            tool: tool.name,
            origin: 'mcp',
            source: 'demo',
            args: approvedArgs,
            argsDigest: permissionArgumentsDigest(approvedArgs),
          },
        ],
        authorizeEffect: async () => true,
      },
    );
    expect(called).toBe(false);
    expect(result).toEqual({
      type: 'error',
      message: 'authorization expired or was revoked before the MCP call',
    });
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
    const out = await tool.execute(
      {},
      {
        cwd: process.cwd(),
        env: {},
        abortSignal: new AbortController().signal,
        permissions: { check: async () => 'allow' },
      },
    );
    expect(out).toEqual({ type: 'error', message: 'bad' });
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
        permissions: { check: async () => 'allow' },
      },
    );
    expect(seen[0]).toEqual({ name: 'echo', timeout: 1234 });
  });

  it('forwards the run abort signal so an aborted run cancels the call (IMP-012)', async () => {
    const descriptor: McpToolDescriptor = {
      name: 'slow',
      description: 'slow',
      inputSchema: { type: 'object' },
    };
    const seen: Array<{ signal?: AbortSignal }> = [];
    const tool = mcpToolToHelion({
      client: {
        callTool: async (
          _name: string,
          _args: unknown,
          _timeoutMs?: number,
          signal?: AbortSignal,
        ) => {
          seen.push({ signal });
          return { content: [{ type: 'text', text: 'ok' }], isError: false };
        },
      } as unknown as McpClient,
      descriptor,
      serverId: 'demo',
    });
    const controller = new AbortController();
    await tool.execute(
      {},
      {
        cwd: process.cwd(),
        env: {},
        abortSignal: controller.signal,
        permissions: { check: async () => 'allow' },
      },
    );
    expect(seen[0]?.signal).toBe(controller.signal);
  });
});
