import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import path from 'node:path';

export type DaemonAddress = {
  host: string;
  port: number;
  pid: number;
  token: string;
};

export function daemonAddressPath(dataDir: string): string {
  return path.join(dataDir, 'daemon.json');
}

export async function readDaemonAddress(dataDir: string): Promise<DaemonAddress | null> {
  try {
    const raw = await fsp.readFile(daemonAddressPath(dataDir), 'utf8');
    const parsed = JSON.parse(raw) as Partial<DaemonAddress>;
    if (
      typeof parsed.host === 'string' &&
      typeof parsed.port === 'number' &&
      typeof parsed.pid === 'number' &&
      typeof parsed.token === 'string'
    ) {
      return { host: parsed.host, port: parsed.port, pid: parsed.pid, token: parsed.token };
    }
    return null;
  } catch {
    return null;
  }
}

export async function writeDaemonAddress(dataDir: string, addr: DaemonAddress): Promise<void> {
  await fsp.mkdir(dataDir, { recursive: true });
  const target = daemonAddressPath(dataDir);
  const tmp = `${target}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(addr), { mode: 0o600 });
  await fsp.rename(tmp, target);
  // Best-effort lock down so only the owner can read the auth token.
  try {
    await fsp.chmod(target, 0o600);
  } catch {
    // unavailable platforms (e.g. Windows) are allowed to skip chmod
  }
}

export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err !== null && typeof err === 'object' && 'code' in err && err.code === 'EPERM';
  }
}

export async function startDetached(opts: {
  execPath: string;
  args: string[];
  dataDir: string;
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
}): Promise<DaemonAddress> {
  const existing = await readDaemonAddress(opts.dataDir);
  if (existing && isPidAlive(existing.pid)) return existing;

  const child = spawn(opts.execPath, opts.args, {
    detached: true,
    stdio: 'ignore',
    ...(opts.cwd ? { cwd: opts.cwd } : {}),
    ...(opts.env ? { env: { ...process.env, ...opts.env } } : {}),
  });
  child.unref();

  const deadline = Date.now() + (opts.timeoutMs ?? 5_000);
  while (Date.now() < deadline) {
    const addr = await readDaemonAddress(opts.dataDir);
    if (addr) return addr;
    await sleep(50);
  }
  throw new Error('helion daemon did not start within the timeout');
}

export async function stopDaemon(dataDir: string): Promise<boolean> {
  const addr = await readDaemonAddress(dataDir);
  if (!addr) return false;
  if (isPidAlive(addr.pid)) {
    try {
      process.kill(addr.pid, 'SIGTERM');
    } catch {
      // already gone
    }
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline && isPidAlive(addr.pid)) {
      await sleep(50);
    }
  }
  const target = daemonAddressPath(dataDir);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await fsp.rm(target, { force: true });
      return true;
    } catch {
      await sleep(100);
    }
  }
  return true;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
