// Git-native session branches.
//
// Every Helion session runs on a `helion/session-{ulid}` branch. Edits are
// auto-committed before destructive operations, and on session end the user can
// merge, diff, or keep the branch. This module wraps `git` via `spawn` — no
// shell interpolation, no side effects beyond the commands issued.

import { spawn } from 'node:child_process';

export type GitResult = {
  ok: boolean;
  stdout: string;
  stderr: string;
  code: number | null;
};

const BRANCH_PREFIX = 'helion/session-';

function runGit(
  args: string[],
  opts: { cwd: string; timeoutMs?: number } = { cwd: process.cwd(), timeoutMs: 30_000 },
): Promise<GitResult> {
  return new Promise((resolve) => {
    const child = spawn('git', args, {
      cwd: opts.cwd,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
    }, opts.timeoutMs ?? 30_000);
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, stdout, stderr, code });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, stdout, stderr: String(err), code: null });
    });
  });
}

export async function isGitRepo(cwd: string): Promise<boolean> {
  const res = await runGit(['rev-parse', '--is-inside-work-tree'], { cwd });
  return res.ok && res.stdout.trim() === 'true';
}

export async function currentBranch(cwd: string): Promise<string | null> {
  const res = await runGit(['branch', '--show-current'], { cwd });
  if (!res.ok) return null;
  const name = res.stdout.trim();
  return name.length > 0 ? name : null;
}

export function sessionBranchName(sessionId: string): string {
  return `${BRANCH_PREFIX}${sessionId}`;
}

/**
 * Creates (or switches to) the session branch. Returns the branch name, or
 * null if git is unavailable / not a repo. Safe: never moves a dirty tree
 * across branches with uncommitted work — it creates the branch at HEAD, which
 * keeps the working tree intact.
 */
export async function createSessionBranch(cwd: string, sessionId: string): Promise<string | null> {
  const repo = await isGitRepo(cwd);
  if (!repo) return null;
  const branch = sessionBranchName(sessionId);
  const existing = await runGit(['rev-parse', '--verify', `refs/heads/${branch}`], { cwd });
  if (existing.ok) {
    await runGit(['checkout', branch], { cwd });
    return branch;
  }
  const res = await runGit(['checkout', '-b', branch], { cwd });
  if (!res.ok) return null;
  return branch;
}

/**
 * Auto-commits all current working-tree changes on the session branch before a
 * destructive edit. Message format matches the spec:
 *   `helion checkpoint: before editing {filePath} ({turnNumber})`
 */
export async function checkpoint(
  cwd: string,
  opts: { filePath?: string; turnNumber?: number } = {},
): Promise<GitResult> {
  const label = opts.filePath ?? 'tool call';
  const turn = opts.turnNumber !== undefined ? ` (${opts.turnNumber})` : '';
  await runGit(['add', '-A'], { cwd });
  return runGit(
    ['commit', '-m', `helion checkpoint: before editing ${label}${turn}`, '--allow-empty'],
    {
      cwd,
    },
  );
}

export async function isDirty(cwd: string): Promise<boolean> {
  const res = await runGit(['status', '--porcelain'], { cwd });
  return res.ok && res.stdout.trim().length > 0;
}

export async function diffSummary(cwd: string): Promise<GitResult> {
  return runGit(['diff', '--stat'], { cwd });
}

export async function diffFull(cwd: string): Promise<GitResult> {
  return runGit(['diff'], { cwd });
}

/**
 * Squash-merges the session branch back into the original branch and checks the
 * original branch back out. Returns the merge result.
 */
export async function mergeSessionBranch(
  cwd: string,
  sessionBranch: string,
  originalBranch: string,
): Promise<GitResult> {
  await runGit(['checkout', originalBranch], { cwd });
  return runGit(['merge', '--squash', sessionBranch], { cwd });
}

export async function keepSessionBranch(_cwd: string, _branch: string): Promise<void> {
  // No-op: the branch is left in place for manual review.
}

/** Lists existing `helion/session-*` branches. */
export async function listSessionBranches(cwd: string): Promise<string[]> {
  const res = await runGit(
    ['for-each-ref', '--format=%(refname:short)', 'refs/heads/helion/session-*'],
    {
      cwd,
    },
  );
  if (!res.ok) return [];
  return res.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

/**
 * Forks a new session branch from an existing one: `helion --fork session-id`.
 * Creates `helion/session-{newId}` starting at the existing branch's tip.
 */
export async function forkSessionBranch(
  cwd: string,
  fromSessionId: string,
  newSessionId: string,
): Promise<string | null> {
  const from = sessionBranchName(fromSessionId);
  const to = sessionBranchName(newSessionId);
  const res = await runGit(['checkout', '-b', to, from], { cwd });
  if (!res.ok) return null;
  return to;
}

/** Whether the session's branch already exists (resume-switch planning). */
export async function sessionBranchExists(cwd: string, sessionId: string): Promise<boolean> {
  const res = await runGit(
    ['rev-parse', '--verify', `refs/heads/${sessionBranchName(sessionId)}`],
    {
      cwd,
    },
  );
  return res.ok;
}

/** Resumes a session: checks out its branch if it exists. */
export async function checkoutSessionBranch(cwd: string, sessionId: string): Promise<boolean> {
  const branch = sessionBranchName(sessionId);
  const res = await runGit(['checkout', branch], { cwd });
  return res.ok;
}

export function branchPrefix(): string {
  return BRANCH_PREFIX;
}

/** `git status` with short porcelain output. */
export function gitStatus(cwd: string): Promise<GitResult> {
  return runGit(['status', '--short', '--branch'], { cwd });
}

/** `git diff` optionally limited to a path. */
export function gitDiff(cwd: string, pathArg?: string): Promise<GitResult> {
  return pathArg ? runGit(['diff', '--', pathArg], { cwd }) : runGit(['diff'], { cwd });
}

/** `git log` with a configurable limit. */
export function gitLog(cwd: string, limit = 20): Promise<GitResult> {
  return runGit(['log', `--max-count=${limit}`, '--oneline', '--decorate'], { cwd });
}

/** `git add -A` + `git commit`. */
export async function gitCommit(cwd: string, message: string): Promise<GitResult> {
  const add = await runGit(['add', '-A'], { cwd });
  if (!add.ok) return add;
  return runGit(['commit', '-m', message], { cwd });
}
