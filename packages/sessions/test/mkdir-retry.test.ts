import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The store must survive a directory it cannot create: a single failed
// `mkdir` used to take the whole CLI down, and with it the Tauri sidecar's
// transport. When the directory really cannot be made, the store falls back
// to a temporary one and says so.
const mocks = vi.hoisted(() => ({
  /** Paths whose creation fails with `EPERM`, and how many refusals each has left. */
  remaining: new Map<string, number>(),
  /** When set, every path under this prefix is refused too. */
  blockPrefix: '',
  blockPrefixRemaining: 0,
  mkdirCalls: 0,
}));

vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs');
  return {
    ...actual,
    default: actual,
    promises: {
      ...actual.promises,
      mkdir: async (target: string, options?: unknown) => {
        mocks.mkdirCalls += 1;
        const blocked =
          mocks.remaining.get(target) !== undefined
            ? mocks.remaining.get(target)!
            : mocks.blockPrefix && target.startsWith(mocks.blockPrefix)
              ? mocks.blockPrefixRemaining
              : 0;
        if (blocked > 0) {
          mocks.remaining.set(target, blocked - 1);
          if (mocks.blockPrefix && target.startsWith(mocks.blockPrefix)) {
            mocks.blockPrefixRemaining = blocked - 1;
          }
          const err: NodeJS.ErrnoException = new Error(
            `EPERM: operation not permitted, mkdir '${target}'`,
          );
          err.code = 'EPERM';
          throw err;
        }
        return actual.promises.mkdir(target, options as never);
      },
    },
  };
});

const { SessionStore } = await import('../src/index.js');

let dir: string;

beforeEach(async () => {
  mocks.remaining = new Map();
  mocks.blockPrefix = '';
  mocks.blockPrefixRemaining = 0;
  mocks.mkdirCalls = 0;
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-mkdir-retry-'));
});

afterEach(async () => {
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('session store directory creation', () => {
  it('retries a transient EPERM and still opens the store', async () => {
    const wanted = path.join(dir, 'sessions', 'proj');
    mocks.remaining.set(wanted, 2);
    const store = new SessionStore(wanted);
    await store.init();
    expect(store.usedFallbackDir).toBe(false);
    expect(store.dir).toBe(wanted);
    // The store really works afterwards, not just "did not throw".
    const rec = await store.create({ cwd: dir, model: 'm' });
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.metadata.id).toBe(rec.metadata.id);
    await store.close();
  });

  it('falls back to a temporary directory when the wanted one cannot be made', async () => {
    const wanted = path.join(dir, 'sessions', 'proj');
    mocks.remaining.set(wanted, 99);
    const store = new SessionStore(wanted);
    await store.init();
    expect(store.usedFallbackDir).toBe(true);
    expect(store.dir).not.toBe(wanted);
    expect(store.dir).toContain(path.join('helion-sessions'));
    // The store still works — that is the whole point of the fallback.
    const rec = await store.create({ cwd: dir, model: 'm' });
    const loaded = await store.load(rec.metadata.id);
    expect(loaded?.metadata.id).toBe(rec.metadata.id);
    await store.close();
  });

  it('gives up after a bounded number of attempts', async () => {
    const wanted = path.join(dir, 'sessions', 'proj');
    mocks.remaining.set(wanted, 99);
    // Block the fallback too, so there is nowhere left to go.
    mocks.blockPrefix = path.join(os.tmpdir(), 'helion-sessions');
    mocks.blockPrefixRemaining = 99;
    const store = new SessionStore(wanted);
    await expect(store.init()).rejects.toMatchObject({ code: 'EPERM' });
    // Bounded: the retry does not spin forever.
    expect(mocks.mkdirCalls).toBeLessThanOrEqual(20);
  });

  it('does not retry an error that will not go away', async () => {
    const err: NodeJS.ErrnoException = new Error('ENOENT: no such file or directory');
    err.code = 'ENOENT';
    const spy = vi.spyOn(fsp, 'mkdir').mockRejectedValue(err);
    try {
      const store = new SessionStore(path.join(dir, 'sessions', 'proj'));
      await expect(store.init()).rejects.toMatchObject({ code: 'ENOENT' });
      // The wanted directory is tried once — the error is not one of the
      // "try again" ones — and the fallback is tried once.
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });
});
