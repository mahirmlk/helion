import { classifyMcpConfigSource } from '@helion/mcp';

export type McpStartDecision = { action: 'start' } | { action: 'skip'; reason: string };

export function shouldStartMcp(opts: {
  configPath: string | null;
  explicit: boolean;
  cwd: string;
  allowProjectMcp: boolean;
}): McpStartDecision {
  if (opts.configPath === null) return { action: 'start' };
  if (opts.explicit) return { action: 'start' };
  const source = classifyMcpConfigSource(opts.configPath, opts.cwd);
  if (source === 'project' && !opts.allowProjectMcp) {
    return {
      action: 'skip',
      reason:
        'project MCP config is disabled by default; set HELION_ALLOW_PROJECT_MCP=1 to enable project-sourced MCP servers',
    };
  }
  return { action: 'start' };
}
