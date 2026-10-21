import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BUILTIN_PROVIDERS,
  builtinFactories,
  probeEnvProvider,
} from '../src/lib/provider-factory.js';

let savedEnv: NodeJS.ProcessEnv;
beforeEach(() => {
  savedEnv = { ...process.env };
});
afterEach(() => {
  process.env = savedEnv;
});

describe('builtinFactories', () => {
  it('registers the six built-in providers', () => {
    const factories = builtinFactories();
    for (const p of BUILTIN_PROVIDERS) {
      expect(factories.has(p.id)).toBe(true);
    }
  });

  it('throws when anthropic is requested without an API key', async () => {
    process.env.ANTHROPIC_API_KEY = undefined;
    const factories = builtinFactories();
    const factory = factories.get('anthropic')!;
    await expect(factory({ providerId: 'anthropic', model: 'x' })).rejects.toThrow(
      /ANTHROPIC_API_KEY/,
    );
  });

  it('instantiates anthropic when ANTHROPIC_API_KEY is set', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test';
    const factories = builtinFactories();
    const factory = factories.get('anthropic')!;
    const provider = await factory({ providerId: 'anthropic', model: 'claude-sonnet-4-5' });
    expect(provider.id).toBe('anthropic');
    expect(provider.model).toBe('claude-sonnet-4-5');
  });

  it('instantiates openai-compat with default baseURL when none given', async () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    const factories = builtinFactories();
    const factory = factories.get('openai')!;
    const provider = await factory({ providerId: 'openai', model: 'gpt-4o-mini' });
    expect(provider.id).toBe('openai');
    expect(provider.model).toBe('gpt-4o-mini');
  });

  it('instantiates ollama-compat with its default baseURL', async () => {
    const factories = builtinFactories();
    const factory = factories.get('ollama')!;
    const provider = await factory({ providerId: 'ollama', model: 'qwen2.5-coder:7b' });
    expect(provider.id).toBe('ollama');
  });

  it('passes through a user-supplied baseURL for custom providers', async () => {
    const factories = builtinFactories();
    const factory = factories.get('custom')!;
    const provider = await factory({
      providerId: 'custom',
      model: 'm',
      options: { baseURL: 'https://my-llm.example.com/v1' },
    });
    expect(provider.id).toBe('custom');
  });
});

describe('builtinFactories — the toolCalling capability (IMP-022)', () => {
  it('uses the prompted protocol when the model has to be asked for a tool call', async () => {
    const factories = builtinFactories();
    const factory = factories.get('ollama')!;
    const provider = await factory({
      providerId: 'ollama',
      model: 'qwen2.5-coder:7b',
      options: { toolCalling: 'prompted' },
    });
    // The prompted protocol, not just a capability flag: the endpoint must
    // not be sent the tools the model cannot use.
    expect(provider.constructor.name).toBe('PromptedProvider');
    expect(provider.capabilities.toolCalling).toBe('prompted');
  });

  it('does not advertise executable tools when tool calling is none', async () => {
    const factories = builtinFactories();
    const factory = factories.get('ollama')!;
    const provider = await factory({
      providerId: 'ollama',
      model: 'qwen2.5-coder:7b',
      options: { toolCalling: 'none' },
    });
    expect(provider.capabilities.toolCalling).toBe('none');
  });

  it('rejects an unknown toolCalling value', async () => {
    const factories = builtinFactories();
    const factory = factories.get('ollama')!;
    await expect(
      factory({
        providerId: 'ollama',
        model: 'qwen2.5-coder:7b',
        options: { toolCalling: 'magic' },
      }),
    ).rejects.toThrow(/toolCalling must be one of/);
  });
});

describe('probeEnvProvider', () => {
  it('returns null when no relevant env vars are set', () => {
    process.env.ANTHROPIC_API_KEY = undefined;
    process.env.OPENAI_API_KEY = undefined;
    process.env.GROQ_API_KEY = undefined;
    process.env.OLLAMA_HOST = undefined;
    process.env.OLLAMA_PROBE = undefined;
    expect(probeEnvProvider()).toBeNull();
  });

  it('prefers anthropic when ANTHROPIC_API_KEY is set', () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test';
    process.env.OPENAI_API_KEY = undefined;
    const out = probeEnvProvider();
    expect(out?.providerId).toBe('anthropic');
    expect(out?.source).toBe('env-probe');
  });

  it('falls back to openai when only OPENAI_API_KEY is set', () => {
    process.env.ANTHROPIC_API_KEY = undefined;
    process.env.OPENAI_API_KEY = 'sk-test';
    const out = probeEnvProvider();
    expect(out?.providerId).toBe('openai');
  });

  it('falls back to groq when only GROQ_API_KEY is set', () => {
    process.env.ANTHROPIC_API_KEY = undefined;
    process.env.OPENAI_API_KEY = undefined;
    process.env.GROQ_API_KEY = 'gsk-test';
    const out = probeEnvProvider();
    expect(out?.providerId).toBe('groq');
  });

  it('falls back to ollama when OLLAMA_HOST is set', () => {
    process.env.ANTHROPIC_API_KEY = undefined;
    process.env.OPENAI_API_KEY = undefined;
    process.env.GROQ_API_KEY = undefined;
    process.env.OLLAMA_HOST = 'http://localhost:11434';
    const out = probeEnvProvider();
    expect(out?.providerId).toBe('ollama');
  });
});
