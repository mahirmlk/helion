import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPermissionConfigs } from '@helion/permissions';
import { policyFromEnv } from '@helion/security/policy';
import { getSandboxCapabilityReport } from '@helion/shell';
import pc from 'picocolors';
import {
  ensureProjectSessionsDir,
  legacyProjectSessionsDir,
  pathExists,
  projectSessionsDir,
} from '../lib/paths.js';

export type CheckResult = {
  name: string;
  status: 'pass' | 'warn' | 'fail';
  message: string;
  details?: string[];
};

export type DoctorOptions = {
  cwd?: string;
  dataDir?: string;
  configDir?: string;
  modelsConfigPath?: string | null;
  providers?: string[];
  fetchImpl?: typeof fetch;
};

export type DoctorReport = {
  results: CheckResult[];
  ok: boolean;
};

export async function runDoctor(opts: DoctorOptions = {}): Promise<DoctorReport> {
  const cwd = opts.cwd ?? process.cwd();
  const results: CheckResult[] = [];

  results.push(await checkNode());
  results.push(checkWorkingDir(cwd));
  results.push(await checkHelionDataDir(opts.dataDir));
  results.push(await checkHelionConfigDir(opts.configDir));
  results.push(await checkModelsConfig(opts.modelsConfigPath));
  results.push(await checkPermissions(cwd, opts.configDir));
  results.push(checkSandbox());
  results.push(await checkSessions(opts.dataDir, cwd));
  results.push(await checkMcpConfig(cwd));

  if (opts.providers && opts.providers.length > 0) {
    for (const p of opts.providers) {
      results.push(await checkProviderConnectivity(p, opts.fetchImpl));
    }
  }

  const ok = results.every((r) => r.status !== 'fail');
  return { results, ok };
}

function checkSandbox(): CheckResult {
  let report: ReturnType<typeof getSandboxCapabilityReport>;
  try {
    report = getSandboxCapabilityReport(policyFromEnv());
  } catch (err) {
    return {
      name: 'sandbox',
      status: 'fail',
      message: 'sandbox policy could not be loaded; shell execution will be refused',
      details: [err instanceof Error ? err.message : String(err)],
    };
  }
  const details = [
    `filesystem reads outside workspace: ${report.filesystemReadOutside}`,
    `filesystem writes outside workspace: ${report.filesystemWriteOutside}`,
    `network: ${report.network}`,
    `process tree: ${report.processTree}`,
    `process count: ${report.processCount}`,
    `memory: ${report.memory}`,
    `CPU: ${report.cpu}`,
    `disk: ${report.disk}`,
    report.reason,
  ];
  const shellAllowed = report.shellAllowed && (report.available || report.backend === 'none');
  return {
    name: 'sandbox',
    status: shellAllowed && report.backend !== 'none' ? 'pass' : 'warn',
    message: `${report.backend ?? 'no backend'}: ${shellAllowed ? 'shell allowed' : 'shell unavailable or disabled'}`,
    details,
  };
}

async function checkNode(): Promise<CheckResult> {
  const v = process.versions.node;
  const [major] = v.split('.').map((n) => Number(n));
  if (typeof major === 'number' && major >= 20) {
    return { name: 'node', status: 'pass', message: `Node ${v}` };
  }
  return {
    name: 'node',
    status: 'fail',
    message: `Node ${v} (need >= 20)`,
  };
}

function checkWorkingDir(cwd: string): CheckResult {
  if (!path.isAbsolute(cwd)) {
    return { name: 'cwd', status: 'warn', message: `cwd is not absolute: ${cwd}` };
  }
  return { name: 'cwd', status: 'pass', message: cwd };
}

async function checkHelionDataDir(dataDir?: string): Promise<CheckResult> {
  const dir = dataDir ?? defaultDataDir();
  try {
    await fsp.mkdir(dir, { recursive: true });
    await fsp.access(dir);
    return { name: 'data-dir', status: 'pass', message: dir };
  } catch (err) {
    return {
      name: 'data-dir',
      status: 'fail',
      message: dir,
      details: [err instanceof Error ? err.message : String(err)],
    };
  }
}

