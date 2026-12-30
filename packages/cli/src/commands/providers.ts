import { promises as fsp } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { defaultModelsConfig } from '../lib/models-config.js';
import { defaultConfigDir, modelsConfigPath, pathExists } from '../lib/paths.js';
import {
  BUILTIN_PROVIDERS,
  probeEnvProvider,
  probeOllamaReachable,
} from '../lib/provider-factory.js';

type Command = 'list' | 'add' | 'remove' | 'test';

export type ProvidersFlags = {
  cmd: Command;
  id?: string;
  apiKey?: string;
  baseURL?: string;
  model?: string;
  toolCalling?: 'native' | 'prompted' | 'none';
  protocol?: 'openai';
  yes?: boolean;
  cwd?: string;
};

export async function runProvidersCli(flags: ProvidersFlags): Promise<void> {
  switch (flags.cmd) {
    case 'list':
      await runList();
      break;
    case 'add':
      if (!flags.id) {
        throw new Error(
          'helion providers add <id> requires an id (e.g. anthropic, openai, my-local)',
        );
      }
      await runAdd(flags);
      break;
    case 'remove':
      if (!flags.id) {
        throw new Error('helion providers remove <id> requires an id');
      }
      await runRemove(flags.id);
      break;
    case 'test':
      if (!flags.id) {
        throw new Error('helion providers test <id> requires an id');
      }
      await runTest(flags.id);
      break;
  }
}

async function runList(): Promise<void> {
  const cfg = await readProvidersConfig();
  const envLines: string[] = [];
  for (const p of BUILTIN_PROVIDERS) {
    for (const envVar of p.envVars) {
      const present = process.env[envVar] ? '\u2713' : '\u00b7';
      envLines.push(`  ${present} ${envVar}`);
    }
  }

  const ollamaOk = await probeOllamaReachable();
  process.stdout.write('Built-in providers\n');
  process.stdout.write('------------------\n');
  for (const p of BUILTIN_PROVIDERS) {
    const envStatus = p.envVars.map((v) => (process.env[v] ? `${v} set` : `${v} unset`)).join(', ');
    process.stdout.write(
      `  ${p.id.padEnd(10)}  ${p.description}\n             env: ${envStatus || '(none)'}${p.id === 'ollama' && ollamaOk ? '  (server reachable)' : ''}\n`,
    );
  }

  process.stdout.write('\n');
  process.stdout.write(`Custom providers in ${modelsConfigPath()}:\n`);
  const ids = Object.keys(cfg);
  if (ids.length === 0) {
    process.stdout.write('  (none)\n');
  } else {
    for (const id of ids) {
      const p = cfg[id]!;
      process.stdout.write(
        `  ${id.padEnd(10)}  type=${p.type}${p.baseURL ? `  baseURL=${p.baseURL}` : ''}${p.defaultModel ? `  model=${p.defaultModel}` : ''}${p.toolCalling ? `  toolCalling=${p.toolCalling}` : ''}\n`,
      );
    }
  }

  process.stdout.write('\n');
  process.stdout.write('Environment variables\n');
  process.stdout.write('---------------------\n');
  process.stdout.write(envLines.join('\n'));
  process.stdout.write('\n');
  if (!ollamaOk && process.env.OLLAMA_HOST === undefined) {
    process.stdout.write(
      '  \u00b7 OLLAMA_HOST       (not set; default http://127.0.0.1:11434 not reachable)\n',
    );
  }
}

async function readProvidersConfig(): Promise<Record<string, Record<string, unknown>>> {
  const p = modelsConfigPath();
  if (!(await pathExists(p))) return {};
  const raw = await fsp.readFile(p, 'utf8');
  const parsed = (await import('js-yaml')).load(raw) as
    | { providers?: Record<string, Record<string, unknown>> }
    | undefined;
  return parsed?.providers ?? {};
}

async function writeProvidersConfig(
  providers: Record<string, unknown>,
  initial?: { providerId: string; model: string },
): Promise<void> {
  const p = modelsConfigPath();
  await fsp.mkdir(path.dirname(p), { recursive: true });
  const existing = (await pathExists(p))
    ? (((await import('js-yaml')).load(await fsp.readFile(p, 'utf8')) as Record<
        string,
        unknown
      > | null) ?? {})
    : {};
  const merged = {
    models: initial ? { default: initial } : defaultModelsConfig(),
    ...existing,
    providers,
  };
  const yaml = await import('js-yaml');
  await fsp.writeFile(p, yaml.dump(merged), { mode: 0o600 });
  if (process.platform !== 'win32') await fsp.chmod(p, 0o600);
}

