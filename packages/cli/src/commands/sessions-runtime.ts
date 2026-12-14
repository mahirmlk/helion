import { SessionStore } from '@helion/sessions';
import { ensureProjectSessionsDir } from '../lib/paths.js';
import {
  auditSession,
  deleteSession,
  formatPruneResult,
  formatSessionAudit,
  formatSessionsJson,
  formatSessionsList,
  listSessions,
  pruneSessions,
  sessionRecordJson,
  setSessionPinned,
  showSession,
} from './sessions.js';

export type SessionsListFlags = {
  cwd: string;
  json?: boolean;
  limit?: number;
  dataDir?: string;
};

export type SessionsShowFlags = {
  cwd: string;
  sessionId: string;
  json?: boolean;
  dataDir?: string;
};

export type SessionsDeleteFlags = {
  cwd: string;
  sessionId: string;
  json?: boolean;
  dataDir?: string;
};

export type SessionsAuditFlags = {
  cwd: string;
  sessionId: string;
  json?: boolean;
  dataDir?: string;
  verify?: boolean;
};

export async function runSessionsList(flags: SessionsListFlags): Promise<void> {
  const sessions = await listSessions({
    cwd: flags.cwd,
    ...(flags.dataDir !== undefined ? { dataDir: flags.dataDir } : {}),
    ...(flags.limit ? { limit: flags.limit } : {}),
  });
  const out = flags.json ? formatSessionsJson(sessions) : formatSessionsList(sessions);
  process.stdout.write(`${out}\n`);
}

export async function runSessionsShow(flags: SessionsShowFlags): Promise<void> {
  if (flags.json) {
    // The canonical record: the store is the one place that knows what a
    // session is, so anything that has to read one asks for it here.
    // A session that does not exist is `null`, not an error — the caller
    // asked for a record, and there is none.
    const json = await sessionRecordJson(flags.sessionId, flags.cwd, flags.dataDir);
    process.stdout.write(`${json ?? 'null'}\n`);
    return;
  }
  const transcript = await showSession(flags.sessionId, flags.cwd, flags.dataDir);
  process.stdout.write(`${transcript}\n`);
}

export async function runSessionsAudit(flags: SessionsAuditFlags): Promise<void> {
  const audit = await auditSession(flags.sessionId, flags.cwd, flags.dataDir);
  if (flags.verify) {
    if (!audit.verification.valid) {
      if (!flags.json) {
        process.stderr.write(
          `audit log for ${flags.sessionId} is INVALID:\n${audit.verification.errors.join('\n')}\n`,
        );
      }
      process.exitCode = 1;
    } else if (!flags.json) {
      process.stdout.write(`audit log for ${flags.sessionId} is valid\n`);
    }
  }
  if (flags.json) {
    process.stdout.write(`${JSON.stringify(audit)}\n`);
    return;
  }
  process.stdout.write(`${formatSessionAudit(audit)}\n`);
}

export async function runSessionsDelete(flags: SessionsDeleteFlags): Promise<void> {
  const removed = await deleteSession(flags.sessionId, flags.cwd, flags.dataDir);
  if (flags.json) {
    // The result, not a message: the caller asked whether it was deleted.
    process.stdout.write(`${removed ? 'true' : 'false'}\n`);
    return;
  }
  if (!removed) {
    process.stderr.write(`session not found: ${flags.sessionId}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`deleted ${flags.sessionId}\n`);
}

export type SessionsPruneFlags = {
  cwd: string;
  dataDir?: string;
  olderThanDays: number;
  dryRun?: boolean;
  json?: boolean;
};

export async function runSessionsPrune(flags: SessionsPruneFlags): Promise<void> {
  if (
    !Number.isFinite(flags.olderThanDays) ||
    flags.olderThanDays <= 0 ||
    flags.olderThanDays > 3650
  ) {
    process.stderr.write(
      `helion: --older-than-days must be a number between 1 and 3650, got ${flags.olderThanDays}\n`,
    );
    process.exitCode = 1;
    return;
  }
  const result = await pruneSessions({
    cwd: flags.cwd,
    ...(flags.dataDir !== undefined ? { dataDir: flags.dataDir } : {}),
    olderThanDays: flags.olderThanDays,
    dryRun: flags.dryRun === true,
  });
  if (flags.json) {
    process.stdout.write(
      `${JSON.stringify({
        cutoff: result.cutoff,
        dryRun: result.dryRun,
        deleted: result.deleted,
        candidates: result.candidates.map((s) => s.id),
      })}\n`,
    );
    return;
  }
  process.stdout.write(`${formatPruneResult(result)}\n`);
}

export async function runSessionsPin(flags: SessionsDeleteFlags): Promise<void> {
  const ok = await setSessionPinned(
    flags.sessionId,
    flags.cwd,
    flags.dataDir,
    true,
  );
  if (!ok) {
    process.stderr.write(`session not found: ${flags.sessionId}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`pinned ${flags.sessionId}\n`);
}

export async function runSessionsUnpin(flags: SessionsDeleteFlags): Promise<void> {
  const ok = await setSessionPinned(
    flags.sessionId,
    flags.cwd,
    flags.dataDir,
    false,
  );
  if (!ok) {
    process.stderr.write(`session not found: ${flags.sessionId}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`unpinned ${flags.sessionId}\n`);
}

export async function runSessionsMerge(flags: SessionsDeleteFlags): Promise<void> {
  const store = new SessionStore(ensureProjectSessionsDir(flags.cwd, flags.dataDir));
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
  const store = new SessionStore(ensureProjectSessionsDir(flags.cwd, flags.dataDir));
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
