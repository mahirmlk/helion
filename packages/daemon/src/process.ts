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
  await fsp.mkdir(opts.dataDir, { recursive: true });
  // Exclusive-create lock: without it, two concurrent `daemon start` calls
  // both pass the read-pid check (TOCTOU), spawn two daemons, and the second
  // address-file write orphans the first daemon forever.
  const lockPath = `${daemonAddressPath(opts.dataDir)}.start-lock`;
  try {
    await fsp.writeFile(lockPath, String(process.pid), { flag: 'wx' });
  } catch {
    // Another start is in flight; wait for its address file instead.
    const deadline = Date.now() + (opts.timeoutMs ?? 5_000);
    while (Date.now() < deadline) {
      const addr = await readDaemonAddress(opts.dataDir);
      if (addr && isPidAlive(addr.pid)) return addr;
      await sleep(50);
    }
    throw new Error('another helion daemon start is already in progress');
  }
  try {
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
  } finally {
    await fsp.rm(lockPath, { force: true }).catch(() => {});
  }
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
    if (isPidAlive(addr.pid)) {
      // Escalate so `stop` can never orphan a live daemon that ignored
      // SIGTERM (on Windows SIGTERM is already a hard kill).
      try {
        process.kill(addr.pid, 'SIGKILL');
      } catch {
        // already gone
      }
      const killDeadline = Date.now() + 2_000;
      while (Date.now() < killDeadline && isPidAlive(addr.pid)) {
        await sleep(50);
      }
    }
  }
  // Only remove the address file once the pid is confirmed gone — deleting
  // it while the daemon lives would orphan the process with no known address.
  if (isPidAlive(addr.pid)) {
    throw new Error(`daemon (pid ${addr.pid}) did not stop; address file left in place`);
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