async function checkHelionConfigDir(configDir?: string): Promise<CheckResult> {
  const dir = configDir ?? defaultConfigDir();
  try {
    await fsp.mkdir(dir, { recursive: true });
    return { name: 'config-dir', status: 'pass', message: dir };
  } catch (err) {
    return {
      name: 'config-dir',
      status: 'fail',
      message: dir,
      details: [err instanceof Error ? err.message : String(err)],
    };
  }
}

async function checkModelsConfig(p?: string | null): Promise<CheckResult> {
  if (p) {
    return { name: 'models-config', status: 'pass', message: p };
  }
  return {
    name: 'models-config',
    status: 'warn',
    message: 'no models.yaml found — using built-in defaults (anthropic, claude-3-5-sonnet)',
  };
}

/**
 * Report which permission config sources apply to this directory.
 *
 * The doctor is the place where a user finds out *why* a rule is (or is
 * not) in force — a project `permissions.json` that is ignored by default
 * is exactly the kind of surprise this should surface.
 */
async function checkPermissions(cwd: string, configDir?: string): Promise<CheckResult> {
  let loaded: Awaited<ReturnType<typeof loadPermissionConfigs>>;
  try {
    loaded = await loadPermissionConfigs({
      cwd,
      ...(configDir !== undefined ? { configDir } : {}),
    });
  } catch (err) {
    return {
      name: 'permissions',
      status: 'fail',
      message: 'permissions config could not be loaded',
      details: [err instanceof Error ? err.message : String(err)],
    };
  }
  const details: string[] = [];
  for (const source of loaded.sources) {
    if (source.kind === 'defaults') continue;
    if (source.applied) {
      details.push(
        `${source.kind}: ${source.path ?? 'built-in'}${source.reason ? ` (${source.reason})` : ''}`,
      );
    } else {
      details.push(
        `${source.kind}: ${source.path ?? 'built-in'} — NOT applied (${source.reason ?? 'untrusted source'})`,
      );
    }
  }
  const ruleCount =
    (loaded.rules.allow?.length ?? 0) +
    (loaded.rules.deny?.length ?? 0) +
    (loaded.rules.ask?.length ?? 0);
  return {
    name: 'permissions',
    status: 'pass',
    message:
      ruleCount === 0
        ? 'no permission rules configured — using built-in defaults'
        : `${ruleCount} rule(s) active (${loaded.hasConfiguredDefault ? `default: ${loaded.defaultDecision}` : 'built-in per-action defaults'})`,
    details,
  };
}

async function checkSessions(dataDir: string | undefined, cwd: string): Promise<CheckResult> {
  const resolvedDataDir = dataDir ?? defaultDataDir();
  const dir = ensureProjectSessionsDir(cwd, resolvedDataDir);
  try {
    await fsp.mkdir(dir, { recursive: true });
    const details: string[] = [];
    const legacyDir = legacyProjectSessionsDir(cwd, resolvedDataDir);
    if (legacyDir !== dir && (await pathExists(legacyDir))) {
      details.push(
        `legacy sessions directory retained at ${legacyDir} (superseded by ${projectSessionsDir(cwd, resolvedDataDir)})`,
      );
    }
    return {
      name: 'sessions',
      status: details.length > 0 ? 'warn' : 'pass',
      message: dir,
      ...(details.length > 0 ? { details } : {}),
    };
  } catch (err) {
    return {
      name: 'sessions',
      status: 'fail',
      message: dir,
      details: [err instanceof Error ? err.message : String(err)],
    };
  }
}

