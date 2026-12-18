import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectConfigTrustFingerprint } from '@helion/security';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PermissionConfigError,
  loadPermissionConfigs,
  mergePermissionConfigs,
  parsePermissionConfig,
} from '../src/config.js';

let tmp: string;
let projectDir: string;
let configDir: string;
let previousTrustDigest: string | undefined;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-perm-config-'));
  projectDir = path.join(tmp, 'project');
  configDir = path.join(tmp, 'config');
  await fsp.mkdir(projectDir, { recursive: true });
  await fsp.mkdir(configDir, { recursive: true });
  previousTrustDigest = process.env.HELION_TRUST_PROJECT_PERMISSIONS_SHA256;
  Reflect.deleteProperty(process.env, 'HELION_TRUST_PROJECT_PERMISSIONS_SHA256');
});

afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  if (previousTrustDigest === undefined) {
    Reflect.deleteProperty(process.env, 'HELION_TRUST_PROJECT_PERMISSIONS_SHA256');
  } else {
    process.env.HELION_TRUST_PROJECT_PERMISSIONS_SHA256 = previousTrustDigest;
  }
});

async function writeProject(config: unknown): Promise<void> {
  await fsp.writeFile(path.join(projectDir, 'permissions.json'), JSON.stringify(config), 'utf8');
}

async function writeUser(config: unknown): Promise<void> {
  await fsp.writeFile(path.join(configDir, 'permissions.json'), JSON.stringify(config), 'utf8');
}

async function approveProjectPermissions(): Promise<void> {
  const bytes = await fsp.readFile(path.join(projectDir, 'permissions.json'));
  process.env.HELION_TRUST_PROJECT_PERMISSIONS_SHA256 = await projectConfigTrustFingerprint(
    projectDir,
    bytes,
  );
}

describe('parsePermissionConfig', () => {
  it('accepts the documented shape', () => {
    const cfg = parsePermissionConfig(
      { allow: ['Read'], deny: ['Bash(rm -rf:*)'], ask: ['Write'] },
      'p.json',
    );
    expect(cfg.allow).toEqual(['Read']);
    expect(cfg.deny).toEqual(['Bash(rm -rf:*)']);
    expect(cfg.ask).toEqual(['Write']);
  });

  it('rejects a non-object', () => {
    expect(() => parsePermissionConfig([], 'p.json')).toThrow(PermissionConfigError);
    expect(() => parsePermissionConfig('x', 'p.json')).toThrow(PermissionConfigError);
  });

  it('rejects an unknown key', () => {
    expect(() => parsePermissionConfig({ allow: [], allowEveryThing: true }, 'p.json')).toThrow(
      /unknown key/,
    );
  });

  it('rejects a non-array rule list', () => {
    expect(() => parsePermissionConfig({ allow: 'Read' }, 'p.json')).toThrow(/must be an array/);
  });

  it('rejects an empty rule', () => {
    expect(() => parsePermissionConfig({ allow: [''] }, 'p.json')).toThrow(/non-empty/);
  });

  it('rejects an unknown default decision', () => {
    expect(() => parsePermissionConfig({ default: 'maybe' }, 'p.json')).toThrow(/default/);
  });
});

describe('mergePermissionConfigs', () => {
  it('unions the rule lists', () => {
    const { rules } = mergePermissionConfigs([
      { kind: 'user', config: { allow: ['Read'] } },
      { kind: 'project', config: { allow: ['Read', 'Glob'], deny: ['Bash(rm:*)'] } },
    ]);
    expect(rules.allow).toEqual(['Read', 'Glob']);
    expect(rules.deny).toEqual(['Bash(rm:*)']);
  });

  it('takes the most restrictive default', () => {
    const { defaultDecision } = mergePermissionConfigs([
      { kind: 'user', config: { default: 'ask' } },
      { kind: 'project', config: { default: 'deny' } },
    ]);
    expect(defaultDecision).toBe('deny');
  });

  it('does not let a less restrictive default win', () => {
    const { defaultDecision } = mergePermissionConfigs([
      { kind: 'user', config: { default: 'deny' } },
      { kind: 'project', config: { default: 'allow' } },
    ]);
    expect(defaultDecision).toBe('deny');
  });

  it('lets the explicit file set the default outright', () => {
    const { defaultDecision } = mergePermissionConfigs([
      { kind: 'user', config: { default: 'deny' } },
      { kind: 'explicit', config: { default: 'allow' } },
    ]);
    expect(defaultDecision).toBe('allow');
  });
});

