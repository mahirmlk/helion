import { describe, expect, it } from 'vitest';
import type { ModelProvider, ProviderId } from '../src/provider.js';
import {
  ModelRouter,
  type ProviderFactory,
  ProviderRegistry,
  interpolateEnv,
  loadRouterConfig,
} from '../src/router.js';

function fakeProvider(model: string): ModelProvider {
  return {
    id: 'custom' as ProviderId,
    model,
    capabilities: {
      toolCalling: 'native',
      streaming: 'sse',
      maxContextTokens: 8000,
      supportsImages: false,
      supportsPromptCache: false,
    },
    async *complete() {
      yield { type: 'message_start' };
      yield { type: 'message_end', finish_reason: 'stop' };
    },
    estimateTokens: () => 0,
    async countTokens() {
      return 0;
    },
  };
}

function makeFactory(): ProviderFactory {
  return (config) => fakeProvider(config.model);
}

describe('ProviderRegistry', () => {
  it('creates providers on demand and caches by config', () => {
    const reg = new ProviderRegistry();
    reg.register('test', makeFactory());
    const p1 = reg.getOrCreate({ providerId: 'test', model: 'm1' });
    const p2 = reg.getOrCreate({ providerId: 'test', model: 'm1' });
    expect(p1).toBe(p2);
    const p3 = reg.getOrCreate({ providerId: 'test', model: 'm2' });
    expect(p3).not.toBe(p1);
  });

  it('throws for unknown provider', () => {
    const reg = new ProviderRegistry();
    expect(() => reg.getOrCreate({ providerId: 'nope', model: 'm' })).toThrow(/Unknown provider/);
  });

  it('setOverride returns the override for any config', () => {
    const reg = new ProviderRegistry();
    reg.register('test', makeFactory());
    const override = fakeProvider('override');
    reg.setOverride(override);
    expect(reg.getOrCreate({ providerId: 'test', model: 'x' })).toBe(override);
  });

  it('clearCache forgets cached providers', () => {
    const reg = new ProviderRegistry();
    reg.register('test', makeFactory());
    const p1 = reg.getOrCreate({ providerId: 'test', model: 'm1' });
    reg.clearCache();
    const p2 = reg.getOrCreate({ providerId: 'test', model: 'm1' });
    expect(p1).not.toBe(p2);
  });
});

describe('ModelRouter', () => {
  it('picks the default when no constraints', () => {
    const reg = new ProviderRegistry();
    reg.register('a', makeFactory());
    const router = new ModelRouter(reg, { default: { providerId: 'a', model: 'm1' } });
    expect(router.pick({ kind: 'default' }).model).toBe('m1');
  });

  it('picks local when localOnly is true', () => {
    const reg = new ProviderRegistry();
    reg.register('a', makeFactory());
    reg.register('b', makeFactory());
    const router = new ModelRouter(reg, {
      default: { providerId: 'a', model: 'm1' },
      local: { providerId: 'b', model: 'qwen' },
    });
    expect(router.pick({ kind: 'default', localOnly: true }).model).toBe('qwen');
  });

  it('picks small when budget is cheap', () => {
    const reg = new ProviderRegistry();
    reg.register('a', makeFactory());
    reg.register('b', makeFactory());
    const router = new ModelRouter(reg, {
      default: { providerId: 'a', model: 'big' },
      small: { providerId: 'b', model: 'haiku' },
    });
    expect(router.pick({ kind: 'default', budget: 'cheap' }).model).toBe('haiku');
  });

  it('picks byKind when kind is set', () => {
    const reg = new ProviderRegistry();
    reg.register('a', makeFactory());
    reg.register('b', makeFactory());
    const router = new ModelRouter(reg, {
      default: { providerId: 'a', model: 'm1' },
      byKind: { review: { providerId: 'b', model: 'reviewer' } },
    });
    expect(router.pick({ kind: 'review' }).model).toBe('reviewer');
  });

  it('picks review when kind is review (shortcut)', () => {
    const reg = new ProviderRegistry();
    reg.register('a', makeFactory());
    reg.register('b', makeFactory());
    const router = new ModelRouter(reg, {
      default: { providerId: 'a', model: 'm1' },
      review: { providerId: 'b', model: 'r' },
    });
    expect(router.pick({ kind: 'review' }).model).toBe('r');
  });

  it('picks byCapability for tasks with capabilities', () => {
    const reg = new ProviderRegistry();
    reg.register('a', makeFactory());
    reg.register('b', makeFactory());
    const router = new ModelRouter(reg, {
      default: { providerId: 'a', model: 'm1' },
      byCapability: { vision: { providerId: 'b', model: 'vision-pro' } },
    });
    expect(router.pick({ kind: 'default', capabilities: ['vision'] }).model).toBe('vision-pro');
  });
});

describe('loadRouterConfig', () => {
  it('parses a minimal config', () => {
    const out = loadRouterConfig({
      models: { default: { providerId: 'anthropic', model: 'claude-sonnet-4-5' } },
    });
    expect(out.default).toEqual({ providerId: 'anthropic', model: 'claude-sonnet-4-5' });
  });

  it('parses all slots', () => {
    const out = loadRouterConfig({
      models: {
        default: { providerId: 'a', model: 'm1' },
        small: { providerId: 'a', model: 'm2' },
        local: { providerId: 'b', model: 'q' },
        review: { providerId: 'a', model: 'm3' },
        byKind: { review: { providerId: 'a', model: 'm3' } },
        byCapability: { vision: { providerId: 'b', model: 'q-vision' } },
      },
    });
    expect(out.default.model).toBe('m1');
    expect(out.small?.model).toBe('m2');
    expect(out.local?.model).toBe('q');
    expect(out.review?.model).toBe('m3');
    expect(out.byKind?.review?.model).toBe('m3');
    expect(out.byCapability?.vision?.model).toBe('q-vision');
  });

  it('parses options', () => {
    const out = loadRouterConfig({
      models: {
        default: {
          providerId: 'a',
          model: 'm1',
          options: { baseURL: 'http://x', maxContextTokens: 32000 },
        },
      },
    });
    expect(out.default.options).toEqual({ baseURL: 'http://x', maxContextTokens: 32000 });
  });

  it('throws when default is missing', () => {
    expect(() => loadRouterConfig({ models: {} })).toThrow(/default is required/);
  });

  it('throws on unknown model slot', () => {
    expect(() =>
      loadRouterConfig({ models: { default: { providerId: 'a', model: 'm' }, weird: {} } }),
    ).toThrow(/unknown model slot/);
  });

  it('throws when providerId is missing', () => {
    expect(() => loadRouterConfig({ models: { default: { model: 'm' } } })).toThrow(
      /providerId is required/,
    );
  });
});

describe('interpolateEnv', () => {
  it('replaces ${env:VAR} with process.env value', () => {
    process.env.TEST_VAR = 'hello';
    expect(interpolateEnv('prefix ${env:TEST_VAR} suffix')).toBe('prefix hello suffix');
    process.env.TEST_VAR = undefined;
  });

  it('throws MissingEnvVarError for missing vars', () => {
    expect(() => interpolateEnv('${env:DEFINITELY_NOT_SET_XYZ}')).toThrow(
      /Missing env var DEFINITELY_NOT_SET_XYZ in models\.yaml interpolation/,
    );
  });

  it('passes through strings without placeholders', () => {
    expect(interpolateEnv('plain string')).toBe('plain string');
  });
});
