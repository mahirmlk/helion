import { createHash, randomBytes } from 'node:crypto';
import { constants, promises as fsp } from 'node:fs';
import path from 'node:path';

export class WorkspaceLeaseHeldError extends Error {
  constructor(
    public readonly workspace: string,
    public readonly ownerPid?: number,
  ) {
    super(
      ownerPid === undefined
        ? `workspace is leased by another Helion process: ${workspace}`
        : `workspace is leased by process ${ownerPid}: ${workspace}`,
    );
    this.name = 'WorkspaceLeaseHeldError';
  }
}

export type WorkspaceLease = {
  readonly workspace: string;
  release(): Promise<void>;
};

type LeaseRecord = {
  version: 1;
  pid: number;
  token: string;
  workspace: string;
};

/**
 * Acquire a process-owned lease for a canonical workspace. `leaseDirectory`
 * must be in Helion's user-owned state directory, not inside the repository.
 * A live PID is never displaced based on elapsed time; malformed metadata
 * fails closed. A dead PID can be reclaimed by an atomic rename.
 */
export async function acquireWorkspaceLease(
  workspace: string,
  leaseDirectory: string,
): Promise<WorkspaceLease> {
  const canonicalWorkspace = await fsp.realpath(path.resolve(workspace));
  await fsp.mkdir(leaseDirectory, { recursive: true, mode: 0o700 });
  const directoryStat = await fsp.lstat(leaseDirectory);
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
    throw new Error('workspace lease directory must be a real directory');
  }
  if (process.platform !== 'win32') await fsp.chmod(leaseDirectory, 0o700);
  const leasePath = path.join(leaseDirectory, `${safeKey(canonicalWorkspace)}.lease`);
  const token = randomBytes(32).toString('hex');
  const record: LeaseRecord = {
    version: 1,
    pid: process.pid,
    token,
    workspace: canonicalWorkspace,
  };

  for (let attempt = 0; attempt < 4; attempt++) {
    const temporaryPath = `${leasePath}.new-${token}`;
    try {
      const handle = await fsp.open(
        temporaryPath,
        constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
        0o600,
      );
      try {
        await handle.writeFile(JSON.stringify(record), 'utf8');
        await handle.sync();
      } catch (error) {
        await handle.close();
        await fsp.unlink(temporaryPath).catch(() => undefined);
        throw error;
      }
      await handle.close();
      await fsp.link(temporaryPath, leasePath);
      await fsp.unlink(temporaryPath);
      await syncDirectory(leaseDirectory);
      return createLease(canonicalWorkspace, leasePath, token);
    } catch (error) {
      await fsp.unlink(temporaryPath).catch(() => undefined);
      if (!isAlreadyExists(error)) throw error;
    }

    const current = await readLease(leasePath);
    if (current.workspace !== canonicalWorkspace || processIsAlive(current.pid)) {
      throw new WorkspaceLeaseHeldError(canonicalWorkspace, current.pid);
    }

    const stalePath = `${leasePath}.stale-${randomBytes(8).toString('hex')}`;
    try {
      await fsp.rename(leasePath, stalePath);
      await syncDirectory(leaseDirectory);
    } catch (error) {
      if (isMissing(error)) continue;
      throw error;
    }
    const moved = await readLease(stalePath).catch(() => null);
    if (moved?.token === current.token && !processIsAlive(moved.pid)) {
      await fsp.unlink(stalePath);
      await syncDirectory(leaseDirectory);
    } else {
      await restoreWithoutReplacing(stalePath, leasePath);
      throw new WorkspaceLeaseHeldError(canonicalWorkspace, moved?.pid);
    }
  }

  throw new WorkspaceLeaseHeldError(canonicalWorkspace);
}

function createLease(workspace: string, leasePath: string, token: string): WorkspaceLease {
  let released = false;
  return {
    workspace,
    async release(): Promise<void> {
      if (released) return;
      const current = await readLease(leasePath).catch((error: unknown) => {
        if (isMissing(error)) return null;
        throw error;
      });
      if (current?.token !== token)
        throw new Error('workspace lease ownership changed before release');
      await fsp.unlink(leasePath);
      await syncDirectory(path.dirname(leasePath));
      released = true;
    },
  };
}

async function readLease(leasePath: string): Promise<LeaseRecord> {
  const raw = await fsp.readFile(leasePath, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`workspace lease metadata is invalid: ${leasePath}`);
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('version' in parsed) ||
    parsed.version !== 1 ||
    !('pid' in parsed) ||
    typeof parsed.pid !== 'number' ||
    !Number.isSafeInteger(parsed.pid) ||
    parsed.pid <= 0 ||
    !('token' in parsed) ||
    typeof parsed.token !== 'string' ||
    !('workspace' in parsed) ||
    typeof parsed.workspace !== 'string'
  ) {
    throw new Error(`workspace lease metadata is invalid: ${leasePath}`);
  }
  return parsed as LeaseRecord;
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'ESRCH'
    );
  }
}

function safeKey(workspace: string): string {
  return createHash('sha256').update(workspace).digest('hex');
}

function isAlreadyExists(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST';
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

async function syncDirectory(directory: string): Promise<void> {
  if (process.platform === 'win32') return;
  const handle = await fsp.open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function restoreWithoutReplacing(stalePath: string, leasePath: string): Promise<void> {
  try {
    await fsp.link(stalePath, leasePath);
    await fsp.unlink(stalePath);
  } catch (error) {
    if (!isAlreadyExists(error)) throw error;
  }
}
