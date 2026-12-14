import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { projectConfigTrustFingerprint } from '@helion/security';

export type McpStdioServer = {
  type: 'stdio';
  command: string;
  args?: string[];
  env?: Record<string, string>;
};

export type McpHttpServer = {
  type: 'sse' | 'http';
  url: string;
  headers?: Record<string, string>;
  /**
   * Allow a loopback destination (`http://127.0.0.1:…`).
   *
   * A local MCP server is a legitimate setup, but a *project* config must
   * not be able to opt into it — that would let a checked-in `mcp.json`
   * point the agent at an internal service. The opt-in is therefore only
   * honoured for trusted configuration sources (the user's own config, or
   * one passed explicitly with `--mcp-config`).
   */
  allowLocalhost?: boolean;
};

export type McpServer = McpStdioServer | McpHttpServer;

export type McpConfig = {
  servers: Record<string, McpServer>;
};

export type LoadConfigOptions = {
  explicitPath?: string;
  cwd?: string;
  userConfigPath?: string;
  /** Environment used to resolve config references; defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
};

export type McpConfigOrigin = 'project' | 'user' | 'explicit';

export type McpConfigSource = {
  path: string;
  origin: McpConfigOrigin;
};

export type LoadMcpConfigResult = {
  config: McpConfig;
  /** Highest-precedence contributing source, or null when nothing loaded. */
  path: string | null;
  explicit: boolean;
  projectTrustFingerprint?: string;
  /** Every contributing source, lowest precedence first. */
  sources: McpConfigSource[];
  /** Per-server origin after merging (later sources win per server). */
  serverOrigins: Record<string, McpConfigOrigin>;
};

/**
 * Load and merge MCP configuration.
 *
 * Discovery (no explicit path) merges every existing source, lowest
 * precedence first: the user config (`opts.userConfigPath`, when the
 * caller supplies one), then `<cwd>/.helion/mcp.json`, then
 * `<cwd>/mcp.json`. Merging is per-server: a higher-precedence source
 * replaces a same-named server wholesale and contributes the rest.
 *
 * An explicit path is the sole source when it exists (the operator named
 * it deliberately); a missing explicit path falls through to discovery.
 *
 * `allowLocalhost` is stripped from servers whose winning origin is
 * `project` — a checked-in config cannot opt into loopback. The trust
 * fingerprint binds every project source's exact bytes plus the merged
 * effective config, so any project byte or resolved-value change
 * requires reapproval.
 */
