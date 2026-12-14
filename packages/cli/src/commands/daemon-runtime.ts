import { rm } from 'node:fs/promises';
import process from 'node:process';
import type { ModelProvider, Tool } from '@helion/agent-core';
import {
  DaemonClient,
  HelionDaemon,
  daemonAddressPath,
  isPidAlive,
  readDaemonAddress,
  sleep,
  startDetached,
  stopDaemon,
  writeDaemonAddress,
} from '@helion/daemon';
import { builtInFileStore } from '../lib/built-in-tools.js';
import { defaultDataDir, ensureProjectSessionsDir } from '../lib/paths.js';

export type DaemonFlags = {
  dataDir?: string;
};

export type DaemonRuntimeDeps = {
  providerFactory: (modelHint?: string) => Promise<ModelProvider | null>;
  tools: Tool[];
  systemPrompt: string;
};

function resolveDataDir(flags: DaemonFlags): string {
  return flags.dataDir ?? defaultDataDir();
}

export async function runDaemonServe(flags: DaemonFlags, deps: DaemonRuntimeDeps): Promise<void> {
  const dataDir = resolveDataDir(flags);
  const provider = await deps.providerFactory();
  if (!provider) {
    process.stderr.write(
      'No provider configured. Run `helion connect` or set ANTHROPIC_API_KEY environment variable.\n',
    );
    process.exitCode = 1;
    return;
  }
  const fileStore = builtInFileStore();
  const daemon = new HelionDaemon({
    dataDir,
    sessionDirFor: (cwd: string) => ensureProjectSessionsDir(cwd, dataDir),
    provider,
    tools: deps.tools,
    systemPrompt: deps.systemPrompt,
    env: process.env as Record<string, string>,
    ...(fileStore !== undefined ? { fileStore } : {}),
  });
  const port = await daemon.listen();
  await writeDaemonAddress(dataDir, {
    host: '127.0.0.1',
    port,
    pid: process.pid,
    token: daemon.token,
  });
  process.stdout.write(`helion daemon listening on 127.0.0.1:${port} (pid ${process.pid})\n`);

  let closing = false;
  const shutdown = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    try {
      await daemon.close();
    } finally {
      try {
        await rm(daemonAddressPath(dataDir), { force: true });
      } catch {
        // ignore
      }
      process.exit(0);
    }
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());

  await new Promise<void>(() => {
    // keep the process alive until signalled
  });
}

export async function runDaemonStart(flags: DaemonFlags): Promise<void> {
  const dataDir = resolveDataDir(flags);
  const binPath = process.argv[1];
  if (!binPath) throw new Error('could not determine helion binary path');
  const addr = await startDetached({
    execPath: process.execPath,
    args: [...process.execArgv, binPath, 'daemon', 'serve', '--data-dir', dataDir],
    dataDir,
    timeoutMs: 15_000,
  });
  process.stdout.write(`helion daemon started on ${addr.host}:${addr.port} (pid ${addr.pid})\n`);
}

export async function runDaemonStop(flags: DaemonFlags): Promise<void> {
  const dataDir = resolveDataDir(flags);
  const addr = await readDaemonAddress(dataDir);
  if (addr && isPidAlive(addr.pid)) {
    try {
      const client = new DaemonClient({ host: addr.host, port: addr.port, token: addr.token });
      await client.connect();
      await client.shutdown();
      client.close();
      await sleep(300);
    } catch {
      // fall back to killing the process below
    }
  }
  const stopped = await stopDaemon(dataDir);
  if (!stopped) {
    process.stderr.write('helion daemon is not running\n');
    process.exitCode = 1;
    return;
  }
  process.stdout.write('helion daemon stopped\n');
}

export async function runDaemonStatus(flags: DaemonFlags): Promise<void> {
  const dataDir = resolveDataDir(flags);
  const addr = await readDaemonAddress(dataDir);
  if (!addr) {
    process.stdout.write('helion daemon is not running\n');
    process.exitCode = 1;
    return;
  }
  if (!isPidAlive(addr.pid)) {
    try {
      await rm(daemonAddressPath(dataDir), { force: true });
    } catch {
      // ignore
    }
    process.stdout.write('helion daemon is not running (cleaned up stale address file)\n');
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`helion daemon is running on ${addr.host}:${addr.port} (pid ${addr.pid})\n`);
}
