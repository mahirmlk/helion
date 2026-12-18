import { redactSecrets } from '@helion/security';
import { type SessionMetadata, SessionStore } from '@helion/sessions';
import { formatRelativeTime } from '../lib/format.js';
import { ensureProjectSessionsDir } from '../lib/paths.js';
import { redactSessionMessages } from '../lib/session-redaction.js';

export type SessionsListOptions = {
  cwd: string;
  dataDir?: string;
  limit?: number;
  json?: boolean;
};

export async function listSessions(opts: SessionsListOptions): Promise<SessionMetadata[]> {
  const store = new SessionStore(ensureProjectSessionsDir(opts.cwd, opts.dataDir));
  try {
    await store.init();
    const all = await store.list();
    return opts.limit ? all.slice(0, opts.limit) : all;
  } finally {
    await store.close();
  }
}

export function formatSessionsList(sessions: SessionMetadata[]): string {
  if (sessions.length === 0) return '(no sessions)';
  const lines: string[] = [
    'ID                              TITLE                  UPDATED     MODEL',
  ];
  for (const item of sessions) {
    const s = redactMetadata(item);
    const id = s.id.padEnd(32);
    const title = (s.title || 'Untitled').slice(0, 22).padEnd(22);
    const updated = formatRelativeTime(s.updatedAt).padEnd(11);
    const model = s.model ?? 'unknown';
    lines.push(`${id} ${title} ${updated} ${model}`);
  }
  return lines.join('\n');
}

export function formatSessionsJson(sessions: SessionMetadata[]): string {
  // Compact: the output is read by a machine, and a consumer that reads it
  // line by line pays for every line.
  return JSON.stringify(sessions.map(redactMetadata));
}

export async function showSession(id: string, cwd: string, dataDir?: string): Promise<string> {
  const store = new SessionStore(ensureProjectSessionsDir(cwd, dataDir));
  try {
    const rec = await store.load(id);
    if (!rec) {
      throw new Error(`session not found: ${id}`);
    }
    const metadata = redactMetadata(rec.metadata);
    const messages = redactSessionMessages(rec.messages);
    const lines: string[] = [];
    lines.push(`Session: ${metadata.id}`);
    lines.push(`Title:   ${metadata.title}`);
    lines.push(`Cwd:     ${metadata.cwd}`);
    lines.push(`Model:   ${metadata.model}`);
    lines.push(`Created: ${new Date(metadata.createdAt).toISOString()}`);
    lines.push(`Updated: ${new Date(metadata.updatedAt).toISOString()}`);
    lines.push(`Messages: ${messages.length}`);
    if (metadata.summary) {
      lines.push(`Summary: ${metadata.summary.slice(0, 200)}`);
    }
    lines.push('');
    lines.push('---');
    for (const m of messages) {
      if (m.role === 'system') continue;
      if (m.role === 'user') {
        lines.push(
          `[user]\n${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}\n`,
        );
      } else if (m.role === 'assistant') {
        lines.push(`[assistant]\n${m.content || ''}`);
        if (m.tool_calls && m.tool_calls.length > 0) {
          lines.push(`(tool calls: ${m.tool_calls.map((t) => t.name).join(', ')})`);
        }
        lines.push('');
      } else if (m.role === 'tool') {
        lines.push(
          `[tool:${m.name}] ${m.content.slice(0, 200)}${m.content.length > 200 ? '…' : ''}`,
        );
      }
    }
    return lines.join('\n');
  } finally {
    await store.close();
  }
}

export type SessionAudit = {
  id: string;
  verification: { valid: boolean; records: number; errors: string[] };
  records: Array<{
    seq: number;
    at: number;
    category: string;
    action: string;
    outcome: string;
    message?: string;
    subject?: Record<string, string | number | boolean | null>;
  }>;
};

export async function auditSession(
  id: string,
  cwd: string,
  dataDir?: string,
): Promise<SessionAudit> {
  const store = new SessionStore(ensureProjectSessionsDir(cwd, dataDir));
  try {
    await store.init();
    const verification = await store.verifyAuditLog(id);
    // A corrupt line is reported by `verification`; the remaining readable
    // records are still useful, so a broken log must not hide all of them.
    const records = await store.loadAuditEvents(id).catch(() => []);
    return {
      id,
      verification: {
        ...verification,
        errors: verification.errors.map((error) => redactSecrets(error).text),
      },
      records: records.map((record) => ({
        ...record,
        action: redactSecrets(record.action).text,
        ...(record.message !== undefined ? { message: redactSecrets(record.message).text } : {}),
        ...(record.subject !== undefined ? { subject: redactAuditSubject(record.subject) } : {}),
      })),
    };
  } finally {
    await store.close();
  }
}

export function formatSessionAudit(audit: SessionAudit): string {
  const lines = [
    `Audit: ${audit.id}`,
    `Status: ${audit.verification.valid ? 'valid' : 'INVALID'} (${audit.verification.records} record(s))`,
  ];
  for (const error of audit.verification.errors) lines.push(`  ! ${error}`);
  if (audit.records.length > 0) lines.push('');
  for (const record of audit.records) {
    const at = new Date(record.at).toISOString();
    lines.push(
      `${String(record.seq).padStart(4)} ${at} ${record.category.padEnd(10)} ` +
        `${record.action} ${record.outcome}${record.message ? ` — ${record.message}` : ''}`,
    );
  }
  return lines.join('\n');
}

