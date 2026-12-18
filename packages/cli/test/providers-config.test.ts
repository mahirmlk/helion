import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type ProviderConfig,
  loadModelsConfig,
  validateFullConfig,
} from '../src/lib/models-config.js';

let tmp: string;
let savedEnv: NodeJS.ProcessEnv;
beforeEach(async () => {
  savedEnv = { ...process.env };
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-providers-'));
  process.env.HELION_CONFIG_DIR = tmp;
});
afterEach(async () => {
  process.env = savedEnv;
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('validateFullConfig', () => {
  it('returns null when no models block is present', () => {
    expect(validateFullConfig({ providers: {} })).toBeNull();
  });

  it('parses a config with only models', () => {
    const out = validateFullConfig({
      models: { default: { providerId: 'anthropic', model: 'm' } },
    });
    expect(out?.config.default.providerId).toBe('anthropic');
    expect(out?.providers).toEqual({});
  });

  it('parses a config with providers', () => {
    const out = validateFullConfig({
      models: { default: { providerId: 'my', model: 'm' } },
      providers: {
        my: { type: 'openai', baseURL: 'https://x/v1', defaultModel: 'gpt-4o-mini' },
      },
    });
    expect(out?.providers.my?.type).toBe('openai');
    expect(out?.providers.my?.baseURL).toBe('https://x/v1');
  });

  it('rejects an unknown type', () => {
    expect(() =>
      validateFullConfig({
        models: { default: { providerId: 'a', model: 'm' } },
        providers: { a: { type: 'bogus' as 'openai' } },
      }),
    ).toThrow(/type must be one of/);
  });

  it('rejects an unknown toolCalling value', () => {
    expect(() =>
      validateFullConfig({
        models: { default: { providerId: 'a', model: 'm' } },
        providers: { a: { type: 'openai', toolCalling: 'magic' as 'native' } },
      }),
    ).toThrow(/toolCalling must be one of/);
  });

  it('accepts the protocol: openai field on custom providers', () => {
    const out = validateFullConfig({
      models: { default: { providerId: 'acme', model: 'm' } },
      providers: { acme: { type: 'custom', protocol: 'openai', baseURL: 'https://x/v1' } },
    });
    expect(out?.providers.acme?.protocol).toBe('openai');
    expect(out?.providers.acme?.type).toBe('custom');
  });
});

describe('loadModelsConfig with providers block', () => {
  it('loads a yaml file that contains a providers section', async () => {
    const file = path.join(tmp, 'models.yaml');
    await fsp.writeFile(
      file,
      [
        'models:',
        '  default:',
        '    providerId: my',
        '    model: m',
        'providers:',
        '  my:',
        '    type: openai',
        '    baseURL: https://example/v1',
        '    defaultModel: gpt-4o-mini',
        '',
      ].join('\n'),
      'utf8',
    );
    const { config, providers } = await loadModelsConfig(file);
    expect(config.default.providerId).toBe('my');
    expect((providers.my as ProviderConfig).baseURL).toBe('https://example/v1');
  });

  it('returns empty providers map when no providers section is present', async () => {
    const file = path.join(tmp, 'models.yaml');
    await fsp.writeFile(
      file,
      'models:\n  default:\n    providerId: anthropic\n    model: m\n',
      'utf8',
    );
    const { providers } = await loadModelsConfig(file);
    expect(providers).toEqual({});
  });

  it('rejects a yaml file whose providers block is malformed', async () => {
    const file = path.join(tmp, 'models.yaml');
    await fsp.writeFile(
      file,
      'models:\n  default: { providerId: a, model: m }\nproviders: { a: { type: bogus } }\n',
      'utf8',
    );
    await expect(loadModelsConfig(file)).rejects.toThrow(/type must be one of/);
  });
});
