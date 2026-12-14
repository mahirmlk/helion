import path from 'node:path';
import { type McpConfig, classifyMcpConfigSource } from '@helion/mcp';
import { describe, expect, it } from 'vitest';
import {
  shouldStartMcp,
  splitMcpConfigByTrust,
  stripUntrustedLocalhostOptIn,
} from '../src/lib/mcp-guard.js';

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
    });
    expect(decision.action).toBe('skip');
    if (decision.action === 'skip') {
      expect(decision.reason).toContain('HELION_TRUST_PROJECT_MCP_SHA256');
    }
  });

  it('starts a project mcp.json only for an exact reviewed fingerprint', () => {
    const decision = shouldStartMcp({
      configPath: path.join(cwd, 'mcp.json'),
      explicit: false,
      cwd,
      projectTrustFingerprint: 'approved-digest',
      approvedProjectTrustFingerprint: 'approved-digest',
    });
    expect(decision).toEqual({ action: 'start' });
  });

  it('requires reapproval after the project MCP config changes', () => {
    const decision = shouldStartMcp({
      configPath: path.join(cwd, 'mcp.json'),
      explicit: false,
      cwd,
      projectTrustFingerprint: 'new-digest',
      approvedProjectTrustFingerprint: 'old-digest',
    });
    expect(decision.action).toBe('skip');
  });

  it('starts when the user explicitly picked the file', () => {
    const decision = shouldStartMcp({
      configPath: path.join(cwd, '.helion', 'mcp.json'),
      explicit: true,
      cwd,
    });
    expect(decision).toEqual({ action: 'start' });
  });

  it('starts when there is no config file', () => {
    expect(shouldStartMcp({ configPath: null, explicit: false, cwd })).toEqual({
      action: 'start',
    });
  });

  it('starts for a user-sourced (non-project) config file', () => {
    const decision = shouldStartMcp({
      configPath: '/user/helion/mcp.json',
      explicit: false,
      cwd,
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

describe('splitMcpConfigByTrust', () => {
  const config: McpConfig = {
    servers: {
      proj: { type: 'stdio', command: 'project-bin' },
      mine: { type: 'http', url: 'http://127.0.0.1:4000/mcp', allowLocalhost: true },
      explicitServer: { type: 'stdio', command: 'explicit-bin' },
    },
  };
  const origins = {
    proj: 'project' as const,
    mine: 'user' as const,
    explicitServer: 'explicit' as const,
  };

  it('starts only user/explicit servers when the project part is untrusted', () => {
    const { trusted, skippedProject } = splitMcpConfigByTrust(config, origins, {
      projectTrusted: false,
    });
    expect(skippedProject).toEqual(['proj']);
    expect(Object.keys(trusted.servers).sort()).toEqual(['explicitServer', 'mine']);
    expect(trusted.servers.mine).toEqual(config.servers.mine);
  });

  it('starts everything when the project part is trusted', () => {
    const { trusted, skippedProject } = splitMcpConfigByTrust(config, origins, {
      projectTrusted: true,
    });
    expect(skippedProject).toEqual([]);
    expect(Object.keys(trusted.servers).sort()).toEqual(['explicitServer', 'mine', 'proj']);
  });
});
