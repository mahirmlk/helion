import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProvider } from '../src/lib/provider-factory.js';

let savedEnv: NodeJS.ProcessEnv;
beforeEach(() => {
  savedEnv = { ...process.env };
});
afterEach(() => {
  process.env = savedEnv;
});

describe('createProvider — a custom provider from models.yaml', () => {
  it('uses the prompted protocol when the model has to be asked (IMP-022)', async () => {
    const provider = await createProvider({
      providerId: 'my-llm',
      model: 'qwen2.5-coder:7b',
      options: { baseURL: 'http://127.0.0.1:1234/v1', toolCalling: 'prompted' },
    });

    // The prompted protocol, not a flag the adapter does not speak: the
    // provider must not throw, and the capability must say 'prompted'.
    expect(provider.constructor.name).toBe('PromptedProvider');
    expect(provider.capabilities.toolCalling).toBe('prompted');
  });

  it('does not advertise executable tools when tool calling is none (IMP-022)', async () => {
    const provider = await createProvider({
      providerId: 'my-llm',
      model: 'qwen2.5-coder:7b',
      options: { baseURL: 'http://127.0.0.1:1234/v1', toolCalling: 'none' },
    });
    expect(provider.capabilities.toolCalling).toBe('none');
  });

  it('builds a native tool-calling provider by default', async () => {
    const provider = await createProvider({
      providerId: 'my-llm',
      model: 'qwen2.5-coder:7b',
      options: { baseURL: 'http://127.0.0.1:1234/v1' },
    });
    expect(provider.capabilities.toolCalling).toBe('native');
  });

  it('rejects an unknown toolCalling value', async () => {
    await expect(
      createProvider({
        providerId: 'my-llm',
        model: 'qwen2.5-coder:7b',
        options: { baseURL: 'http://127.0.0.1:1234/v1', toolCalling: 'magic' },
      }),
    ).rejects.toThrow(/toolCalling must be one of/);
  });

  it('says what is missing when there is no baseURL', async () => {
    await expect(createProvider({ providerId: 'my-llm', model: 'm' })).rejects.toThrow(
      /needs a baseURL/,
    );
  });
});
