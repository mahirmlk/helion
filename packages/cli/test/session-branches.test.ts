import { spawnSync } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionStore } from '@helion/sessions';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkoutSessionBranch,
  createSessionBranch,
  currentBranch,
  forkSessionBranch,
  isGitRepo,
  sessionBranchName,
} from '../src/lib/git.js';
import { projectSessionsDir } from '../src/lib/paths.js';

let repo: string;

beforeEach(async () => {
  repo = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-sess-legacy-'));
  spawnSync('git', ['init'], { cwd: repo, encoding: 'utf8' });
  spawnSync('git', ['config', 'user.email', 't@t.com'], { cwd: repo });
  spawnSync('git', ['config', 'user.name', 'T'], { cwd: repo });
  await fsp.writeFile(path.join(repo, 'base.txt'), 'base', 'utf8');
  spawnSync('git', ['add', '-A'], { cwd: repo });
  spawnSync('git', ['commit', '-m', 'init'], { cwd: repo });
  spawnSync('git', ['checkout', '-b', 'main'], { cwd: repo });
});

afterEach(async () => {
  await fsp.rm(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('git session branch integration', () => {
  it('detects a repo and current branch', async () => {
    expect(await isGitRepo(repo)).toBe(true);
    expect(await currentBranch(repo)).toBe('main');
  });

  it('creates a session branch preserving working tree', async () => {
    const branch = await createSessionBranch(repo, 'sess_1');
    expect(branch).toBe('helion/session-sess_1');
    expect(await currentBranch(repo)).toBe('helion/session-sess_1');
    expect(await fsp.readFile(path.join(repo, 'base.txt'), 'utf8')).toBe('base');
  });

  it('forks a session branch from an existing one', async () => {
    await createSessionBranch(repo, 'sess_1');
    await fsp.writeFile(path.join(repo, 'work.txt'), 'data', 'utf8');
    const fork = await forkSessionBranch(repo, 'sess_1', 'sess_2');
    expect(fork).toBe('helion/session-sess_2');
    expect(await currentBranch(repo)).toBe('helion/session-sess_2');
    expect(await fsp.readFile(path.join(repo, 'work.txt'), 'utf8')).toBe('data');
  });

  it('resumes a session by checking out its branch', async () => {
    await createSessionBranch(repo, 'sess_resume');
    await fsp.writeFile(path.join(repo, 'resume.txt'), 'preserved', 'utf8');
    spawnSync('git', ['checkout', 'main'], { cwd: repo });
    const ok = await checkoutSessionBranch(repo, 'sess_resume');
    expect(ok).toBe(true);
    expect(await currentBranch(repo)).toBe('helion/session-sess_resume');
    expect(await fsp.readFile(path.join(repo, 'resume.txt'), 'utf8')).toBe('preserved');
  });

  it('round-trips branch metadata through the SessionStore', async () => {
    const branch = await createSessionBranch(repo, 'sess_meta');
    const store = new SessionStore(projectSessionsDir(repo, repo));
    await store.init();
    const rec = await store.create({
      id: 'sess_meta',
      cwd: repo,
      originalBranch: 'main',
      currentBranch: branch!,
    });
    const loaded = await store.load('sess_meta');
    expect(loaded?.metadata.originalBranch).toBe('main');
    expect(loaded?.metadata.currentBranch).toBe('helion/session-sess_meta');
    expect(sessionBranchName(rec.metadata.id)).toBe('helion/session-sess_meta');
    await store.close();
  });
});
