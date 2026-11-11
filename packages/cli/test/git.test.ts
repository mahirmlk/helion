import { spawnSync } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkpoint,
  createSessionBranch,
  currentBranch,
  forkSessionBranch,
  isDirty,
  isGitRepo,
  listSessionBranches,
  mergeSessionBranch,
  sessionBranchName,
} from '../src/lib/git.js';

let repo: string;

beforeEach(async () => {
  repo = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-git-'));
  const init = spawnSync('git', ['init'], { cwd: repo, encoding: 'utf8' });
  if (init.status !== 0) throw new Error(`git init failed: ${init.stderr}`);
  spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
  spawnSync('git', ['config', 'user.name', 'Test'], { cwd: repo });
  await fsp.writeFile(path.join(repo, 'base.txt'), 'base', 'utf8');
  spawnSync('git', ['add', '-A'], { cwd: repo });
  spawnSync('git', ['commit', '-m', 'initial'], { cwd: repo });
  // Use a non-default base branch so merge targets it.
  spawnSync('git', ['checkout', '-b', 'main'], { cwd: repo });
});

afterEach(async () => {
  await fsp.rm(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('git session branches', () => {
  it('detects a git repo and current branch', async () => {
    expect(await isGitRepo(repo)).toBe(true);
    expect(await currentBranch(repo)).toBe('main');
  });

  it('creates a session branch from the current HEAD', async () => {
    const branch = await createSessionBranch(repo, 'sess_1');
    expect(branch).toBe('helion/session-sess_1');
    expect(await currentBranch(repo)).toBe('helion/session-sess_1');
    // Working tree preserved.
    expect(await fsp.readFile(path.join(repo, 'base.txt'), 'utf8')).toBe('base');
  });

  it('reuses an existing session branch instead of failing', async () => {
    await createSessionBranch(repo, 'sess_1');
    const again = await createSessionBranch(repo, 'sess_1');
    expect(again).toBe('helion/session-sess_1');
  });

  it('checkpoint commits dirty working-tree changes', async () => {
    await createSessionBranch(repo, 'sess_1');
    await fsp.writeFile(path.join(repo, 'file.txt'), 'hello', 'utf8');
    expect(await isDirty(repo)).toBe(true);
    const res = await checkpoint(repo, { filePath: 'file.txt', turnNumber: 3 });
    expect(res.ok).toBe(true);
    expect(await isDirty(repo)).toBe(false);
  });

  it('lists session branches', async () => {
    await createSessionBranch(repo, 'sess_1');
    const names = await listSessionBranches(repo);
    expect(names).toContain('helion/session-sess_1');
  });

  it('forks a new session branch from an existing one', async () => {
    await createSessionBranch(repo, 'sess_1');
    await fsp.writeFile(path.join(repo, 'work.txt'), 'data', 'utf8');
    await checkpoint(repo, { filePath: 'work.txt' });

    const fork = await forkSessionBranch(repo, 'sess_1', 'sess_2');
    expect(fork).toBe('helion/session-sess_2');
    expect(await currentBranch(repo)).toBe('helion/session-sess_2');
    expect(await fsp.readFile(path.join(repo, 'work.txt'), 'utf8')).toBe('data');
  });

  it('squash-merges the session branch back into the original', async () => {
    const branch = await createSessionBranch(repo, 'sess_1');
    await fsp.writeFile(path.join(repo, 'feature.txt'), 'feature work', 'utf8');
    await checkpoint(repo, { filePath: 'feature.txt' });

    const res = await mergeSessionBranch(repo, branch!, 'main');
    expect(res.ok).toBe(true);
    expect(await currentBranch(repo)).toBe('main');
    expect(await fsp.readFile(path.join(repo, 'feature.txt'), 'utf8')).toBe('feature work');
  });

  it('generates the correct branch name for a session', () => {
    expect(sessionBranchName('sess_abc')).toBe('helion/session-sess_abc');
  });
});
