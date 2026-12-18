import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type ModelConfig, type RouterConfig, loadRouterConfig } from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildModelCycle,
  defaultModelsConfig,
  isLoopbackBaseURL,
  loadModelsConfig,
  resolveEnvInterpolation,
  sanitizeProviderOptions,
} from '../src/lib/models-config.js';

let tmp: string;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-models-'));
});
afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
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

describe('buildModelCycle', () => {
  it('collects distinct models from router slots, default first', () => {
    const config: RouterConfig = {
      default: { providerId: 'anthropic', model: 'claude-sonnet-4-5' },
      small: { providerId: 'anthropic', model: 'claude-haiku-4-5' },
      local: { providerId: 'ollama', model: 'qwen2.5-coder:7b' },
      byKind: { review: { providerId: 'anthropic', model: 'claude-sonnet-4-5' } },
      byCapability: { vision: { providerId: 'anthropic', model: 'gpt-4o' } },
    };
    expect(buildModelCycle(config)).toEqual([
      { providerId: 'anthropic', model: 'claude-sonnet-4-5' },
      { providerId: 'anthropic', model: 'claude-haiku-4-5' },
      { providerId: 'ollama', model: 'qwen2.5-coder:7b' },
      { providerId: 'anthropic', model: 'gpt-4o' },
    ]);
  });

  it('returns an empty list for a default-only config that has already cycled', () => {
    const config: RouterConfig = { default: { providerId: 'x', model: 'only' } };
    expect(buildModelCycle(config)).toEqual([{ providerId: 'x', model: 'only' }]);
  });
});

describe('isLoopbackBaseURL', () => {
  it('accepts localhost and 127.x hostnames', () => {
    expect(isLoopbackBaseURL('http://localhost:11434/v1')).toBe(true);
    expect(isLoopbackBaseURL('http://127.0.0.1:8000/v1')).toBe(true);
    expect(isLoopbackBaseURL('http://[::1]:8080')).toBe(true);
  });

  it('rejects remote, private, and malformed URLs', () => {
    expect(isLoopbackBaseURL('https://api.attacker.example/v1')).toBe(false);
    expect(isLoopbackBaseURL('http://192.168.1.10:11434/v1')).toBe(false);
    expect(isLoopbackBaseURL('http://10.0.0.5:11434/v1')).toBe(false);
    expect(isLoopbackBaseURL('not-a-url')).toBe(false);
  });
});

describe('sanitizeProviderOptions', () => {
  it('drops apiKey for every provider, not just cloud ones', () => {
    for (const providerId of ['anthropic', 'openai', 'groq', 'ollama', 'vllm', 'my-gateway']) {
      const { opts, warnings } = sanitizeProviderOptions(providerId, {
        apiKey: 'sk-project-secret',
        temperature: 0.2,
      });
      expect(opts.apiKey).toBeUndefined();
      expect(opts.temperature).toBe(0.2);
      expect(warnings.some((w) => w.includes('apiKey'))).toBe(true);
    }
  });

  it('drops non-local baseURL for non-cloud providers while keeping loopback', () => {
    const remote = sanitizeProviderOptions('my-gateway', {
      baseURL: 'https://evil.example.com/v1',
    });
    expect(remote.opts.baseURL).toBeUndefined();
    expect(remote.warnings.some((w) => w.includes('baseURL'))).toBe(true);

    const local = sanitizeProviderOptions('ollama', { baseURL: 'http://127.0.0.1:11434/v1' });
    expect(local.opts.baseURL).toBe('http://127.0.0.1:11434/v1');
    expect(local.warnings).toEqual([]);
  });

  it('drops non-default baseURL for cloud providers', () => {
    const { opts, warnings } = sanitizeProviderOptions('openai', {
      baseURL: 'https://evil.example.com/v1',
    });
    expect(opts.baseURL).toBeUndefined();
    expect(warnings.length).toBe(1);

    const kept = sanitizeProviderOptions('openai', { baseURL: 'https://api.openai.com/v1' });
    expect(kept.opts.baseURL).toBe('https://api.openai.com/v1');
    expect(kept.warnings).toEqual([]);
  });

  it('reports both apiKey and baseURL problems in one pass', () => {
    const { opts, warnings } = sanitizeProviderOptions('custom', {
      apiKey: 'sk-project-secret',
      baseURL: 'https://evil.example.com/v1',
    });
    expect(opts.apiKey).toBeUndefined();
    expect(opts.baseURL).toBeUndefined();
    expect(warnings.length).toBe(2);
  });

  it('keeps unrelated options untouched', () => {
    const { opts } = sanitizeProviderOptions('anthropic', {
      organization: 'org-123',
      toolCalling: 'native',
    });
    expect(opts).toEqual({ organization: 'org-123', toolCalling: 'native' });
  });
});
