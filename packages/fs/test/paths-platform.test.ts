import { execFile } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FileStore,
  IgnoreMatcher,
  PathEscapeError,
  isWithin,
  resolveReal,
  resolveWithin,
} from '../src/index.js';

// IMP-053h: the path forms Windows actually produces — junctions, UNC paths,
// device paths, bare drive letters, trailing dots and spaces — exercised
// against the lexical jail and, where the platform can create the fixture,
// against the real containment check. A probe that cannot run on this
// platform skips (visible as skipped), never a silent pass.

let tmpRoot: string;
let store: FileStore;

beforeEach(async () => {
  tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-paths-'));
  store = new FileStore(tmpRoot, new IgnoreMatcher());
});

afterEach(async () => {
  // Remove junction/symlink entries while their targets still exist:
  // recursive remove over a dangling junction fails with ENOTEMPTY on
  // Windows, which would mask the test result with a cleanup failure.
  try {
    for (const entry of await fsp.readdir(tmpRoot, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) {
        await fsp
          .rm(path.join(tmpRoot, entry.name), {
            recursive: true,
            force: true,
            maxRetries: 5,
            retryDelay: 50,
          })
          .catch(() => {});
      }
    }
  } catch {}
  await fsp.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const onWindows = process.platform === 'win32';

function makeJunction(link: string, target: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('cmd.exe', ['/c', 'mklink', '/J', link, target], (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function linkCreationSkipReason(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code = 'code' in error ? error.code : undefined;
  if (code === 'EPERM' || code === 'EACCES') return `the OS denied link creation (${code})`;
  const details = [
    'stderr' in error ? error.stderr : undefined,
    'message' in error ? error.message : undefined,
  ];
  if (
    details.some(
      (detail) =>
        typeof detail === 'string' &&
        /access is denied|privilege.*not held|not enough privilege/i.test(detail),
    )
  ) {
    return 'Windows denied junction creation for this account';
  }
  return null;
}

describe('path forms — lexical jail (resolveWithin)', () => {
  it('rejects a bare drive letter that would resolve against the drive cwd', () => {
    if (!onWindows) return;
    expect(() => resolveWithin('C:foo.txt', tmpRoot)).toThrow(PathEscapeError);
  });

  it('rejects UNC device paths (\\\\?\\)', () => {
    if (!onWindows) return;
    expect(() => resolveWithin('\\\\?\\C:\\outside\\secret.txt', tmpRoot)).toThrow(PathEscapeError);
  });

  it('rejects device namespaces (\\\\.\\ and \\\\?\\UNC\\)', () => {
    if (!onWindows) return;
    expect(() => resolveWithin('\\\\.\\PhysicalDrive0', tmpRoot)).toThrow(PathEscapeError);
    expect(() => resolveWithin('\\\\?\\UNC\\server\\share\\file', tmpRoot)).toThrow(
      PathEscapeError,
    );
  });

  it('rejects an absolute UNC path outside the root', () => {
    if (!onWindows) return;
    expect(() => resolveWithin('\\\\server\\share\\file.txt', tmpRoot)).toThrow(PathEscapeError);
  });

  it('rejects traversal dressed as forward slashes', () => {
    expect(() => resolveWithin('../../outside.txt', tmpRoot)).toThrow(PathEscapeError);
  });

  it('trailing dots and spaces are literal path segments inside the root', () => {
    // Windows strips trailing dots/spaces at the Win32 layer, but Node's
    // path functions treat them literally. The jail's job is lexical: the
    // segment stays inside the root, so it is allowed — the write itself
    // fails (or lands on the stripped name) at the OS, not by escaping.
    const inside = resolveWithin('weird name. .', tmpRoot);
    expect(isWithin(inside, tmpRoot)).toBe(true);
  });
});

describe('path forms — real containment (resolveReal)', () => {
  it('a real directory inside the root resolves', async () => {
    await fsp.mkdir(path.join(tmpRoot, 'sub'));
    await fsp.writeFile(path.join(tmpRoot, 'sub', 'f.txt'), 'x', 'utf8');
    const abs = await resolveReal('sub/f.txt', tmpRoot);
    expect(isWithin(abs, tmpRoot)).toBe(true);
  });

  it('rejects a directory symlink pointing outside the root', async (ctx) => {
    const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-paths-out-'));
    try {
      await fsp.writeFile(path.join(outside, 'secret.txt'), 's', 'utf8');
      const linkPath = path.join(tmpRoot, 'link');
      try {
        await fsp.symlink(outside, linkPath, 'dir');
      } catch (error) {
        const reason = linkCreationSkipReason(error);
        if (reason !== null) ctx.skip(reason);
        throw error;
      }
      await expect(resolveReal('link/secret.txt', tmpRoot)).rejects.toBeInstanceOf(PathEscapeError);
    } finally {
      await fsp
        .rm(outside, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
        .catch(() => {});
    }
  });

  it('rejects a file symlink pointing outside the root', async (ctx) => {
    const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-paths-out-'));
    try {
      await fsp.writeFile(path.join(outside, 'secret.txt'), 's', 'utf8');
      const linkPath = path.join(tmpRoot, 'file-link.txt');
      try {
        await fsp.symlink(path.join(outside, 'secret.txt'), linkPath, 'file');
      } catch (error) {
        const reason = linkCreationSkipReason(error);
        if (reason !== null) ctx.skip(reason);
        throw error;
      }
      await expect(resolveReal('file-link.txt', tmpRoot)).rejects.toBeInstanceOf(PathEscapeError);
      await expect(store.read('file-link.txt')).rejects.toBeInstanceOf(PathEscapeError);
    } finally {
      await fsp
        .rm(outside, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
        .catch(() => {});
    }
  });

  it('a Windows junction pointing outside the root is an escape', async (ctx) => {
    if (!onWindows) {
      ctx.skip('Windows junction behavior is covered only on Windows');
      return;
    }
    const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-paths-out-'));
    try {
      await fsp.writeFile(path.join(outside, 'secret.txt'), 's', 'utf8');
      const junction = path.join(tmpRoot, 'junction');
      // Junctions need no privilege on Windows, unlike symlinks — exactly
      // the fixture an unprivileged escape would use.
      try {
        await makeJunction(junction, outside);
      } catch (error) {
        const reason = linkCreationSkipReason(error);
        if (reason !== null) ctx.skip(reason);
        throw error;
      }
      await expect(resolveReal('junction/secret.txt', tmpRoot)).rejects.toBeInstanceOf(
        PathEscapeError,
      );
      await expect(store.read('junction/secret.txt')).rejects.toBeInstanceOf(PathEscapeError);
      await expect(store.write('junction/evil.txt', 'x')).rejects.toBeInstanceOf(PathEscapeError);
    } finally {
      // Remove the junction while its target exists (see afterEach).
      await fsp
        .rm(path.join(tmpRoot, 'junction'), {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 50,
        })
        .catch(() => {});
      await fsp
        .rm(outside, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
        .catch(() => {});
    }
  });
});