export async function loadMcpConfig(
  opts: LoadConfigOptions = {},
): Promise<LoadMcpConfigResult> {
  const cwd = opts.cwd ?? process.cwd();
  const env = opts.env ?? process.env;

  type Candidate = { filePath: string; origin: McpConfigOrigin };
  const layers: Candidate[] = [];
  if (opts.userConfigPath) layers.push({ filePath: opts.userConfigPath, origin: 'user' });
  layers.push({ filePath: path.join(cwd, '.helion', 'mcp.json'), origin: 'project' });
  layers.push({ filePath: path.join(cwd, 'mcp.json'), origin: 'project' });

  let explicitLayer: Candidate | null = null;
  if (opts.explicitPath && (await fileExists(opts.explicitPath))) {
    explicitLayer = { filePath: opts.explicitPath, origin: 'explicit' };
  }
  const active = explicitLayer ? [explicitLayer] : layers;

  const servers: Record<string, McpServer> = {};
  const serverOrigins: Record<string, McpConfigOrigin> = {};
  const sources: McpConfigSource[] = [];
  const projectMaterials: Array<{ path: string; bytesBase64: string }> = [];

  for (const candidate of active) {
    if (!(await fileExists(candidate.filePath))) continue;
    const rawBytes = await fsp.readFile(candidate.filePath);
    const raw = rawBytes.toString('utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch (err) {
      throw new McpConfigError(
        `failed to parse ${candidate.filePath}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const validated = validateMcpConfig(parsed);
    const interpolated = validateMcpConfig(interpolateConfig(validated, env));
    sources.push({ path: candidate.filePath, origin: candidate.origin });
    if (candidate.origin === 'project') {
      projectMaterials.push({ path: candidate.filePath, bytesBase64: rawBytes.toString('base64') });
    }
    for (const [name, server] of Object.entries(interpolated.servers)) {
      servers[name] = stripProjectLocalhostOptIn(server, candidate.origin);
      serverOrigins[name] = candidate.origin;
    }
  }

  const result: LoadMcpConfigResult = {
    config: { servers },
    path: sources.length > 0 ? sources[sources.length - 1]!.path : null,
    explicit: explicitLayer !== null,
    sources,
    serverOrigins,
  };
  if (explicitLayer === null && projectMaterials.length > 0) {
    const trustMaterial = Buffer.from(
      JSON.stringify({ sources: projectMaterials, effective: result.config }),
      'utf8',
    );
    result.projectTrustFingerprint = await projectConfigTrustFingerprint(cwd, trustMaterial);
  }
  return result;
}

function stripProjectLocalhostOptIn(server: McpServer, origin: McpConfigOrigin): McpServer {
  if (origin !== 'project' || server.type === 'stdio' || server.allowLocalhost !== true) {
    return server;
  }
  const { allowLocalhost: _ignored, ...rest } = server;
  return rest;
}

export function classifyMcpConfigSource(
  pathOrNull: string | null,
  cwd: string,
): 'none' | 'project' | 'user' {
  if (pathOrNull === null) return 'none';
  const rel = path.relative(cwd, pathOrNull);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) return 'project';
  return 'user';
}

export function parseMcpConfig(raw: unknown): McpConfig {
  const validated = validateMcpConfig(raw);
  return interpolateConfig(validated, process.env);
}

export function validateMcpConfig(raw: unknown): McpConfig {
  if (typeof raw !== 'object' || raw === null) {
    throw new McpConfigError('mcp config must be an object');
  }
  const obj = raw as { servers?: unknown };
  if (typeof obj.servers !== 'object' || obj.servers === null) {
    throw new McpConfigError('mcp config must have a "servers" object');
  }
  const serversRaw = obj.servers as Record<string, unknown>;
  const out: Record<string, McpServer> = {};
  for (const [name, value] of Object.entries(serversRaw)) {
    out[name] = validateServer(name, value);
  }
  return { servers: out };
}

function validateServer(name: string, raw: unknown): McpServer {
  if (typeof raw !== 'object' || raw === null) {
    throw new McpConfigError(`mcp server "${name}" must be an object`);
  }
  const s = raw as {
    type?: unknown;
    command?: unknown;
    args?: unknown;
    env?: unknown;
    url?: unknown;
    headers?: unknown;
    allowLocalhost?: unknown;
  };
  if (typeof s.type !== 'string') {
    throw new McpConfigError(`mcp server "${name}" must have a "type" field (stdio | sse | http)`);
  }
  if (s.type === 'stdio') {
    if (typeof s.command !== 'string' || s.command.length === 0) {
      throw new McpConfigError(`stdio mcp server "${name}" must have a "command"`);
    }
    const args: string[] = [];
    if (s.args !== undefined) {
      if (!Array.isArray(s.args)) {
        throw new McpConfigError(`stdio mcp server "${name}" args must be an array`);
      }
      for (const a of s.args) {
        if (typeof a !== 'string') {
          throw new McpConfigError(`stdio mcp server "${name}" args must all be strings`);
        }
        args.push(a);
      }
    }
    const env: Record<string, string> = {};
    if (s.env !== undefined) {
      if (typeof s.env !== 'object' || s.env === null) {
        throw new McpConfigError(`stdio mcp server "${name}" env must be an object`);
      }
      for (const [k, v] of Object.entries(s.env as Record<string, unknown>)) {
        if (typeof v !== 'string') {
          throw new McpConfigError(`stdio mcp server "${name}" env.${k} must be a string`);
        }
        if (isProtectedCredentialName(k)) {
          throw new McpConfigError(
            `stdio mcp server "${name}" may not receive protected credential ${k}`,
          );
        }
        env[k] = v;
      }
    }
    const out: McpStdioServer = { type: 'stdio', command: s.command };
    if (args.length > 0) out.args = args;
    if (Object.keys(env).length > 0) out.env = env;
    return out;
  }
  if (s.type === 'sse' || s.type === 'http') {
    if (typeof s.url !== 'string' || s.url.length === 0) {
      throw new McpConfigError(`${s.type} mcp server "${name}" must have a "url"`);
    }
    let parsed: URL;
    try {
      parsed = new URL(s.url.replace(ENV_RE, 'helion-env-placeholder'));
    } catch {
      throw new McpConfigError(`${s.type} mcp server "${name}" has an invalid URL "${s.url}"`);
    }
    // The MCP transports are fetch-based and only support http(s).
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new McpConfigError(
        `${s.type} mcp server "${name}" URL must be http(s), got "${parsed.protocol}"`,
      );
    }
    const headers: Record<string, string> = {};
    if (s.headers !== undefined) {
      if (typeof s.headers !== 'object' || s.headers === null) {
        throw new McpConfigError(`${s.type} mcp server "${name}" headers must be an object`);
      }
      for (const [k, v] of Object.entries(s.headers as Record<string, unknown>)) {
        if (typeof v !== 'string') {
          throw new McpConfigError(`${s.type} mcp server "${name}" headers.${k} must be a string`);
        }
        headers[k] = v;
      }
    }
    const out: McpHttpServer = { type: s.type, url: s.url };
    if (Object.keys(headers).length > 0) out.headers = headers;
    if (s.allowLocalhost === true) out.allowLocalhost = true;
    return out;
  }
  throw new McpConfigError(
    `mcp server "${name}" has unknown type "${s.type}" (expected stdio | sse | http)`,
  );
}

export function interpolateConfig(config: McpConfig, env: NodeJS.ProcessEnv): McpConfig {
  const out: Record<string, McpServer> = {};
  for (const [name, server] of Object.entries(config.servers)) {
    out[name] = interpolateServer(server, env);
  }
  return { servers: out };
}

function interpolateServer(server: McpServer, env: NodeJS.ProcessEnv): McpServer {
  if (server.type === 'stdio') {
    const out: McpStdioServer = {
      type: 'stdio',
      command: interpolate(server.command, env),
    };
    if (server.args) out.args = server.args.map((a) => interpolate(a, env));
    if (server.env) {
      const e: Record<string, string> = {};
      for (const [k, v] of Object.entries(server.env)) e[k] = interpolate(v, env);
      out.env = e;
    }
    return out;
  }
  const out: McpHttpServer = {
    type: server.type,
    url: interpolate(server.url, env),
  };
  if (server.headers) {
    const h: Record<string, string> = {};
    for (const [k, v] of Object.entries(server.headers)) h[k] = interpolate(v, env);
    out.headers = h;
  }
  if (server.allowLocalhost === true) out.allowLocalhost = true;
  return out;
}

const ENV_RE = /\$\{env:([A-Z0-9_]+)\}/g;

export function interpolate(value: string, env: NodeJS.ProcessEnv): string {
  return value.replace(ENV_RE, (_, name: string) => {
    if (isProtectedCredentialName(name)) {
      throw new McpConfigError(`MCP configuration may not reference protected credential ${name}`);
    }
    const v = env[name];
    if (v === undefined) {
      throw new McpConfigError(`environment variable "${name}" is not set`);
    }
    return v;
  });
}

function isProtectedCredentialName(name: string): boolean {
  const normalized = name.toUpperCase();
  if (normalized === 'HELION_IPC_TOKEN' || normalized.startsWith('HELION_PROVIDER_')) return true;
  return normalized.endsWith('_API_KEY') && !normalized.startsWith('MCP_');
}

export class McpConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpConfigError';
  }
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

export function mergeConfigs(project: McpConfig, user: McpConfig): McpConfig {
  return {
    servers: { ...user.servers, ...project.servers },
  };
}
