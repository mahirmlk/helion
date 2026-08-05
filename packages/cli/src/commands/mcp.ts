import type { McpRegistry, RegisteredMcpServer } from '@helion/mcp';

export type McpSummary = {
  serverId: string;
  status: RegisteredMcpServer['status'];
  info: RegisteredMcpServer['info'];
  tools: { name: string; description: string; helionName: string }[];
};

export function summarizeRegistry(registry: McpRegistry): McpSummary[] {
  return registry.list().map((server) => ({
    serverId: server.serverId,
    status: server.status,
    info: server.info,
    tools: server.tools.map((t) => ({
      name: t.name,
      description: t.description,
      helionName: `mcp_${server.serverId}_${t.name}`.replace(/[^a-zA-Z0-9_]/g, '_'),
    })),
  }));
}

export function formatMcpList(summaries: McpSummary[]): string {
  if (summaries.length === 0) {
    return '(no MCP servers loaded — drop a mcp.json into the project root)';
  }
  const lines: string[] = [];
  for (const s of summaries) {
    const version = s.info ? ` v${s.info.version}` : '';
    lines.push(`${s.serverId}${version}  [${s.status}]`);
    if (s.tools.length === 0) {
      lines.push('  (no tools)');
      continue;
    }
    for (const t of s.tools) {
      const desc = t.description ? ` — ${t.description}` : '';
      lines.push(`  ${t.helionName}${desc}`);
    }
  }
  return lines.join('\n');
}
