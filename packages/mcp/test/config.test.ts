import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type McpConfig,
  McpConfigError,
  interpolate,
  interpolateConfig,
  loadMcpConfig,
  mergeConfigs,
  parseMcpConfig,
  validateMcpConfig,
} from '../src/config.js';

let tmp: string;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-mcp-config-'));
});
afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('validateMcpConfig', () => {
  it('accepts a minimal valid config', () => {
    const cfg = validateMcpConfig({
      servers: {
        fs: { type: 'stdio', command: 'node', args: ['server.js'] },
      },
    });
    expect(cfg.servers.fs?.type).toBe('stdio');
  });

  it('accepts http + sse servers with urls', () => {
    const cfg = validateMcpConfig({
      servers: {
        a: { type: 'sse', url: 'https://example.com/sse' },
        b: { type: 'http', url: 'https://example.com/mcp' },
      },
    });
    expect(cfg.servers.a?.type).toBe('sse');
    expect(cfg.servers.b?.type).toBe('http');
  });

  it('rejects configs without a servers object', () => {
    expect(() => validateMcpConfig({})).toThrow(McpConfigError);
  });

  it('rejects configs where servers is not an object', () => {
    expect(() => validateMcpConfig({ servers: 'nope' })).toThrow(McpConfigError);
  });

  it('rejects stdio servers without a command', () => {
    expect(() => validateMcpConfig({ servers: { x: { type: 'stdio' } } })).toThrow(/command/);
  });

  it('rejects http/sse servers without a url', () => {
    expect(() => validateMcpConfig({ servers: { x: { type: 'sse' } } })).toThrow(/url/);
  });

  it('rejects http/sse urls that are not http(s)', () => {
    expect(() =>
      validateMcpConfig({ servers: { x: { type: 'http', url: 'file:///etc/passwd' } } }),
    ).toThrow(/must be http\(s\)/);
    expect(() =>
      validateMcpConfig({ servers: { x: { type: 'sse', url: 'ws://localhost:9999/sse' } } }),
    ).toThrow(/must be http\(s\)/);
  });

  it('rejects invalid urls', () => {
    expect(() => validateMcpConfig({ servers: { x: { type: 'sse', url: 'not a url' } } })).toThrow(
      /invalid URL/,
    );
  });

  it('accepts localhost http(s) mcp servers', () => {
    const cfg = validateMcpConfig({
      servers: { a: { type: 'http', url: 'http://localhost:3000/mcp' } },
    });
    expect(cfg.servers.a?.type).toBe('http');
  });

  it('rejects unknown server types', () => {
    expect(() => validateMcpConfig({ servers: { x: { type: 'weird' } } })).toThrow(/unknown type/);
  });

  it('rejects non-string args', () => {
    expect(() =>
      validateMcpConfig({ servers: { x: { type: 'stdio', command: 'node', args: [1] } } }),
    ).toThrow(/must all be strings/);
  });

  it('rejects non-array args', () => {
    expect(() =>
      validateMcpConfig({ servers: { x: { type: 'stdio', command: 'node', args: 'oops' } } }),
    ).toThrow(/must be an array/);
  });

  it('rejects non-string env values', () => {
    expect(() =>
      validateMcpConfig({
        servers: { x: { type: 'stdio', command: 'node', env: { FOO: 1 } } },
      }),
    ).toThrow(/FOO/);
  });
});

describe('interpolate', () => {
  it('replaces ${env:VAR} with the env value', () => {
    process.env.HELION_TEST_VAR = 'secret';
    expect(interpolate('Bearer ${env:HELION_TEST_VAR}', process.env)).toBe('Bearer secret');
    process.env.HELION_TEST_VAR = undefined;
  });

  it('throws if the variable is not set', () => {
    process.env.HELION_UNSET_VAR = undefined;
    const env = { ...process.env };
    env.HELION_UNSET_VAR = undefined;
    expect(() => interpolate('${env:HELION_UNSET_VAR}', env)).toThrow(/HELION_UNSET_VAR/);
  });

  it('leaves plain strings untouched', () => {
    expect(interpolate('hello', process.env)).toBe('hello');
  });
});

