import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ModelProvider } from '@helion/agent-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildProgram } from '../src/program.js';

let tmp: string;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-program-'));
  process.chdir(tmp);
});
afterEach(async () => {
  process.chdir(os.homedir());
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  vi.restoreAllMocks();
});

const dummyProvider: ModelProvider = {
  id: 'anthropic',
  model: 'claude-3-5-sonnet-20241022',
  capabilities: {
    toolCalling: 'native',
    streaming: 'sse',
    maxContextTokens: 200_000,
    supportsImages: true,
    supportsPromptCache: true,
  },
  async *complete() {
    yield { type: 'message_end', finish_reason: 'stop' };
  },
  estimateTokens: () => 0,
  async countTokens() {
    return 0;
  },
};

function makeProviderFactory(): (m?: string) => Promise<ModelProvider> {
  return async () => dummyProvider;
}

describe('buildProgram', () => {
  it('produces help text that includes all subcommands', () => {
    const program = buildProgram({
      providerFactory: makeProviderFactory(),
      tools: [],
      systemPrompt: 'p',
    });
    const out = program.helpInformation();
    expect(out).toContain('Helion');
    expect(out).toContain('chat');
    expect(out).toContain('doctor');
    expect(out).toContain('sessions');
  });

  it('runs doctor and prints a report', async () => {
    const program = buildProgram({
      providerFactory: makeProviderFactory(),
      tools: [],
      systemPrompt: 'p',
    });
    const fetchMock = vi.fn(
      async () => new Response('', { status: 200 }),
    ) as unknown as typeof fetch;
    globalThis.fetch = fetchMock as typeof fetch;
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'helion', 'doctor']);
    const out = write.mock.calls.map((c) => c.join('')).join('');
    expect(out).toContain('helion doctor');
  });

  it('runs sessions list with empty result', async () => {
    const program = buildProgram({
      providerFactory: makeProviderFactory(),
      tools: [],
      systemPrompt: 'p',
    });
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'helion', 'sessions', 'list']);
    const out = write.mock.calls.map((c) => c.join('')).join('');
    expect(out).toContain('(no sessions)');
  });

  it('runs completion bash', async () => {
    const program = buildProgram({
      providerFactory: makeProviderFactory(),
      tools: [],
      systemPrompt: 'p',
    });
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync(['node', 'helion', 'completion', 'bash']);
    const out = write.mock.calls.map((c) => c.join('')).join('');
    expect(out).toContain('_helion_completion');
  });

  it('rejects `run` without a prompt', async () => {
    const program = buildProgram({
      providerFactory: makeProviderFactory(),
      toolsLoader: async () => [],
      systemPrompt: 'p',
    });
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const previous = process.exitCode;
    process.exitCode = undefined;
    await program.parseAsync(['node', 'helion', 'run']);
    const out = err.mock.calls.map((c) => c.join('')).join('');
    expect(out).toContain("required option '-p, --prompt <text>' not specified");
    expect(process.exitCode).toBe(1);
    process.exitCode = previous;
  });
});
