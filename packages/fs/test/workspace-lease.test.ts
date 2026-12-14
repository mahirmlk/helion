import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorkspaceLeaseHeldError, acquireWorkspaceLease } from '../src/workspace-lease.js';

let root: string;
let workspace: string;
let leaseDirectory: string;

beforeEach(async () => {
  root = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-lease-'));
  workspace = path.join(root, 'workspace');
  leaseDirectory = path.join(root, 'state', 'leases');
  await fsp.mkdir(workspace);
});

afterEach(async () => {
  // Remove junction/symlink entries while their targets still exist:
  // recursive remove over a dangling junction fails with ENOTEMPTY on
  // Windows, which would mask the test result with a cleanup failure.
  try {
    for (const entry of await fsp.readdir(root, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) {
        await fsp
          .rm(path.join(root, entry.name), { recursive: true, force: true })
          .catch(() => {});
      }
    }
  } catch {}
  await fsp.rm(root, { recursive: true, force: true });
});

describe('acquireWorkspaceLease', () => {
  it('excludes a concurrent owner and permits acquisition after release', async () => {
    const first = await acquireWorkspaceLease(workspace, leaseDirectory);
    await expect(acquireWorkspaceLease(workspace, leaseDirectory)).rejects.toBeInstanceOf(
      WorkspaceLeaseHeldError,
    );
    await first.release();
    const next = await acquireWorkspaceLease(workspace, leaseDirectory);
    await next.release();
  });

  it('allows only one winner when processes race to acquire', async () => {
    const results = await Promise.allSettled([
      acquireWorkspaceLease(workspace, leaseDirectory),
      acquireWorkspaceLease(workspace, leaseDirectory),
    ]);
    const leases = results.filter(
      (
        result,
      ): result is PromiseFulfilledResult<Awaited<ReturnType<typeof acquireWorkspaceLease>>> =>
        result.status === 'fulfilled',
    );
    const failures = results.filter((result) => result.status === 'rejected');
    expect(leases).toHaveLength(1);
    expect(failures).toHaveLength(1);
    await leases[0]?.value.release();
  });

  it('excludes another process and recovers after its owner crashes', async () => {
    const moduleUrl = pathToFileURL(path.resolve('packages/fs/src/workspace-lease.ts')).href;
    const script = [
      `const { acquireWorkspaceLease } = await import(${JSON.stringify(moduleUrl)});`,
      `await acquireWorkspaceLease(${JSON.stringify(workspace)}, ${JSON.stringify(leaseDirectory)});`,
      `process.stdout.write('lease-ready\\n');`,
      'setTimeout(() => process.exit(0), 2000);',
    ].join('\n');
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script],
      {
        cwd: process.cwd(),
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error('child lease acquisition timed out')),
          5000,
        );
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => {
          if (!chunk.includes('lease-ready')) return;
          clearTimeout(timeout);
          resolve();
        });
        child.once('error', (error) => {
          clearTimeout(timeout);
          reject(error);
        });
        child.once('exit', (code) => {
          clearTimeout(timeout);
          reject(new Error(`lease owner exited before acquiring (${code}): ${stderr}`));
        });
      });
      await expect(acquireWorkspaceLease(workspace, leaseDirectory)).rejects.toBeInstanceOf(
        WorkspaceLeaseHeldError,
      );
      await new Promise<void>((resolve) => {
        if (child.exitCode !== null) resolve();
        else child.once('exit', () => resolve());
      });
      const recovered = await acquireWorkspaceLease(workspace, leaseDirectory);
      await recovered.release();
    } finally {
      if (child.exitCode === null) child.kill();
    }
  });

  it('recovers a lease whose owner process is confirmed dead', async () => {
    const previousOwner = await acquireWorkspaceLease(workspace, leaseDirectory);
    const [filename] = await fsp.readdir(leaseDirectory);
    expect(filename).toBeDefined();
    const leasePath = path.join(leaseDirectory, filename as string);
    const record = JSON.parse(await fsp.readFile(leasePath, 'utf8')) as {
      version: number;
      pid: number;
      token: string;
      workspace: string;
    };
    record.pid = 2_147_483_647;
    await fsp.writeFile(leasePath, JSON.stringify(record));

    const recovered = await acquireWorkspaceLease(workspace, leaseDirectory);
    await expect(previousOwner.release()).rejects.toThrow(/ownership changed/);
    await recovered.release();
  });

  it('fails closed when existing lease metadata is malformed', async () => {
    await acquireWorkspaceLease(workspace, leaseDirectory);
    const [filename] = await fsp.readdir(leaseDirectory);
    await fsp.writeFile(path.join(leaseDirectory, filename as string), '{');

    await expect(acquireWorkspaceLease(workspace, leaseDirectory)).rejects.toThrow(
      /metadata is invalid/,
    );
  });

  it('binds ownership to the canonical workspace path', async () => {
    const alias = path.join(root, 'workspace-alias');
    try {
      await fsp.symlink(workspace, alias, 'junction');
    } catch {
      return;
    }
    const first = await acquireWorkspaceLease(workspace, leaseDirectory);
    await expect(acquireWorkspaceLease(alias, leaseDirectory)).rejects.toBeInstanceOf(
      WorkspaceLeaseHeldError,
    );
    await first.release();
  });
});
