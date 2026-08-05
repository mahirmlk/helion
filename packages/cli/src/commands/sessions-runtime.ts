import { SessionStore } from '@helion/sessions';
import { projectSessionsDir } from '../lib/paths.js';
import {
  deleteSession,
  formatSessionsJson,
  formatSessionsList,
  listSessions,
  showSession,
} from './sessions.js';

export type SessionsListFlags = {
  cwd: string;
  json?: boolean;
  limit?: number;
};

export type SessionsShowFlags = {
  cwd: string;
  sessionId: string;
};

export type SessionsDeleteFlags = {
  cwd: string;
  sessionId: string;
};

export async function runSessionsList(flags: SessionsListFlags): Promise<void> {
  const sessions = await listSessions({
    cwd: flags.cwd,
    ...(flags.limit ? { limit: flags.limit } : {}),
  });
  const out = flags.json ? formatSessionsJson(sessions) : formatSessionsList(sessions);
  process.stdout.write(`${out}\n`);
}

export async function runSessionsShow(flags: SessionsShowFlags): Promise<void> {
  const transcript = await showSession(flags.sessionId, flags.cwd);
  process.stdout.write(`${transcript}\n`);
}

export async function runSessionsDelete(flags: SessionsDeleteFlags): Promise<void> {
  const removed = await deleteSession(flags.sessionId, flags.cwd);
  if (!removed) {
    process.stderr.write(`session not found: ${flags.sessionId}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`deleted ${flags.sessionId}\n`);
}

export async function runSessionsMerge(flags: SessionsDeleteFlags): Promise<void> {
  const store = new SessionStore(projectSessionsDir(flags.cwd));
  try {
    await store.init();
    const rec = await store.load(flags.sessionId);
    if (!rec) {
      process.stderr.write(`session not found: ${flags.sessionId}\n`);
      process.exitCode = 1;
      return;
    }
    const { mergeSessionBranch, sessionBranchName } = await import('../lib/git.js');
    const branch = sessionBranchName(rec.metadata.id);
    const original = rec.metadata.originalBranch;
    if (!original) {
      process.stderr.write(`session ${flags.sessionId} has no original branch recorded\n`);
      process.exitCode = 1;
      return;
    }
    const res = await mergeSessionBranch(flags.cwd, branch, original);
    if (!res.ok) {
      process.stderr.write(`merge failed: ${res.stderr.trim()}\n`);
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`squash-merged ${branch} into ${original}\n`);
  } finally {
    await store.close();
  }
}

export async function runSessionsDiff(flags: SessionsDeleteFlags): Promise<void> {
  const store = new SessionStore(projectSessionsDir(flags.cwd));
  try {
    await store.init();
    const rec = await store.load(flags.sessionId);
    if (!rec) {
      process.stderr.write(`session not found: ${flags.sessionId}\n`);
      process.exitCode = 1;
      return;
    }
    const { diffFull, sessionBranchName } = await import('../lib/git.js');
    const branch = sessionBranchName(rec.metadata.id);
    const original = rec.metadata.originalBranch;
    const base = original ? `${original}...` : '';
    const res = await diffFull(flags.cwd);
    process.stdout.write(`diff (${base}${branch} vs working tree):\n${res.stdout}\n`);
    if (!res.ok) process.exitCode = 1;
  } finally {
    await store.close();
  }
}

export async function runSessionsKeep(flags: SessionsDeleteFlags): Promise<void> {
  const { keepSessionBranch, sessionBranchName } = await import('../lib/git.js');
  await keepSessionBranch(flags.cwd, sessionBranchName(flags.sessionId));
  process.stdout.write(`kept branch helion/session-${flags.sessionId}\n`);
}

export async function runSessionsBranches(flags: SessionsListFlags): Promise<void> {
  const { listSessionBranches } = await import('../lib/git.js');
  const branches = await listSessionBranches(flags.cwd);
  if (branches.length === 0) {
    process.stdout.write('(no helion/session-* branches)\n');
    return;
  }
  process.stdout.write(`${branches.join('\n')}\n`);
}
