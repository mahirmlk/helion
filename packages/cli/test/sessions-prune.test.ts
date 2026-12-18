import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionStore } from '@helion/sessions';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pruneSessions, setSessionPinned } from '../src/commands/sessions.js';
import {
  ensureProjectSessionsDir,
  legacyProjectHash,
  legacyProjectSessionsDir,
  projectHash,
  projectSessionsDir,
} from '../src/lib/paths.js';

let tmp: string;
let cwd: string;
let dataDir: string;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-prune-'));
  cwd = path.join(tmp, 'workspace');
  dataDir = path.join(tmp, 'data');
  await fsp.mkdir(cwd, { recursive: true });
});

afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

async function createSession(id: string): Promise<void> {
  const store = new SessionStore(ensureProjectSessionsDir(cwd, dataDir));
  try {
    await store.create({ id, title: id });
  } finally {
    await store.close();
  }
}

describe('project hash migration', () => {
  it('hashes workspaces with 64-bit SHA-256 prefixes, case-insensitively on Windows', () => {
    expect(projectHash(cwd)).toMatch(/^[0-9a-f]{16}$/);
    expect(projectHash(cwd)).not.toBe(legacyProjectHash(cwd));
    if (process.platform === 'win32') {
      expect(projectHash(cwd.toUpperCase())).toBe(projectHash(cwd));
    }
  });

  it('moves a legacy-only sessions directory to the new hash on first use', async () => {
    const legacyDir = legacyProjectSessionsDir(cwd, dataDir);
    await fsp.mkdir(legacyDir, { recursive: true });
    await fsp.writeFile(path.join(legacyDir, 'helion.db'), 'legacy-db', 'utf8');

    const dir = ensureProjectSessionsDir(cwd, dataDir);
    expect(dir).toBe(projectSessionsDir(cwd, dataDir));
    await expect(fsp.readFile(path.join(dir, 'helion.db'), 'utf8')).resolves.toBe('legacy-db');
    await expect(fsp.stat(legacyDir)).rejects.toThrow();
  });

  it('leaves both directories untouched when both exist (never merges stores)', async () => {
    const legacyDir = legacyProjectSessionsDir(cwd, dataDir);
    const newDir = projectSessionsDir(cwd, dataDir);
    await fsp.mkdir(legacyDir, { recursive: true });
    await fsp.mkdir(newDir, { recursive: true });
    await fsp.writeFile(path.join(legacyDir, 'marker.txt'), 'legacy', 'utf8');

    const dir = ensureProjectSessionsDir(cwd, dataDir);
    expect(dir).toBe(newDir);
    await expect(fsp.readFile(path.join(legacyDir, 'marker.txt'), 'utf8')).resolves.toBe('legacy');
  });
});

describe('sessions prune', () => {
  const futureNow = (): number => Date.now() + 100 * 86_400_000;

  it('dry-run reports candidates without deleting anything', async () => {
    await createSession('old-1');
    const result = await pruneSessions({
      cwd,
      dataDir,
      olderThanDays: 90,
      dryRun: true,
      now: futureNow(),
    });
    expect(result.dryRun).toBe(true);
    expect(result.deleted).toBe(0);
    expect(result.candidates.map((s) => s.id)).toEqual(['old-1']);
  });

  it('deletes aged-out unpinned sessions and keeps pinned ones', async () => {
    await createSession('old-1');
    await createSession('pinned-1');
    expect(await setSessionPinned('pinned-1', cwd, dataDir, true)).toBe(true);

    const result = await pruneSessions({
      cwd,
      dataDir,
      olderThanDays: 90,
      now: futureNow(),
    });
    expect(result.deleted).toBe(1);
    expect(result.candidates.map((s) => s.id)).toEqual(['old-1']);

    const store = new SessionStore(ensureProjectSessionsDir(cwd, dataDir));
    try {
      await expect(store.load('old-1')).resolves.toBeNull();
      await expect(store.load('pinned-1')).resolves.not.toBeNull();
    } finally {
      await store.close();
    }
  });

  it('keeps recent sessions when the window has not elapsed', async () => {
    await createSession('fresh-1');
    const result = await pruneSessions({ cwd, dataDir, olderThanDays: 90 });
    expect(result.candidates).toEqual([]);
    expect(result.deleted).toBe(0);
  });

  it('rejects invalid retention windows', async () => {
    await expect(pruneSessions({ cwd, dataDir, olderThanDays: 0 })).rejects.toThrow(
      /older-than-days/,
    );
    await expect(pruneSessions({ cwd, dataDir, olderThanDays: Number.NaN })).rejects.toThrow(
      /older-than-days/,
    );
  });
});
