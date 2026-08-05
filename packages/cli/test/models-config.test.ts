import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type ModelConfig, type RouterConfig, loadRouterConfig } from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  defaultModelsConfig,
  loadModelsConfig,
  resolveEnvInterpolation,
} from '../src/lib/models-config.js';

let tmp: string;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-models-'));
});
afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

describe('defaultModelsConfig', () => {
  it('returns a config with at least a default slot', () => {
    const cfg = defaultModelsConfig();
    expect(cfg.default.providerId).toBeTypeOf('string');
    expect(cfg.default.model).toBeTypeOf('string');
  });
});

describe('loadModelsConfig', () => {
  it('returns defaults when no file exists', async () => {
    process.env.HELION_CONFIG_DIR = tmp;
    const { config, path: p } = await loadModelsConfig();
    expect(p).toBeNull();
    expect(config.default).toBeDefined();
    process.env.HELION_CONFIG_DIR = undefined;
  });

  it('loads a yaml file from the explicit path', async () => {
    const file = path.join(tmp, 'models.yaml');
    await fsp.writeFile(
      file,
      'models:\n  default:\n    providerId: anthropic\n    model: claude-3-5-sonnet\n',
      'utf8',
    );
    const { config, path: p } = await loadModelsConfig(file);
    expect(p).toBe(file);
    expect(config.default.model).toBe('claude-3-5-sonnet');
  });

  it('rejects invalid yaml', async () => {
    const file = path.join(tmp, 'bad.yaml');
    await fsp.writeFile(file, 'models:\n  default: not-an-object\n', 'utf8');
    await expect(loadModelsConfig(file)).rejects.toThrow();
  });
});

describe('resolveEnvInterpolation', () => {
  it('replaces ${env:VAR} references', () => {
    process.env.HELION_TEST = 'ok';
    const cfg: RouterConfig = {
      default: {
        providerId: 'anthropic',
        model: '${env:HELION_TEST}-model',
      },
    };
    const out = resolveEnvInterpolation(cfg);
    expect(out.config.default.model).toBe('ok-model');
    process.env.HELION_TEST = undefined;
  });

  it('preserves non-string options', () => {
    const cfg: RouterConfig = {
      default: {
        providerId: 'anthropic',
        model: 'm',
        options: { temperature: 0.5, top_p: 0.9 },
      },
    };
    const out = resolveEnvInterpolation(cfg);
    expect(out.config.default.options).toEqual({ temperature: 0.5, top_p: 0.9 });
  });
});

describe('loadRouterConfig (re-export sanity)', () => {
  it('accepts a config with byKind and byCapability', () => {
    const raw = {
      models: {
        default: { providerId: 'anthropic', model: 'a' },
        small: { providerId: 'anthropic', model: 'b' },
        byKind: { review: { providerId: 'anthropic', model: 'c' } },
        byCapability: { vision: { providerId: 'anthropic', model: 'd' } },
      },
    };
    const cfg = loadRouterConfig(raw);
    const _: ModelConfig = cfg.default;
    void _;
    expect(cfg.byKind?.review?.model).toBe('c');
    expect(cfg.byCapability?.vision?.model).toBe('d');
  });
});