async function runAdd(flags: ProvidersFlags, environmentKey?: string): Promise<void> {
  const id = flags.id!;
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(id) || Object.hasOwn(Object.prototype, id)) {
    throw new Error('Invalid provider id.');
  }
  if (flags.apiKey && /[\r\n]/.test(flags.apiKey)) throw new Error('Invalid API key.');
  const known = BUILTIN_PROVIDERS.find((p) => p.id === id);
  const type: 'anthropic' | 'openai' | 'custom' = !known
    ? 'custom'
    : id === 'anthropic'
      ? 'anthropic'
      : 'openai';

  const providerConfig: Record<string, unknown> = {
    type,
    ...(flags.apiKey ? { apiKey: flags.apiKey } : {}),
    ...(environmentKey ? { apiKey: `\${env:${environmentKey}}` } : {}),
    ...(flags.baseURL ? { baseURL: flags.baseURL } : {}),
    ...(flags.model ? { defaultModel: flags.model } : {}),
    ...(flags.toolCalling ? { toolCalling: flags.toolCalling } : {}),
    ...(flags.protocol ? { protocol: flags.protocol } : {}),
  };

  if (flags.apiKey) {
    await writeEnvFile(id, flags.apiKey);
  }

  const current = await readProvidersConfig();
  current[id] = providerConfig;
  await writeProvidersConfig(
    current,
    flags.model ? { providerId: id, model: flags.model } : undefined,
  );

  process.stdout.write(`Added provider "${id}" to ${modelsConfigPath()}\n`);
  if (flags.apiKey) {
    process.stdout.write(`Wrote HELION_PROVIDER_${id.toUpperCase()}_API_KEY to ${envFilePath()}\n`);
  }
  process.stdout.write(`Test it with: helion providers test ${id}\n`);
}

async function runRemove(id: string): Promise<void> {
  const current = await readProvidersConfig();
  if (!(id in current)) {
    process.stdout.write(`Provider "${id}" not present in ${modelsConfigPath()}\n`);
    return;
  }
  delete current[id];
  await writeProvidersConfig(current);
  await removeEnvEntry(id);
  process.stdout.write(`Removed provider "${id}"\n`);
}

async function runTest(id: string): Promise<void> {
  const cfg = await readProvidersConfig();
  const builtin = BUILTIN_PROVIDERS.find((p) => p.id === id);
  const userCfg = cfg[id] as { baseURL?: string; type?: string } | undefined;
  let baseURL: string | undefined;
  if (userCfg?.baseURL) {
    baseURL = userCfg.baseURL;
  } else if (builtin) {
    baseURL = builtin.defaultBaseURL;
  } else if (id === 'openai') {
    baseURL = 'https://api.openai.com/v1';
  } else if (id === 'anthropic') {
    baseURL = 'https://api.anthropic.com';
  }
  if (!baseURL) {
    throw new Error(
      `Provider "${id}" has no baseURL configured. Add one with: helion providers add ${id} --base-url <url>`,
    );
  }
  const start = Date.now();
  try {
    const headUrl = baseURL.replace(/\/$/, '');
    const res = await fetch(headUrl, { method: 'GET', signal: AbortSignal.timeout(5000) });
    const ms = Date.now() - start;
    const ok = res.status < 500;
    process.stdout.write(`[${ok ? 'OK' : 'WARN'}] ${id} ${headUrl} -> ${res.status} (${ms}ms)\n`);
  } catch (err) {
    const ms = Date.now() - start;
    const msg = err instanceof Error ? err.message : String(err);
    process.stdout.write(`[FAIL] ${id} ${baseURL} unreachable (${ms}ms): ${msg}\n`);
    process.exitCode = 1;
  }
}

function envFilePath(): string {
  return path.join(defaultConfigDir(), '.env.local');
}

async function writeEnvFile(id: string, apiKey: string): Promise<void> {
  const file = envFilePath();
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const varName = `HELION_PROVIDER_${id.toUpperCase()}_API_KEY`;
  const lines = (await pathExists(file)) ? (await fsp.readFile(file, 'utf8')).split('\n') : [];
  const filtered = lines.filter((l) => !l.startsWith(`${varName}=`));
  filtered.push(`${varName}=${apiKey}`);
  await fsp.writeFile(file, `${filtered.filter((l) => l.length > 0).join('\n')}\n`, {
    mode: 0o600,
  });
  if (process.platform !== 'win32') {
    await fsp.chmod(file, 0o600);
  }
}