async function checkMcpConfig(cwd: string): Promise<CheckResult> {
  const candidates = [path.join(cwd, 'mcp.json'), path.join(cwd, '.helion', 'mcp.json')];
  for (const p of candidates) {
    let raw: string;
    try {
      raw = await fsp.readFile(p, 'utf8');
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (e.code !== 'ENOENT') {
        return { name: 'mcp', status: 'fail', message: p, details: [e.message] };
      }
      continue;
    }
    try {
      const parsed = JSON.parse(raw) as { servers?: unknown };
      const count =
        parsed.servers && typeof parsed.servers === 'object'
          ? Object.keys(parsed.servers).length
          : 0;
      return {
        name: 'mcp',
        status: 'pass',
        message: `${p} (${count} server${count === 1 ? '' : 's'})`,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { name: 'mcp', status: 'fail', message: `${p} is invalid: ${detail}` };
    }
  }
  return {
    name: 'mcp',
    status: 'warn',
    message: 'no mcp.json found — MCP disabled',
  };
}

async function checkProviderConnectivity(
  providerId: string,
  fetchImpl?: typeof fetch,
): Promise<CheckResult> {
  const f = fetchImpl ?? (globalThis.fetch as typeof fetch);
  const target = providerTarget(providerId);
  if (!target) {
    return {
      name: `provider:${providerId}`,
      status: 'warn',
      message: `no known endpoint for "${providerId}"`,
    };
  }
  try {
    const res = await f(target.url, { method: 'GET' });
    if (res.status >= 200 && res.status < 500) {
      return {
        name: `provider:${providerId}`,
        status: 'pass',
        message: `${target.url} → ${String(res.status)}`,
      };
    }
    return {
      name: `provider:${providerId}`,
      status: 'fail',
      message: `${target.url} → ${String(res.status)}`,
    };
  } catch (err) {
    return {
      name: `provider:${providerId}`,
      status: 'fail',
      message: target.url,
      details: [err instanceof Error ? err.message : String(err)],
    };
  }
}

function providerTarget(providerId: string): { url: string } | null {
  switch (providerId) {
    case 'anthropic':
      return { url: 'https://api.anthropic.com/v1/models' };
    case 'openai':
      return { url: 'https://api.openai.com/v1/models' };
    case 'groq':
      return { url: 'https://api.groq.com/openai/v1/models' };
    case 'ollama':
      return { url: 'http://localhost:11434/v1/models' };
    case 'vllm':
      return { url: 'http://localhost:8000/v1/models' };
    default:
      return null;
  }
}

function defaultDataDir(): string {
  if (process.env.HELION_DATA_DIR) return process.env.HELION_DATA_DIR;
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA ?? '';
    return path.join(appdata, 'helion');
  }
  if (process.env.XDG_DATA_HOME) return path.join(process.env.XDG_DATA_HOME, 'helion');
  return path.join(fileURLToPath(new URL('..', import.meta.url)), '.local', 'share', 'helion');
}

function defaultConfigDir(): string {
  if (process.env.HELION_CONFIG_DIR) return process.env.HELION_CONFIG_DIR;
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA ?? '';
    return path.join(appdata, 'helion');
  }
  if (process.env.XDG_CONFIG_HOME) return path.join(process.env.XDG_CONFIG_HOME, 'helion');
  return path.join(fileURLToPath(new URL('..', import.meta.url)), '..', '..', 'config');
}

export function formatReport(report: DoctorReport): string {
  const lines: string[] = [];
  lines.push(pc.bold('helion doctor'));
  lines.push('');
  for (const r of report.results) {
    const icon =
      r.status === 'pass'
        ? pc.green('\u2713')
        : r.status === 'warn'
          ? pc.yellow('!')
          : pc.red('\u2717');
    lines.push(`  ${icon} ${pc.bold(r.name)}: ${r.message}`);
    if (r.details) {
      for (const d of r.details) lines.push(`      ${pc.gray(d)}`);
    }
  }
  lines.push('');
  lines.push(
    report.ok
      ? pc.green('all critical checks passed')
      : pc.red('one or more critical checks failed'),
  );
  return lines.join('\n');
}
