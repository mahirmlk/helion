import type { McpRegistry } from '@helion/mcp';
import { describe, expect, it } from 'vitest';
import { type McpSummary, formatMcpList, summarizeRegistry } from '../src/commands/mcp.js';

function makeFakeRegistry(summaries: McpSummary[]): McpRegistry {
  return {
    list: () =>
      summaries.map((s) => ({
        serverId: s.serverId,
        status: s.status,
        info: s.info,
        tools: s.tools.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: { type: 'object' as const },
        })),
        client: {} as never,
        supervisor: {} as never,
      })),
  } as unknown as McpRegistry;
}

describe('summarizeRegistry', () => {
  it('produces helion tool names with the mcp_<server>_<tool> pattern', () => {
    const reg = makeFakeRegistry([
      {
        serverId: 'github',
        status: 'connected',
        info: { name: 'github', version: '0.0.1' },
        tools: [
          {
            name: 'create_issue',
            description: 'create an issue',
            helionName: 'mcp_github_create_issue',
          },
        ],
      },
    ]);
    const out = summarizeRegistry(reg);
    expect(out[0]?.tools[0]?.helionName).toBe('mcp_github_create_issue');
  });
});

describe('formatMcpList', () => {
  it('returns a help message when no servers are loaded', () => {
    expect(formatMcpList([])).toContain('no MCP servers loaded');
  });

  it('shows server version and status', () => {
    const text = formatMcpList([
      {
        serverId: 'demo',
        status: 'connected',
        info: { name: 'demo', version: '1.2.3' },
        tools: [],
      },
    ]);
    expect(text).toContain('demo');
    expect(text).toContain('v1.2.3');
    expect(text).toContain('connected');
  });

  it('lists every tool with its helion name', () => {
    const text = formatMcpList([
      {
        serverId: 'fs',
        status: 'connected',
        info: { name: 'fs', version: '0' },
        tools: [
          { name: 'read', description: 'read a file', helionName: 'mcp_fs_read' },
          { name: 'write', description: 'write a file', helionName: 'mcp_fs_write' },
        ],
      },
    ]);
    expect(text).toContain('mcp_fs_read');
    expect(text).toContain('mcp_fs_write');
    expect(text).toContain('read a file');
  });

  it('marks a server with no tools clearly', () => {
    const text = formatMcpList([
      {
        serverId: 'empty',
        status: 'connected',
        info: null,
        tools: [],
      },
    ]);
    expect(text).toContain('empty');
    expect(text).toContain('(no tools)');
  });
});
