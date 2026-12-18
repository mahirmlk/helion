import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { discoverPlugins, loadPlugin } from '../src/index.js';

let tmp: string;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-plugins-'));
});
afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('loadPlugin', () => {
  it('returns null when plugin.json is missing', async () => {
    const out = await loadPlugin(tmp);
    expect(out).toBeNull();
  });

  it('returns null for a malformed manifest', async () => {
    await fsp.writeFile(path.join(tmp, 'plugin.json'), '{}', 'utf8');
    expect(await loadPlugin(tmp)).toBeNull();
  });

  it('loads a valid plugin', async () => {
    await fsp.writeFile(
      path.join(tmp, 'plugin.json'),
      JSON.stringify({ name: 'demo', version: '0.1.0' }),
      'utf8',
    );
    const p = await loadPlugin(tmp);
    expect(p?.manifest.name).toBe('demo');
  });
});

describe('discoverPlugins', () => {
  it('finds user-level plugins by default (project plugins need opt-in)', async () => {
    const userDir = path.join(tmp, 'cfg', 'plugins', 'alpha');
    const projectDir = path.join(tmp, 'project', '.helion', 'plugins', 'beta');
    await fsp.mkdir(userDir, { recursive: true });
    await fsp.mkdir(projectDir, { recursive: true });
    await fsp.writeFile(
      path.join(userDir, 'plugin.json'),
      JSON.stringify({ name: 'alpha', version: '0.1.0' }),
      'utf8',
    );
    await fsp.writeFile(
      path.join(projectDir, 'plugin.json'),
      JSON.stringify({ name: 'beta', version: '0.1.0' }),
      'utf8',
    );
    const plugins = await discoverPlugins({
      cwd: path.join(tmp, 'project'),
      configDir: path.join(tmp, 'cfg'),
    });
    const names = plugins.map((p) => p.manifest.name).sort();
    expect(names).toContain('alpha');
    expect(names).not.toContain('beta');
  });

  it('finds project-level plugins when HELION_ALLOW_PROJECT_PLUGINS=1', async () => {
    const prev = process.env.HELION_ALLOW_PROJECT_PLUGINS;
    process.env.HELION_ALLOW_PROJECT_PLUGINS = '1';
    try {
      const projectDir = path.join(tmp, 'project', '.helion', 'plugins', 'beta');
      await fsp.mkdir(projectDir, { recursive: true });
      await fsp.writeFile(
        path.join(projectDir, 'plugin.json'),
        JSON.stringify({ name: 'beta', version: '0.1.0' }),
        'utf8',
      );
      const plugins = await discoverPlugins({
        cwd: path.join(tmp, 'project'),
        configDir: path.join(tmp, 'cfg'),
      });
      const names = plugins.map((p) => p.manifest.name).sort();
      expect(names).toContain('beta');
    } finally {
      if (prev === undefined) unsetEnv('HELION_ALLOW_PROJECT_PLUGINS');
      else process.env.HELION_ALLOW_PROJECT_PLUGINS = prev;
    }
  });
});

/** Remove an env var (`delete` is the correct Node API here). */
function unsetEnv(name: string): void {
  delete (process.env as Record<string, string | undefined>)[name];
}
