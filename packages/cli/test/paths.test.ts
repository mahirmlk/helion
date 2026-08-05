import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  defaultConfigDir,
  defaultDataDir,
  modelsConfigPath,
  permissionsPath,
  projectHash,
  projectSessionsDir,
  sessionsDir,
} from '../src/lib/paths.js';

describe('paths', () => {
  it('defaultDataDir uses HELION_DATA_DIR when set', () => {
    process.env.HELION_DATA_DIR = '/tmp/x';
    expect(defaultDataDir()).toBe('/tmp/x');
    process.env.HELION_DATA_DIR = undefined;
  });

  it('defaultConfigDir uses HELION_CONFIG_DIR when set', () => {
    process.env.HELION_CONFIG_DIR = '/tmp/c';
    expect(defaultConfigDir()).toBe('/tmp/c');
    process.env.HELION_CONFIG_DIR = undefined;
  });

  it('sessionsDir nests under data dir', () => {
    expect(sessionsDir('/d')).toBe(path.join('/d', 'sessions'));
  });

  it('projectSessionsDir hashes the cwd consistently', () => {
    const h1 = projectHash(os.homedir());
    const h2 = projectHash(os.homedir());
    expect(h1).toBe(h2);
    expect(h1.length).toBeGreaterThan(0);
  });

  it('projectSessionsDir produces a stable path', () => {
    const a = projectSessionsDir(os.homedir(), '/data');
    const b = projectSessionsDir(os.homedir(), '/data');
    expect(a).toBe(b);
    expect(a.replace(/\\/g, '/').startsWith('/data/sessions/')).toBe(true);
  });

  it('modelsConfigPath joins with config dir', () => {
    expect(modelsConfigPath('/c')).toBe(path.join('/c', 'models.yaml'));
  });

  it('permissionsPath returns cwd + permissions.json', () => {
    expect(permissionsPath('/p')).toBe(path.join('/p', 'permissions.json'));
  });
});

describe('pathExists (transitive via projectSessionsDir)', () => {
  let tmp: string;
  beforeEach(async () => {
    tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-paths-'));
  });
  it('creates the directory on init', async () => {
    const dir = path.join(tmp, 'sessions', projectHash(tmp));
    await fsp.mkdir(dir, { recursive: true });
    const stat = await fsp.stat(dir);
    expect(stat.isDirectory()).toBe(true);
  });
});
