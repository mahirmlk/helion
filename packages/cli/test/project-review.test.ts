import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildProjectReview } from '../src/lib/project-review.js';

let tmp: string;
let configDir: string;
const savedEnv = { ...process.env };

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-project-review-'));
  configDir = path.join(tmp, 'config');
  await fsp.mkdir(path.join(tmp, '.helion'), { recursive: true });
  await fsp.mkdir(configDir, { recursive: true });
  process.env.HELION_CONFIG_DIR = configDir;
  process.env.HELION_ALLOW_PROJECT_HOOKS = undefined;
});

afterEach(async () => {
  process.env = { ...savedEnv };
  await fsp.rm(tmp, { recursive: true, force: true });
});

async function write(root: string, rel: string, content: string): Promise<void> {
  const abs = path.join(root, rel);
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  await fsp.writeFile(abs, content, 'utf8');
}

describe('buildProjectReview', () => {
  it('reports rule presence, active digest, and untrusted state without content', async () => {
    await write(tmp, path.join('.helion', 'rules.md'), '- secret-rule-marker\n');
    const snapshot = await buildProjectReview(tmp);
    const local = snapshot.rules.sources.find((s) => s.path === '.helion/rules.md');
    expect(local?.present).toBe(true);
    expect(snapshot.rules.active?.source).toBe('.helion/rules.md');
    expect(snapshot.rules.active?.trusted).toBe(false);
    expect(snapshot.rules.active?.digestShort).toHaveLength(12);
    expect(JSON.stringify(snapshot)).not.toContain('secret-rule-marker');
  });

  it('blocks project hook events until explicitly allowed, leaking no commands', async () => {
    await write(
      tmp,
      path.join('.helion', 'hooks.json'),
      JSON.stringify({ 'pre-tool-call': [{ command: 'secret-hook-marker' }] }),
    );
    const blocked = await buildProjectReview(tmp);
    expect(blocked.hooks.project.present).toBe(true);
    expect(blocked.hooks.project.allowed).toBe(false);
    expect(blocked.hooks.project.events).toEqual([]);
    expect(JSON.stringify(blocked)).not.toContain('secret-hook-marker');

    process.env.HELION_ALLOW_PROJECT_HOOKS = '1';
    const allowed = await buildProjectReview(tmp);
    expect(allowed.hooks.project.allowed).toBe(true);
    expect(allowed.hooks.project.events).toEqual(['pre-tool-call']);
    expect(JSON.stringify(allowed)).not.toContain('secret-hook-marker');
  });

  it('exposes only the endpoint host, never credentials', async () => {
    await write(
      configDir,
      'models.yaml',
      [
        'models:',
        '  default:',
        '    providerId: openai',
        '    model: gpt-test',
        'providers:',
        '  openai:',
        '    type: openai',
        '    apiKey: sk-secret-marker',
        '    baseURL: https://api.example.test/v1',
        '',
      ].join('\n'),
    );
    const snapshot = await buildProjectReview(tmp);
    expect(snapshot.endpoint.providerId).toBe('openai');
    expect(snapshot.endpoint.model).toBe('gpt-test');
    expect(snapshot.endpoint.host).toBe('api.example.test');
    expect(JSON.stringify(snapshot)).not.toContain('sk-secret-marker');
  });

  it('reports trust as not-configured when no decisions file exists', async () => {
    const snapshot = await buildProjectReview(tmp);
    expect(snapshot.trust).toEqual({ state: 'not-configured', fingerprintShort: null });
  });
});