export async function deleteSession(id: string, cwd: string, dataDir?: string): Promise<boolean> {
  const store = new SessionStore(ensureProjectSessionsDir(cwd, dataDir));
  try {
    return await store.delete(id);
  } finally {
    await store.close();
  }
}

export async function setSessionPinned(
  id: string,
  cwd: string,
  dataDir: string | undefined,
  pinned: boolean,
): Promise<boolean> {
  const store = new SessionStore(ensureProjectSessionsDir(cwd, dataDir));
  try {
    return await store.setPinned(id, pinned);
  } finally {
    await store.close();
  }
}

export type PruneSessionsOptions = {
  cwd: string;
  dataDir?: string;
  olderThanDays: number;
  dryRun?: boolean;
  now?: number;
};

export type PruneSessionsResult = {
  cutoff: number;
  dryRun: boolean;
  candidates: SessionMetadata[];
  deleted: number;
};

/**
 * Retention sweep: delete unpinned sessions not updated within the
 * window. Deleting a session removes its transcript, file journal,
 * replay, and security audit log (the store owns all four). Pinned
 * sessions always survive. `--dry-run` reports candidates without
 * deleting.
 */
export async function pruneSessions(opts: PruneSessionsOptions): Promise<PruneSessionsResult> {
  const days = opts.olderThanDays;
  if (!Number.isFinite(days) || days <= 0 || days > 3650) {
    throw new Error(`--older-than-days must be a number between 1 and 3650, got ${days}`);
  }
  const now = opts.now ?? Date.now();
  const cutoff = now - Math.floor(days) * 86_400_000;
  const store = new SessionStore(ensureProjectSessionsDir(opts.cwd, opts.dataDir));
  try {
    await store.init();
    const all = await store.list();
    const candidates = all.filter((s) => !s.pinned && s.updatedAt < cutoff);
    let deleted = 0;
    if (!opts.dryRun) {
      for (const candidate of candidates) {
        if (await store.delete(candidate.id)) deleted += 1;
      }
    }
    return { cutoff, dryRun: opts.dryRun === true, candidates, deleted };
  } finally {
    await store.close();
  }
}

export function formatPruneResult(result: PruneSessionsResult): string {
  const lines = [
    `Prune cutoff: ${new Date(result.cutoff).toISOString()} (${result.dryRun ? 'dry run' : 'deleting'})`,
  ];
  if (result.candidates.length === 0) {
    lines.push('(no sessions older than the cutoff)');
    return lines.join('\n');
  }
  for (const s of result.candidates) {
    lines.push(`  ${s.id}  updated ${new Date(s.updatedAt).toISOString()}  ${s.title}`);
  }
  lines.push(
    result.dryRun
      ? `${result.candidates.length} candidate(s); nothing deleted (dry run)`
      : `deleted ${result.deleted} session(s)`,
  );
  return lines.join('\n');
}

/**
 * A session's record, as JSON.
 *
 * The store is the single place that knows what a session is, so anything
 * that has to read one — the Desktop, for instance — asks for it here
 * rather than reading the store's files itself.
 *
 * The record is the transcript: the metadata and the messages. The file
 * journal is *not* included: it holds the full contents of every file the
 * session edited, once per snapshot, so a session that edited a large
 * file carries megabytes of it — and a reader of the transcript does not
 * want it. The consumers that do want the journal (sharing, undo) read
 * the store directly.
 *
 * Returns `null` when the session does not exist.
 */
export async function sessionRecordJson(
  id: string,
  cwd: string,
  dataDir?: string,
): Promise<string | null> {
  const store = new SessionStore(ensureProjectSessionsDir(cwd, dataDir));
  try {
    const rec = await store.load(id);
    if (!rec) return null;
    // Compact, for the same reason as the session list.
    return JSON.stringify({
      metadata: redactMetadata(rec.metadata),
      messages: redactSessionMessages(rec.messages, { includeSystem: true }),
    });
  } finally {
    await store.close();
  }
}

function redactMetadata(metadata: SessionMetadata): SessionMetadata {
  return {
    ...metadata,
    id: redactSecrets(metadata.id).text,
    title: redactSecrets(metadata.title).text,
    cwd: redactSecrets(metadata.cwd).text,
    model: redactSecrets(metadata.model).text,
    ...(metadata.summary !== undefined ? { summary: redactSecrets(metadata.summary).text } : {}),
    ...(metadata.originalBranch !== undefined
      ? { originalBranch: redactSecrets(metadata.originalBranch).text }
      : {}),
    ...(metadata.currentBranch !== undefined
      ? { currentBranch: redactSecrets(metadata.currentBranch).text }
      : {}),
  };
}

function redactAuditSubject(
  subject: Record<string, string | number | boolean | null>,
): Record<string, string | number | boolean | null> {
  return Object.fromEntries(
    Object.entries(subject).map(([key, value]) => [
      key,
      typeof value === 'string' ? redactSecrets(value).text : value,
    ]),
  );
}
