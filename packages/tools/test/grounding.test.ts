import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GroundingTracker as WorkspaceTracker } from '../../tools/src/index.js';
import type {
  FileFingerprint,
  GroundingDiff,
  GroundingTracker,
  TrackedFile,
} from '../src/index.js';

let tmpDir: string;
beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-grounding-'));
});
afterEach(async () => {
  await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function tracker(): GroundingTracker {
  return new WorkspaceTracker(tmpDir);
}

function fp(mtimeMs: number, size = 10, ctimeMs = mtimeMs): FileFingerprint {
  return { mtimeMs, size, ctimeMs };
}

describe('GroundingTracker — read-before-write', () => {
  it('blocks a never-read file with not_read', () => {
    const t = tracker();
    const diff = t.statusFor('a.ts', fp(100));
    expect(diff.kind).toBe('not_read');
  });

  it('allows after a read of the same version', () => {
    const t = tracker();
    t.recordRead('a.ts', fp(100));
    const diff = t.statusFor('a.ts', fp(100));
    expect(diff.kind).toBe('ok');
  });

  it('flags stale when the disk version moved', () => {
    const t = tracker();
    t.recordRead('a.ts', fp(100));
    const diff = t.statusFor('a.ts', fp(200));
    expect(diff.kind).toBe('stale');
    if (diff.kind === 'stale') {
      expect(diff.seen?.mtimeMs).toBe(100);
      expect(diff.disk?.mtimeMs).toBe(200);
    }
  });

  it('flags stale on a same-tick mtime collision with a different size', () => {
    const t = tracker();
    // Two writes inside one timestamp tick: the mtime alone cannot tell them
    // apart, the size can.
    t.recordRead('a.ts', fp(100, 10, 100));
    const diff = t.statusFor('a.ts', fp(100, 11, 100));
    expect(diff.kind).toBe('stale');
  });

  it('flags stale on a same-tick, same-size rewrite via ctime', () => {
    const t = tracker();
    // Same mtime, same size, but a recreated file (the atomic write renames a
    // fresh file into place, which changes ctime on both platforms).
    t.recordRead('a.ts', fp(100, 10, 500));
    const diff = t.statusFor('a.ts', fp(100, 10, 900));
    expect(diff.kind).toBe('stale');
  });

  it('an incomplete observation never grounds a write', () => {
    const t = tracker();
    // The read could not establish the file's state (stat failed at read
    // time): the model never saw bytes that can be trusted as current.
    t.recordRead('a.ts', null);
    expect(t.statusFor('a.ts', fp(100)).kind).toBe('stale');
  });

  it('flags stale when the file disappeared', () => {
    const t = tracker();
    t.recordRead('a.ts', fp(100));
    const diff = t.statusFor('a.ts', null);
    expect(diff.kind).toBe('stale');
  });

  it('re-read updates the observed version (clears staleness)', () => {
    const t = tracker();
    t.recordRead('a.ts', fp(100));
    t.recordRead('a.ts', fp(200));
    expect(t.statusFor('a.ts', fp(200)).kind).toBe('ok');
  });

  it('a recorded write grounds the file for editing', () => {
    const t = tracker();
    t.recordWrite('new.ts', fp(300));
    expect(t.statusFor('new.ts', fp(300)).kind).toBe('ok');
  });

  it('a write with unknown state forces a re-read', () => {
    const t = tracker();
    t.recordWrite('new.ts', null);
    expect(t.statusFor('new.ts', fp(300)).kind).toBe('stale');
  });

  it('normalizes relative paths against the root', () => {
    const t = tracker();
    t.recordRead('./sub/a.ts', fp(100));
    // The query uses the platform's separator: a backslash is a literal
    // character on POSIX, so the query has to be built with `path.join`.
    expect(t.statusFor(path.join('sub', 'a.ts'), fp(100)).kind).toBe('ok');
    expect(t.hasRead('sub/a.ts')).toBe(true);
  });

  it('reason returns exact guidance for not_read', () => {
    const t = tracker();
    const diff = t.statusFor('a.ts', null) as GroundingDiff;
    expect(t.reason(diff)).toContain('You must call read');
    expect(t.reason(diff)).toContain('before editing');
  });

  it('reason tells the model to re-read when stale', () => {
    const t = tracker();
    t.recordRead('a.ts', fp(10));
    const diff = t.statusFor('a.ts', fp(20)) as GroundingDiff;
    expect(t.reason(diff)).toContain('re-read the file');
  });

  it('reason names the stat failure for stat_failed', () => {
    const t = tracker();
    t.recordRead('a.ts', fp(10));
    const msg = t.reason({ kind: 'stat_failed', path: 'a.ts' });
    expect(msg).toContain('could not be verified');
  });

  it('tracked() exposes read state + provenance', () => {
    const t = tracker();
    t.recordRead('a.ts', fp(42), 'read tool');
    const info = t.tracked('a.ts') as TrackedFile | undefined;
    expect(info?.read).toBe(true);
    expect(info?.fingerprint?.mtimeMs).toBe(42);
    expect(info?.source).toBe('read tool');
  });

  it('invalidate forgets the file', () => {
    const t = tracker();
    t.recordRead('a.ts', fp(100));
    t.invalidate('a.ts');
    expect(t.statusFor('a.ts', fp(100)).kind).toBe('not_read');
  });
});