async function removeEnvEntry(id: string): Promise<void> {
  const file = envFilePath();
  if (!(await pathExists(file))) return;
  const varName = `HELION_PROVIDER_${id.toUpperCase()}_API_KEY`;
  const lines = (await fsp.readFile(file, 'utf8'))
    .split('\n')
    .filter((l) => !l.startsWith(`${varName}=`));
  await fsp.writeFile(file, `${lines.filter((l) => l.length > 0).join('\n')}\n`, { mode: 0o600 });
}

export async function runConnectInteractive(
  opts: { yes?: boolean; input?: NodeJS.ReadableStream } = {},
): Promise<void> {
  const detected = probeEnvProvider();
  if (opts.yes && !detected)
    throw new Error('Set a provider API key or OLLAMA_HOST before using --yes.');
  const input = opts.input ?? process.stdin;
  const interactive = input === process.stdin && process.stdin.isTTY === true;
  const terminal =
    interactive && !opts.yes && !(process.platform === 'win32' && process.versions.bun);
  let hidden = false;
  const reader = createInterface({
    input,
    output: new Writable({
      write(chunk, _encoding, done) {
        if (!hidden) process.stdout.write(chunk);
        done();
      },
    }),
    terminal,
    crlfDelay: Number.POSITIVE_INFINITY,
    historySize: 0,
  });
  reader.on('SIGINT', () => reader.close());
  const lines = reader[Symbol.asyncIterator]();
  async function ask(question: string, secret = false): Promise<string> {
    hidden = secret;
    process.stdout.write(question);
    const line = await lines.next();
    if (secret) process.stdout.write('\n');
    hidden = false;
    if (line.done) throw new Error('Setup cancelled. No provider saved.');
    return line.value.trim();
  }

  try {
    let chosen = BUILTIN_PROVIDERS.find((p) => p.id === detected?.providerId);
    if (!opts.yes) {
      process.stdout.write('Welcome to Helion.\n\nChoose a provider to configure:\n\n');
      BUILTIN_PROVIDERS.forEach((provider, i) => {
        process.stdout.write(`  ${i + 1}. ${provider.id.padEnd(10)} ${provider.description}\n`);
      });
      const choice = await ask('\nEnter a number (or "q" to quit): ');
      if (choice === 'q') return;
      chosen = BUILTIN_PROVIDERS[Number(choice) - 1];
    }
    if (!chosen) throw new Error('Invalid provider choice.');
    const flags: ProvidersFlags = { cmd: 'add', id: chosen.id };
    let environmentKey: string | undefined;
    const key = chosen.id === 'ollama' ? undefined : chosen.envVars[0];
    if (key) {
      if (
        process.env[key] &&
        (opts.yes || /^(y(es)?)?$/i.test(await ask(`Use detected ${key}? [Y/n] `)))
      ) {
        environmentKey = key;
      } else {
        if (interactive && !terminal) {
          throw new Error(
            `Hidden input unavailable in this terminal. Set ${key} in your environment and run helion connect again.`,
          );
        }
        flags.apiKey = await ask(`Enter ${key} (hidden, saved locally in plaintext): `, true);
        if (!flags.apiKey) throw new Error('An API key is required.');
      }
    } else {
      const fallback =
        (chosen.id === 'ollama' && process.env.OLLAMA_HOST) || chosen.defaultBaseURL || '';
      const url = opts.yes ? fallback : (await ask(`Enter base URL [${fallback}]: `)) || fallback;
      if (
        !URL.canParse(url) ||
        !/^https?:\/\//i.test(url) ||
        new URL(url).username ||
        new URL(url).password ||
        /[?#]/.test(url)
      ) {
        throw new Error('Enter an HTTP or HTTPS base URL without credentials, query or fragment.');
      }
      flags.baseURL = chosen.id === 'ollama' ? `${url.replace(/(?:\/v1)?\/?$/, '')}/v1` : url;
    }
    const suggestion =
      detected?.providerId === chosen.id
        ? detected.model
        : (process.env.HELION_DEFAULT_MODEL ?? '');
    flags.model = opts.yes
      ? suggestion
      : (await ask(`Model ID${suggestion ? ` [${suggestion}]` : ''}: `)) || suggestion;
    if (!flags.model) throw new Error('A model ID is required.');
    await runAdd(flags, environmentKey);
    process.stdout.write(
      `Setup complete. Run helion --model ${chosen.id}:${flags.model} to use it.\n`,
    );
  } finally {
    reader.close();
  }
}
