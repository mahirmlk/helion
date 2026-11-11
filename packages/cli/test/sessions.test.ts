import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionStore } from '@helion/sessions';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  deleteSession,
  formatSessionsList,
  listSessions,
  showSession,
} from '../src/commands/sessions.js';
import { projectHash, projectSessionsDir } from '../src/lib/paths.js';

let tmp: string;
let projectId: string;
let sessionsDirPath: string;
let stores: SessionStore[];
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-sessions-'));
  projectId = projectHash(tmp);
  sessionsDirPath = path.join(tmp, 'sessions', projectId);
  stores = [];
});
afterEach(async () => {
  for (const s of stores) {
    await s.close();
  }
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function trackedStore(): SessionStore {
  const store = new SessionStore(sessionsDirPath);
  stores.push(store);
  return store;
}

describe('listSessions', () => {
  it('returns empty list when no sessions exist', async () => {
    const sessions = await listSessions({ cwd: tmp, dataDir: tmp });
    expect(sessions).toEqual([]);
  });

  it('lists sessions sorted by updatedAt desc', async () => {
    const store = trackedStore();
    await store.init();
    await store.create({ cwd: tmp, model: 'm', title: 'first' });
    await new Promise((r) => setTimeout(r, 5));
    const b = await store.create({ cwd: tmp, model: 'm', title: 'second' });
    const list = await listSessions({ cwd: tmp, dataDir: tmp });
    expect(list.length).toBe(2);
    expect(list[0]?.id).toBe(b.metadata.id);
  });
});

describe('showSession', () => {
  it('throws for unknown id', async () => {
    await expect(showSession('nope', tmp, tmp)).rejects.toThrow(/not found/);
  });

  it('returns a transcript for a real session', async () => {
    const store = trackedStore();
    await store.init();
    const rec = await store.create({ cwd: tmp, model: 'm', title: 'demo' });
    await store.appendMessage(rec.metadata.id, { role: 'user', content: 'hi' });
    await store.appendMessage(rec.metadata.id, { role: 'assistant', content: 'hello' });
    const out = await showSession(rec.metadata.id, tmp, tmp);
    expect(out).toContain('demo');
    expect(out).toContain('[user]');
    expect(out).toContain('hi');
    expect(out).toContain('[assistant]');
    expect(out).toContain('hello');
  });
});

describe('deleteSession', () => {
  it('returns true for existing session and false for missing', async () => {
    const store = trackedStore();
    await store.init();
    const rec = await store.create({ cwd: tmp });
    expect(await deleteSession(rec.metadata.id, tmp, tmp)).toBe(true);
    expect(await deleteSession(rec.metadata.id, tmp, tmp)).toBe(false);
  });
});

describe('formatSessionsList', () => {
  it('renders header and rows', () => {
    const out = formatSessionsList([
      {
        id: 'sess_1',
        title: 'demo',
        cwd: '/p',
        model: 'gpt-4o',
        createdAt: 0,
        updatedAt: 0,
      },
    ]);
    expect(out).toContain('ID');
    expect(out).toContain('sess_1');
    expect(out).toContain('demo');
  });

  it('renders empty placeholder', () => {
    expect(formatSessionsList([])).toBe('(no sessions)');
  });
});

void projectSessionsDir;
