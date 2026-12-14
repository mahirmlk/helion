import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ModelProvider } from '@helion/agent-core';
import { PermissionLocalStore, PersistentPermissionEngine } from '@helion/permissions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildProgram } from '../src/program.js';

let tmp: string;
let previousDataDir: string | undefined;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-program-'));
  previousDataDir = process.env.HELION_DATA_DIR;
  process.env.HELION_DATA_DIR = path.join(tmp, 'helion-data');
  process.chdir(tmp);
});
afterEach(async () => {
  process.chdir(os.homedir());
  if (previousDataDir === undefined) Reflect.deleteProperty(process.env, 'HELION_DATA_DIR');
  else process.env.HELION_DATA_DIR = previousDataDir;
  await fsp.rm(tmp, { recursive: true, force: true });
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
    const runCommand = program.commands.find((command) => command.name() === 'run');
    expect(runCommand?.description()).toContain('actions needing ask approval are denied');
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

  it('revokes persistent permissions for one project', async () => {
    const project = path.join(tmp, 'project');
    await fsp.mkdir(project);
    const store = PermissionLocalStore.forProject(project, path.join(tmp, 'helion-config'));
    const action = {
      kind: 'network' as const,
      tool: 'web_read',
      url: 'https://example.com/article',
      argsDigest: 'article',
    };
    const engine = new PersistentPermissionEngine({}, store);
    engine.remember(action, 'allow', 'always');
    expect(await engine.check(action)).toBe('allow');

    const program = buildProgram({
      providerFactory: makeProviderFactory(),
      tools: [],
      systemPrompt: 'p',
    });
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync([
      'node',
      'helion',
      'permissions',
      'revoke-project',
      '--cwd',
      project,
      '--config-dir',
      path.join(tmp, 'helion-config'),
    ]);
    const out = write.mock.calls.map((call) => call.join('')).join('');

    expect(out).toContain('Revoked persistent permissions');
    expect(await new PersistentPermissionEngine({}, store).check(action)).toBe('ask');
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
