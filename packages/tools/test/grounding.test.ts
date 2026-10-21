import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GroundingTracker as WorkspaceTracker } from '../../tools/src/index.js';
import type { GroundingDiff, GroundingTracker, TrackedFile } from '../src/index.js';

let tmpDir: string;
beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-grounding-'));
});
afterEach(async () => {
  await fsp.rm(tmpDir, { recursive: true, force: true });
});

function tracker(): GroundingTracker {
  return new WorkspaceTracker(tmpDir);
}

describe('GroundingTracker — read-before-write', () => {
  it('blocks a never-read file with not_read', () => {
    const t = tracker();
    const diff = t.statusFor('a.ts', 100);
    expect(diff.kind).toBe('not_read');
  });

  it('allows after a read with the same mtime', () => {
    const t = tracker();
    t.recordRead('a.ts', 100);
    const diff = t.statusFor('a.ts', 100);
    expect(diff.kind).toBe('ok');
  });

  it('flags stale when the disk mtime moved', () => {
    const t = tracker();
    t.recordRead('a.ts', 100);
    const diff = t.statusFor('a.ts', 200);
    expect(diff.kind).toBe('stale');
    if (diff.kind === 'stale') {
      expect(diff.seenMtimeMs).toBe(100);
      expect(diff.diskMtimeMs).toBe(200);
    }
  });

  it('re-read updates the observed mtime (clears staleness)', () => {
    const t = tracker();
    t.recordRead('a.ts', 100);
    t.recordRead('a.ts', 200);
    expect(t.statusFor('a.ts', 200).kind).toBe('ok');
  });

  it('a recorded write grounds the file for editing', () => {
    const t = tracker();
    t.recordWrite('new.ts', 300);
    expect(t.statusFor('new.ts', 300).kind).toBe('ok');
  });

  it('normalizes relative paths against the root', () => {
    const t = tracker();
    t.recordRead('./sub/a.ts', 100);
    // The query uses the platform's separator: a backslash is a literal
    // character on POSIX, so the query has to be built with `path.join`.
    expect(t.statusFor(path.join('sub', 'a.ts'), 100).kind).toBe('ok');
    expect(t.hasRead('sub/a.ts')).toBe(true);
  });

  it('reason returns exact guidance for not_read', () => {
    const t = tracker();
    const diff = t.statusFor('a.ts', null) as GroundingDiff;
    expect(t.reason(diff)).toContain('You must call read');
    expect(t.reason(diff)).toContain('before editing');
  });

  it('reason surfaces the mtime delta for stale', () => {
    const t = tracker();
    t.recordRead('a.ts', 10);
    const diff = t.statusFor('a.ts', 20) as GroundingDiff;
    const msg = t.reason(diff);
    expect(msg).toContain('10');
    expect(msg).toContain('20');
  });

  it('tracked() exposes read state + pinning', () => {
    const t = tracker();
    t.recordRead('a.ts', 42, 'read tool');
    const info = t.tracked('a.ts') as TrackedFile | undefined;
    expect(info?.read).toBe(true);
    expect(info?.mtimeMs).toBe(42);
    expect(info?.source).toBe('read tool');
  });

  it('invalidate forgets the file', () => {
    const t = tracker();
    t.recordRead('a.ts', 100);
    t.invalidate('a.ts');
    expect(t.statusFor('a.ts', 100).kind).toBe('not_read');
  });
});
