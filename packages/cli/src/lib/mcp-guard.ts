import { type McpConfig, type McpConfigOrigin, classifyMcpConfigSource } from '@helion/mcp';

export type McpStartDecision = { action: 'start' } | { action: 'skip'; reason: string };

export function shouldStartMcp(opts: {
  configPath: string | null;
  explicit: boolean;
  cwd: string;
  projectTrustFingerprint?: string;
  approvedProjectTrustFingerprint?: string;
}): McpStartDecision {
  if (opts.configPath === null) return { action: 'start' };
  if (opts.explicit) return { action: 'start' };
  const source = classifyMcpConfigSource(opts.configPath, opts.cwd);
  if (
    source === 'project' &&
    (!opts.projectTrustFingerprint ||
      opts.approvedProjectTrustFingerprint !== opts.projectTrustFingerprint)
  ) {
    return {
      action: 'skip',
      reason: `project MCP config or resolved environment values are untrusted or changed; review the config and resolved server settings, then set HELION_TRUST_PROJECT_MCP_SHA256=${opts.projectTrustFingerprint ?? '<fingerprint unavailable>'} to approve them for this workspace`,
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

/**
 * Origin-aware split for merged configs: when the project contribution is
 * not trusted, only the user/explicit servers start and the project
 * server names are reported as skipped. `loadMcpConfig` already strips
 * the loopback opt-in per origin; `stripProjectLocalhostOptIns` repeats
 * it here as defense in depth for configs built by other paths.
 */
export function splitMcpConfigByTrust(
  config: McpConfig,
  serverOrigins: Record<string, McpConfigOrigin>,
  opts: { projectTrusted: boolean },
): { trusted: McpConfig; skippedProject: string[] } {
  if (opts.projectTrusted) {
    return { trusted: stripProjectLocalhostOptIns(config, serverOrigins), skippedProject: [] };
  }
  const servers: McpConfig['servers'] = {};
  const skippedProject: string[] = [];
  for (const [name, server] of Object.entries(config.servers)) {
    if (serverOrigins[name] === 'project') {
      skippedProject.push(name);
      continue;
    }
    servers[name] = server;
  }
  return {
    trusted: { servers: stripProjectLocalhostOptIns({ servers }, serverOrigins).servers },
    skippedProject,
  };
}

export function stripProjectLocalhostOptIns(
  config: McpConfig,
  serverOrigins: Record<string, McpConfigOrigin>,
): McpConfig {
  const servers: McpConfig['servers'] = {};
  for (const [name, server] of Object.entries(config.servers)) {
    if (
      serverOrigins[name] === 'project' &&
      server.type !== 'stdio' &&
      server.allowLocalhost === true
    ) {
      const { allowLocalhost: _ignored, ...rest } = server;
      servers[name] = rest;
      continue;
    }
    servers[name] = server;
  }
  return { servers };
}