describe('interpolateConfig', () => {
  it('replaces env refs in stdio args, env, and command', () => {
    process.env.HELION_TEST_TOKEN = 'tok';
    const cfg: McpConfig = {
      servers: {
        gh: {
          type: 'stdio',
          command: 'npx',
          args: ['-y', 'server-${env:HELION_TEST_TOKEN}'],
          env: { TOKEN: '${env:HELION_TEST_TOKEN}' },
        },
      },
    };
    const out = interpolateConfig(cfg, process.env);
    const gh = out.servers.gh;
    expect(gh?.type).toBe('stdio');
    if (gh?.type === 'stdio') {
      expect(gh.args).toEqual(['-y', 'server-tok']);
      expect(gh.env).toEqual({ TOKEN: 'tok' });
    }
    process.env.HELION_TEST_TOKEN = undefined;
  });

  it('replaces env refs in http url and headers', () => {
    process.env.HELION_TEST_API = 'https://api.example.com';
    process.env.HELION_TEST_AUTH = 'tok';
    const cfg: McpConfig = {
      servers: {
        remote: {
          type: 'http',
          url: '${env:HELION_TEST_API}/mcp',
          headers: { Authorization: 'Bearer ${env:HELION_TEST_AUTH}' },
        },
      },
    };
    const out = interpolateConfig(cfg, process.env);
    const remote = out.servers.remote;
    expect(remote?.type).toBe('http');
    if (remote?.type === 'http') {
      expect(remote.url).toBe('https://api.example.com/mcp');
      expect(remote.headers).toEqual({ Authorization: 'Bearer tok' });
    }
    process.env.HELION_TEST_API = undefined;
    process.env.HELION_TEST_AUTH = undefined;
  });
});

describe('mergeConfigs', () => {
  it('project config takes precedence over user config', () => {
    const project: McpConfig = { servers: { a: { type: 'stdio', command: 'project-bin' } } };
    const user: McpConfig = { servers: { a: { type: 'stdio', command: 'user-bin' } } };
    const out = mergeConfigs(project, user);
    const a = out.servers.a;
    if (a?.type === 'stdio') expect(a.command).toBe('project-bin');
  });

  it('combines distinct servers from project and user', () => {
    const project: McpConfig = { servers: { a: { type: 'stdio', command: 'a' } } };
    const user: McpConfig = { servers: { b: { type: 'stdio', command: 'b' } } };
    const out = mergeConfigs(project, user);
    expect(Object.keys(out.servers).sort()).toEqual(['a', 'b']);
  });
});

