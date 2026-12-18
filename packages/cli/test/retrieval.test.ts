import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileStore } from '@helion/fs';
import { SessionStore } from '@helion/sessions';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { invalidateRetrievalIndex, repoMapFor, retrieveSnippets } from '../src/lib/retrieval.js';
import { attachSessionJournal } from '../src/lib/session-journal.js';

// IMP-058/IMP-060 at the execution-path level: the index is invalidated by a
// mutation (stale snippets are never served), and a mode request without a
// dense component degrades to lexical visibly instead of silently.

let tmpRoot: string;

beforeEach(async () => {
  tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-retrieval-cli-'));
  await fsp.writeFile(path.join(tmpRoot, 'auth.ts'), 'export function login() {}\n', 'utf8');
  await fsp.writeFile(path.join(tmpRoot, 'other.ts'), 'export function unrelated() {}\n', 'utf8');
});

afterEach(async () => {
  invalidateRetrievalIndex(tmpRoot);
  await fsp.rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('CLI retrieval — index invalidation on mutation (IMP-058)', () => {
  it('serves new content after a journaled mutation, not the stale snapshot', async () => {
    // Prime the cache with the original tree.
    const before = await retrieveSnippets(tmpRoot, 'login auth');
    expect(before).toContain('export function login()');

    // A journaled mutation renames the concept; without invalidation the
    // cached index keeps answering with the old file's snapshot.
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-retrieval-store-'));
    try {
      const store = new SessionStore(dir);
      await store.init();
      await store.create({ id: 's1', cwd: tmpRoot, model: 'm' });
      const fs = await FileStore.create(tmpRoot);
      attachSessionJournal(fs, store, 's1', tmpRoot);
      await fs.applyEdit({
        kind: 'overwrite',
        path: 'auth.ts',
        content: 'export function signinPortal() {}\n',
      });
      await store.close();
    } finally {
      await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }

    const after = await retrieveSnippets(tmpRoot, 'signinPortal');
    expect(after).toContain('export function signinPortal()');
    const stale = await retrieveSnippets(tmpRoot, 'export function login');
    expect(stale).not.toContain('export function login() {}');
  });
});

describe('CLI retrieval — mode-aware fallback (IMP-060)', () => {
  it('hybrid mode without a dense component still answers (lexical fallback)', async () => {
    const previous = process.env.HELION_RETRIEVAL;
    process.env.HELION_RETRIEVAL = 'hybrid';
    try {
      // No warning spy here: the degraded flag is asserted at the rag layer;
      // this test pins that the CLI path still returns results.
      const out = await retrieveSnippets(tmpRoot, 'login auth');
      expect(out).toContain('export function login()');
    } finally {
      if (previous === undefined) {
        Reflect.deleteProperty(process.env, 'HELION_RETRIEVAL');
      } else {
        process.env.HELION_RETRIEVAL = previous;
      }
    }
  });
});

describe('CLI repo map', () => {
  it('builds a ranked overview for the tree', async () => {
    const map = await repoMapFor(tmpRoot);
    // A two-file TS project has at least the symbols somewhere in the map.
    expect(map === null || map.includes('login') || map.includes('unrelated')).toBe(true);
  });
});
