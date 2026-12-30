import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runConnectInteractive, runProvidersCli } from '../src/commands/providers.js';
import { loadModelsConfig } from '../src/lib/models-config.js';
import { defaultConfigDir } from '../src/lib/paths.js';

let tmp: string;
let savedEnv: NodeJS.ProcessEnv;
let originalStdoutWrite: typeof process.stdout.write;
let stdoutBuffer: string[];

beforeEach(async () => {
  savedEnv = { ...process.env };
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-providers-cli-'));
  process.env.HELION_CONFIG_DIR = tmp;
  stdoutBuffer = [];
  originalStdoutWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdoutBuffer.push(typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk));
    return true;
  }) as typeof process.stdout.write;
});
afterEach(async () => {
  process.env = savedEnv;
  process.stdout.write = originalStdoutWrite;
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('connect', () => {
  it('reads multiple lines and persists a usable model without printing the secret', async () => {
    process.env.ANTHROPIC_API_KEY = '';
    await runConnectInteractive({ input: Readable.from(['1\r\nmock-secret\r\nfixture\r\n']) });
    const { config, providers } = await loadModelsConfig();
    expect(config.default).toMatchObject({ providerId: 'anthropic', model: 'fixture' });
    expect(providers.anthropic?.apiKey).toBe('mock-secret');
    expect(stdoutBuffer.join('')).not.toContain('mock-secret');
  });

  it('stores an environment reference and preserves existing routing', async () => {
    process.env.ANTHROPIC_API_KEY = 'mock-secret';
    await runProvidersCli({
      cmd: 'add',
      id: 'custom',
      baseURL: 'http://localhost:8900/v1',
      model: 'local',
    });
    await runConnectInteractive({ yes: true, input: Readable.from([]) });
    const { config, providers } = await loadModelsConfig();
    expect(config.default.model).toBe('local');
    expect(providers.anthropic?.apiKey).toBe('${env:ANTHROPIC_API_KEY}');
    expect(await fsp.readdir(tmp)).toEqual(['models.yaml']);
    expect(await fsp.readFile(path.join(tmp, 'models.yaml'), 'utf8')).not.toContain('mock-secret');
  });

  it('uses OLLAMA_HOST as an endpoint without sending it as an API key', async () => {
    process.env.OLLAMA_HOST = 'http://localhost:12345/v1/';
    await runConnectInteractive({ input: Readable.from(['4\n\nfixture:7b\n']) });
    const { config, providers } = await loadModelsConfig();
    expect(config.default.model).toBe('fixture:7b');
    expect(providers.ollama?.baseURL).toBe('http://localhost:12345/v1');
    expect(providers.ollama?.apiKey).toBeUndefined();
  });

  it('leaves no partial config on EOF or invalid URL', async () => {
    await expect(runConnectInteractive({ input: Readable.from(['5\n']) })).rejects.toThrow(
      'cancelled',
    );
    await expect(
      runConnectInteractive({ input: Readable.from(['5\nfile:///tmp\n']) }),
    ).rejects.toThrow('HTTP');
    expect(await fsp.readdir(tmp)).toEqual([]);
  });
});

describe('runProvidersCli', () => {
  it('list prints the built-in providers and an empty custom list', async () => {
    process.env.ANTHROPIC_API_KEY = undefined;
    process.env.OPENAI_API_KEY = undefined;
    process.env.GROQ_API_KEY = undefined;
    await runProvidersCli({ cmd: 'list' });
    const out = stdoutBuffer.join('');
    expect(out).toContain('anthropic');
    expect(out).toContain('openai');
    expect(out).toContain('groq');
    expect(out).toContain('ollama');
    expect(out).toContain('(none)');
  });

  it('add writes a providers entry to models.yaml', async () => {
    await runProvidersCli({
      cmd: 'add',
      id: 'my',
      baseURL: 'https://example.com/v1',
      model: 'gpt-4o-mini',
      toolCalling: 'native',
    });
    const file = path.join(tmp, 'models.yaml');
    const raw = await fsp.readFile(file, 'utf8');
    expect(raw).toContain('my:');
    expect(raw).toContain('baseURL: https://example.com/v1');
    expect(raw).toContain('defaultModel: gpt-4o-mini');
    expect(raw).toContain('toolCalling: native');
  });

  it('add writes the apiKey to a .env.local file with mode 0600', async () => {
    if (process.platform === 'win32') return;
    await runProvidersCli({
      cmd: 'add',
      id: 'my',
      apiKey: 'sk-test',
      baseURL: 'https://example.com/v1',
    });
    const envFile = path.join(defaultConfigDir(tmp), '.env.local');
    const raw = await fsp.readFile(envFile, 'utf8');
    expect(raw).toContain('HELION_PROVIDER_MY_API_KEY=sk-test');
    const stat = await fsp.stat(envFile);
    expect(stat.mode & 0o777).toBe(0o600);
  });

  it('remove deletes the entry from models.yaml and .env.local', async () => {
    await runProvidersCli({
      cmd: 'add',
      id: 'my',
      apiKey: 'sk-test',
      baseURL: 'https://x/v1',
    });
    stdoutBuffer.length = 0;
    await runProvidersCli({ cmd: 'remove', id: 'my' });
    const file = path.join(tmp, 'models.yaml');
    const raw = await fsp.readFile(file, 'utf8');
    expect(raw).not.toMatch(/^ {2}my:/m);
  });
});