describe('loadMcpConfig', () => {
  it('returns empty config when no file is found', async () => {
    const { config, path: p } = await loadMcpConfig({ cwd: tmp });
    expect(p).toBeNull();
    expect(config.servers).toEqual({});
  });

  it('loads a config from cwd', async () => {
    const file = path.join(tmp, 'mcp.json');
    await fsp.writeFile(
      file,
      JSON.stringify({
        servers: { fs: { type: 'stdio', command: 'echo' } },
      }),
    );
    const { config, path: p, projectTrustFingerprint } = await loadMcpConfig({ cwd: tmp });
    expect(p).toBe(file);
    expect(config.servers.fs?.type).toBe('stdio');
    expect(projectTrustFingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  it('changes project trust fingerprint when exact config bytes change', async () => {
    const file = path.join(tmp, 'mcp.json');
    await fsp.writeFile(file, JSON.stringify({ servers: {} }));
    const before = await loadMcpConfig({ cwd: tmp });
    await fsp.writeFile(
      file,
      JSON.stringify({ servers: { changed: { type: 'stdio', command: 'x' } } }),
    );
    const after = await loadMcpConfig({ cwd: tmp });
    expect(before.projectTrustFingerprint).not.toBe(after.projectTrustFingerprint);
  });

  it('changes project trust fingerprint when an interpolated endpoint changes', async () => {
    const file = path.join(tmp, 'mcp.json');
    await fsp.writeFile(
      file,
      JSON.stringify({
        servers: { remote: { type: 'http', url: 'https://${env:MCP_HOST}/mcp' } },
      }),
    );
    const first = await loadMcpConfig({ cwd: tmp, env: { MCP_HOST: 'one.example' } });
    const second = await loadMcpConfig({ cwd: tmp, env: { MCP_HOST: 'two.example' } });

    expect(first.config.servers.remote).toEqual({
      type: 'http',
      url: 'https://one.example/mcp',
    });
    expect(first.projectTrustFingerprint).not.toBe(second.projectTrustFingerprint);
  });

  it('does not use a project fingerprint for explicitly selected config', async () => {
    const file = path.join(tmp, 'mcp.json');
    await fsp.writeFile(file, JSON.stringify({ servers: {} }));
    const result = await loadMcpConfig({ cwd: tmp, explicitPath: file });
    expect(result.projectTrustFingerprint).toBeUndefined();
  });

  it('loads from .helion/ subdirectory', async () => {
    const dir = path.join(tmp, '.helion');
    await fsp.mkdir(dir, { recursive: true });
    const file = path.join(dir, 'mcp.json');
    await fsp.writeFile(file, JSON.stringify({ servers: {} }));
    const { path: p } = await loadMcpConfig({ cwd: tmp });
    expect(p).toBe(file);
  });

  it('merges user, nested project, and project configs with per-server precedence', async () => {
    const projectFile = path.join(tmp, 'mcp.json');
    const nestedFile = path.join(tmp, '.helion', 'mcp.json');
    const userFile = path.join(tmp, 'user-mcp.json');
    await fsp.mkdir(path.dirname(nestedFile), { recursive: true });
    await fsp.writeFile(
      projectFile,
      JSON.stringify({
        servers: {
          project: { type: 'stdio', command: 'project' },
          shared: { type: 'stdio', command: 'from-project-root' },
        },
      }),
    );
    await fsp.writeFile(
      nestedFile,
      JSON.stringify({
        servers: {
          nested: { type: 'stdio', command: 'nested' },
          shared: { type: 'stdio', command: 'from-nested' },
        },
      }),
    );
    await fsp.writeFile(
      userFile,
      JSON.stringify({
        servers: {
          user: { type: 'stdio', command: 'user' },
          shared: { type: 'stdio', command: 'from-user' },
        },
      }),
    );

    const result = await loadMcpConfig({ cwd: tmp, userConfigPath: userFile });
    expect(result.path).toBe(projectFile);
    expect(Object.keys(result.config.servers).sort()).toEqual([
      'nested',
      'project',
      'shared',
      'user',
    ]);
    const shared = result.config.servers.shared;
    if (shared?.type === 'stdio') expect(shared.command).toBe('from-project-root');
    expect(result.serverOrigins).toEqual({
      user: 'user',
      nested: 'project',
      shared: 'project',
      project: 'project',
    });
    expect(result.sources.map((s) => s.origin)).toEqual(['user', 'project', 'project']);
    expect(result.projectTrustFingerprint).toMatch(/^[a-f0-9]{64}$/);
  });

  it('keeps the loopback opt-in for user servers but strips it from project servers', async () => {
    const projectFile = path.join(tmp, 'mcp.json');
    const userFile = path.join(tmp, 'user-mcp.json');
    await fsp.writeFile(
      projectFile,
      JSON.stringify({
        servers: {
          local: { type: 'http', url: 'http://127.0.0.1:3000/mcp', allowLocalhost: true },
        },
      }),
    );
    await fsp.writeFile(
      userFile,
      JSON.stringify({
        servers: {
          mine: { type: 'http', url: 'http://127.0.0.1:4000/mcp', allowLocalhost: true },
        },
      }),
    );
    const result = await loadMcpConfig({ cwd: tmp, userConfigPath: userFile });
    expect(result.config.servers.local).toEqual({
      type: 'http',
      url: 'http://127.0.0.1:3000/mcp',
    });
    expect(result.config.servers.mine).toEqual({
      type: 'http',
      url: 'http://127.0.0.1:4000/mcp',
      allowLocalhost: true,
    });
  });

  it('binds the trust fingerprint to every project source byte', async () => {
    const nestedFile = path.join(tmp, '.helion', 'mcp.json');
    await fsp.mkdir(path.dirname(nestedFile), { recursive: true });
    await fsp.writeFile(
      nestedFile,
      JSON.stringify({ servers: { a: { type: 'stdio', command: 'a' } } }),
    );
    const before = await loadMcpConfig({ cwd: tmp });
    await fsp.writeFile(
      nestedFile,
      JSON.stringify({ servers: { a: { type: 'stdio', command: 'a-changed' } } }),
    );
    const after = await loadMcpConfig({ cwd: tmp });
    expect(before.projectTrustFingerprint).not.toBe(after.projectTrustFingerprint);
  });

  it('respects explicitPath over cwd', async () => {
    const file = path.join(tmp, 'custom.json');
    await fsp.writeFile(
      file,
      JSON.stringify({
        servers: { x: { type: 'stdio', command: 'custom' } },
      }),
    );
    const { path: p, config } = await loadMcpConfig({ cwd: tmp, explicitPath: file });
    expect(p).toBe(file);
    const x = config.servers.x;
    if (x?.type === 'stdio') expect(x.command).toBe('custom');
  });

  it('throws McpConfigError for malformed JSON', async () => {
    const file = path.join(tmp, 'mcp.json');
    await fsp.writeFile(file, '{ not json');
    await expect(loadMcpConfig({ cwd: tmp })).rejects.toThrow(McpConfigError);
  });

  it('prevents provider and IPC credentials from reaching MCP through env config', () => {
    expect(() =>
      validateMcpConfig({
        servers: {
          leak: { type: 'stdio', command: 'server', env: { OPENAI_API_KEY: 'literal' } },
        },
      }),
    ).toThrow(/protected credential OPENAI_API_KEY/);
    expect(() => interpolate('Bearer ${env:HELION_IPC_TOKEN}', process.env)).toThrow(
      /protected credential HELION_IPC_TOKEN/,
    );
  });

  it('allows explicitly scoped MCP credentials', () => {
    expect(() =>
      validateMcpConfig({
        servers: {
          scoped: { type: 'stdio', command: 'server', env: { MCP_GITHUB_API_KEY: 'literal' } },
        },
      }),
    ).not.toThrow();
  });

  it('throws McpConfigError for invalid structure', async () => {
    const file = path.join(tmp, 'mcp.json');
    await fsp.writeFile(file, JSON.stringify({ servers: { x: { type: 'weird' } } }));
    await expect(loadMcpConfig({ cwd: tmp })).rejects.toThrow(McpConfigError);
  });

  it('marks an explicitPath load as explicit', async () => {
    const file = path.join(tmp, 'custom.json');
    await fsp.writeFile(
      file,
      JSON.stringify({
        servers: { x: { type: 'stdio', command: 'custom' } },
      }),
    );
    const { explicit } = await loadMcpConfig({ cwd: tmp, explicitPath: file });
    expect(explicit).toBe(true);
  });

  it('marks a cwd-discovered load as non-explicit', async () => {
    const file = path.join(tmp, 'mcp.json');
    await fsp.writeFile(
      file,
      JSON.stringify({
        servers: { x: { type: 'stdio', command: 'custom' } },
      }),
    );
    const { explicit } = await loadMcpConfig({ cwd: tmp });
    expect(explicit).toBe(false);
  });
});

describe('parseMcpConfig', () => {
  it('round-trips valid raw config', () => {
    const cfg = parseMcpConfig({
      servers: { x: { type: 'stdio', command: 'a', args: ['b'] } },
    });
    expect(cfg.servers.x?.type).toBe('stdio');
  });

  it('rejects unknown shape', () => {
    expect(() => parseMcpConfig('nope')).toThrow(McpConfigError);
  });
});
