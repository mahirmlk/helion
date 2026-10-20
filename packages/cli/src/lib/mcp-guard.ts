import { type McpConfig, classifyMcpConfigSource } from '@helion/mcp';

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

/**
 * Strip the `allowLocalhost` opt-in from a project-sourced MCP config.
 *
 * A checked-in `mcp.json` must not be able to point the agent at a service
 * on the machine's loopback interface — that is an SSRF primitive, and it
 * is exactly the kind of authority a repository must not be able to grant
 * itself. The opt-in is only honoured for the user's own config and for a
 * config passed explicitly with `--mcp-config`.
 */
export function stripUntrustedLocalhostOptIn(
  config: McpConfig,
  opts: { configPath: string | null; explicit: boolean; cwd: string },
): McpConfig {
  if (opts.configPath === null || opts.explicit) return config;
  if (classifyMcpConfigSource(opts.configPath, opts.cwd) !== 'project') return config;
  const servers: McpConfig['servers'] = {};
  for (const [name, server] of Object.entries(config.servers)) {
    if (server.type === 'stdio' || server.allowLocalhost !== true) {
      servers[name] = server;
      continue;
    }
    const { allowLocalhost: _ignored, ...rest } = server;
    servers[name] = rest;
  }
  return { servers };
}
