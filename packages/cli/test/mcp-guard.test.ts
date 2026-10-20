import path from 'node:path';
import { type McpConfig, classifyMcpConfigSource } from '@helion/mcp';
import { describe, expect, it } from 'vitest';
import { shouldStartMcp, stripUntrustedLocalhostOptIn } from '../src/lib/mcp-guard.js';

describe('classifyMcpConfigSource', () => {
  it('classifies a project-local file as project', () => {
    expect(classifyMcpConfigSource('/repo/.helion/mcp.json', '/repo')).toBe('project');
  });

  it('classifies a user config path as user', () => {
    expect(classifyMcpConfigSource('/user/helion/mcp.json', '/repo')).toBe('user');
  });

  it('classifies null as none', () => {
    expect(classifyMcpConfigSource(null, '/repo')).toBe('none');
  });
});

describe('shouldStartMcp', () => {
  const cwd = path.resolve('/repo');

  it('skips a project mcp.json by default', () => {
    const decision = shouldStartMcp({
      configPath: path.join(cwd, 'mcp.json'),
      explicit: false,
      cwd,
      allowProjectMcp: false,
    });
    expect(decision.action).toBe('skip');
    if (decision.action === 'skip') {
      expect(decision.reason).toContain('HELION_ALLOW_PROJECT_MCP');
    }
  });

  it('starts a project mcp.json when allowed', () => {
    const decision = shouldStartMcp({
      configPath: path.join(cwd, 'mcp.json'),
      explicit: false,
      cwd,
      allowProjectMcp: true,
    });
    expect(decision).toEqual({ action: 'start' });
  });

  it('starts when the user explicitly picked the file', () => {
    const decision = shouldStartMcp({
      configPath: path.join(cwd, '.helion', 'mcp.json'),
      explicit: true,
      cwd,
      allowProjectMcp: false,
    });
    expect(decision).toEqual({ action: 'start' });
  });

  it('starts when there is no config file', () => {
    expect(
      shouldStartMcp({ configPath: null, explicit: false, cwd, allowProjectMcp: false }),
    ).toEqual({
      action: 'start',
    });
  });

  it('starts for a user-sourced (non-project) config file', () => {
    const decision = shouldStartMcp({
      configPath: '/user/helion/mcp.json',
      explicit: false,
      cwd,
      allowProjectMcp: false,
    });
    expect(decision).toEqual({ action: 'start' });
  });
});

describe('stripUntrustedLocalhostOptIn', () => {
  const cwd = path.resolve('/repo');
  const config: McpConfig = {
    servers: {
      local: { type: 'http', url: 'http://127.0.0.1:3000/mcp', allowLocalhost: true },
      remote: { type: 'http', url: 'https://example.com/mcp' },
      stdio: { type: 'stdio', command: 'node' },
    },
  };

  it('removes the opt-in from a project config', () => {
    const out = stripUntrustedLocalhostOptIn(config, {
      configPath: path.join(cwd, 'mcp.json'),
      explicit: false,
      cwd,
    });
    expect(out.servers.local).toEqual({ type: 'http', url: 'http://127.0.0.1:3000/mcp' });
    expect(out.servers.remote).toEqual(config.servers.remote);
    expect(out.servers.stdio).toEqual(config.servers.stdio);
  });

  it('keeps the opt-in for an explicitly chosen config', () => {
    const out = stripUntrustedLocalhostOptIn(config, {
      configPath: path.join(cwd, 'mcp.json'),
      explicit: true,
      cwd,
    });
    expect(out.servers.local).toEqual(config.servers.local);
  });

  it('keeps the opt-in for a user-sourced config', () => {
    const out = stripUntrustedLocalhostOptIn(config, {
      configPath: '/user/helion/mcp.json',
      explicit: false,
      cwd,
    });
    expect(out.servers.local).toEqual(config.servers.local);
  });
});