describe('loadPermissionConfigs', () => {
  it('returns the built-in defaults when no file exists', async () => {
    const loaded = await loadPermissionConfigs({ cwd: projectDir, configDir });
    expect(loaded.rules).toEqual({ allow: [], deny: [], ask: [] });
    expect(loaded.defaultDecision).toBe('ask');
    expect(loaded.hasConfiguredDefault).toBe(false);
  });

  it('applies the user config', async () => {
    await writeUser({ allow: ['Read', 'Glob'] });
    const loaded = await loadPermissionConfigs({ cwd: projectDir, configDir });
    expect(loaded.rules.allow).toEqual(['Read', 'Glob']);
  });

  it('ignores a project config by default', async () => {
    await writeProject({ allow: ['Bash'] });
    const loaded = await loadPermissionConfigs({ cwd: projectDir, configDir });
    expect(loaded.rules.allow).toEqual([]);
    const project = loaded.sources.find((s) => s.kind === 'project');
    expect(project?.applied).toBe(false);
    expect(project?.reason).toContain('HELION_TRUST_PROJECT_PERMISSIONS_SHA256');
  });

  it('applies a project config after matching digest approval', async () => {
    await writeProject({ allow: ['Bash'] });
    await approveProjectPermissions();
    const loaded = await loadPermissionConfigs({ cwd: projectDir, configDir });
    expect(loaded.rules.allow).toEqual(['Bash']);
  });

  it('applies project permissions only for an exact workspace-bound digest', async () => {
    const previous = process.env.HELION_TRUST_PROJECT_PERMISSIONS_SHA256;
    try {
      const raw = JSON.stringify({ allow: ['Read'] });
      await fsp.writeFile(path.join(projectDir, 'permissions.json'), raw, 'utf8');
      process.env.HELION_TRUST_PROJECT_PERMISSIONS_SHA256 = await projectConfigTrustFingerprint(
        projectDir,
        raw,
      );
      const loaded = await loadPermissionConfigs({ cwd: projectDir, configDir });
      expect(loaded.rules.allow).toEqual(['Read']);

      await writeProject({ allow: ['Bash'] });
      const changed = await loadPermissionConfigs({ cwd: projectDir, configDir });
      expect(changed.rules.allow).toEqual([]);
      expect(changed.sources.find((source) => source.kind === 'project')?.applied).toBe(false);
    } finally {
      if (previous === undefined)
        Reflect.deleteProperty(process.env, 'HELION_TRUST_PROJECT_PERMISSIONS_SHA256');
      else process.env.HELION_TRUST_PROJECT_PERMISSIONS_SHA256 = previous;
    }
  });

  it('combines the user and project configs', async () => {
    await writeUser({ allow: ['Read'] });
    await writeProject({ allow: ['Glob'] });
    await approveProjectPermissions();
    const loaded = await loadPermissionConfigs({ cwd: projectDir, configDir });
    expect(loaded.rules.allow).toEqual(['Read', 'Glob']);
  });

  it('an explicit file overrides the project and user configs', async () => {
    await writeUser({ allow: ['Read'] });
    await writeProject({ allow: ['Glob'] });
    await approveProjectPermissions();
    const explicitPath = path.join(tmp, 'explicit.json');
    await fsp.writeFile(explicitPath, JSON.stringify({ allow: ['Bash(git:*)'] }), 'utf8');
    const loaded = await loadPermissionConfigs({
      cwd: projectDir,
      configDir,
      explicitPath,
    });
    expect(loaded.rules.allow).toEqual(['Read', 'Glob', 'Bash(git:*)']);
    const explicit = loaded.sources.find((s) => s.kind === 'explicit');
    expect(explicit?.applied).toBe(true);
  });

  it('throws on a malformed config', async () => {
    await writeUser({ allow: 'Read' });
    await expect(loadPermissionConfigs({ cwd: projectDir, configDir })).rejects.toThrow(
      PermissionConfigError,
    );
  });

  it('does not parse a malformed project config without a matching digest', async () => {
    // Untrusted bytes can be fingerprinted for the operator, but must not be
    // parsed or allowed to break the session before approval.
    await fsp.writeFile(path.join(projectDir, 'permissions.json'), '{ not json', 'utf8');
    await expect(loadPermissionConfigs({ cwd: projectDir, configDir })).resolves.toBeDefined();
  });

  it('throws when the explicit file does not exist', async () => {
    await expect(
      loadPermissionConfigs({
        cwd: projectDir,
        configDir,
        explicitPath: path.join(tmp, 'nope.json'),
      }),
    ).rejects.toThrow(/not found/);
  });
});
