// Append-only security audit log.
//
// The audit log is deliberately separate from the replay/transcript files:
// it is not a debugging feed and it is not controlled by the model. Each
// record is linked to the previous one with SHA-256, so deleting, reordering,
// or editing a record breaks verification. The file lives under the same
// user-data session directory as the database, outside the project workspace
// (and therefore outside the file tools' path jail).

import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';

export type AuditCategory = 'permission' | 'sandbox' | 'extension' | 'file' | 'session' | 'system';
export type AuditOutcome =
  | 'allow'
  | 'deny'
  | 'ask'
  | 'success'
  | 'failure'
  | 'observed'
  | 'planned';

export type SecurityAuditEvent = {
  category: AuditCategory;
  action: string;
  outcome: AuditOutcome;
  run_id?: string;
  trace_id?: string;
  event_id?: string;
  step_id?: string;
  step_index?: number;
  model_call_id?: string;
  /** Small, redacted, machine-readable details. Never raw tool output. */
  subject?: Record<string, string | number | boolean | null>;
  /** Redacted, human-readable context. */
  message?: string;
};

export type SecurityAuditRecord = SecurityAuditEvent & {
  v: 1;
  seq: number;
  at: number;
  prev_hash: string;
  hash: string;
};

export type AuditState = {
  seq: number;
  hash: string;
};

const GENESIS_HASH = 'genesis';

export function auditPath(dir: string, sessionId: string): string {
  return path.join(dir, `${sessionId}.audit.jsonl`);
}

export async function appendAuditRecord(
  dir: string,
  sessionId: string,
  event: SecurityAuditEvent,
): Promise<SecurityAuditRecord> {
  // The chain is only intact if "read the tail" and "append" are one step.
  // In-process callers are serialized by SessionStore; this lock covers a
  // second process (the CLI and a Desktop sidecar can share a data dir).
  return withAuditLock(dir, sessionId, async () => {
    const prior = await readAuditTail(dir, sessionId);
    const seq = (prior?.seq ?? 0) + 1;
    const at = Date.now();
    const body = {
      v: 1 as const,
      seq,
      at,
      ...event,
      prev_hash: prior?.hash ?? GENESIS_HASH,
    };
    const record: SecurityAuditRecord = { ...body, hash: hashRecord(body) };
    const handle = await fsp.open(auditPath(dir, sessionId), 'a', 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(record)}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    return record;
  });
}

const LOCK_WAIT_MS = 5_000;
const LOCK_RETRY_MS = 10;

async function withAuditLock<T>(dir: string, sessionId: string, fn: () => Promise<T>): Promise<T> {
  const lockPath = `${auditPath(dir, sessionId)}.lock`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      const handle = await fsp.open(lockPath, 'wx', 0o600);
      try {
        await handle.writeFile(`${process.pid}\n`, 'utf8');
      } finally {
        await handle.close();
      }
      break;
    } catch (err) {
      if (!isAlreadyExists(err)) throw err;
      const held = await fsp.stat(lockPath).catch(() => null);
      if (held && Date.now() - held.mtimeMs >= LOCK_WAIT_MS) {
        // A crashed writer leaves the lock behind. Remove only a lock that is
        // actually old: unlinking a fresh lock would let two appenders in.
        await fsp.rm(lockPath, { force: true }).catch(() => {});
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`audit log is locked: ${lockPath}`);
      }
      await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
    }
  }
  try {
    return await fn();
  } finally {
    await fsp.rm(lockPath, { force: true }).catch(() => {});
  }
}

export async function readAuditRecords(
  dir: string,
  sessionId: string,
): Promise<SecurityAuditRecord[]> {
  let raw: string;
  try {
    raw = await fsp.readFile(auditPath(dir, sessionId), 'utf8');
  } catch (err) {
    if (isNotFound(err)) return [];
    throw err;
  }
  const records: SecurityAuditRecord[] = [];
  for (const [index, line] of raw.split('\n').entries()) {
    if (!line.trim()) continue;
    const record = parseAuditLine(line);
    if (!record) {
      throw new Error(`audit log corrupt at line ${index + 1}`);
    }
    records.push(record);
  }
  return records;
}

export async function readAuditTail(dir: string, sessionId: string): Promise<AuditState | null> {
  let raw: string;
  try {
    raw = await fsp.readFile(auditPath(dir, sessionId), 'utf8');
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
  const lines = raw.split('\n').filter((line) => line.trim().length > 0);
  const last = lines[lines.length - 1];
  if (!last) return null;
  const record = parseAuditLine(last);
  if (!record) throw new Error('audit log tail is corrupt');
  return { seq: record.seq, hash: record.hash };
}

export type AuditVerification = {
  valid: boolean;
  records: number;
  errors: string[];
};

export async function verifyAuditLog(dir: string, sessionId: string): Promise<AuditVerification> {
  let raw: string;
  try {
    raw = await fsp.readFile(auditPath(dir, sessionId), 'utf8');
  } catch (err) {
    if (isNotFound(err)) return { valid: true, records: 0, errors: [] };
    throw err;
  }

  const errors: string[] = [];
  if (raw.length > 0 && !raw.endsWith('\n')) {
    errors.push('file does not end with a newline (partial write or truncation)');
  }
  let expectedSeq = 1;
  let expectedPrev = GENESIS_HASH;
  let records = 0;
  for (const [index, line] of raw.split('\n').entries()) {
    if (!line.trim()) continue;
    const parsed = parseAuditLine(line);
    if (!parsed) {
      errors.push(`line ${index + 1}: unparseable record`);
      continue;
    }
    records += 1;
    if (parsed.seq !== expectedSeq) {
      errors.push(`line ${index + 1}: expected seq ${expectedSeq}, got ${parsed.seq}`);
    }
    if (parsed.prev_hash !== expectedPrev) {
      errors.push(`line ${index + 1}: previous hash mismatch`);
    }
    const { hash, ...body } = parsed;
    if (hashRecord(body) !== hash) {
      errors.push(`line ${index + 1}: record hash mismatch`);
    }
    expectedSeq = parsed.seq + 1;
    expectedPrev = parsed.hash;
  }
  return { valid: errors.length === 0, records, errors };
}

export async function deleteAuditLog(dir: string, sessionId: string): Promise<void> {
  await fsp.rm(auditPath(dir, sessionId), { force: true }).catch(() => {});
}

function parseAuditLine(line: string): SecurityAuditRecord | null {
  try {
    const value = JSON.parse(line) as Partial<SecurityAuditRecord>;
    if (
      value?.v !== 1 ||
      typeof value.seq !== 'number' ||
      typeof value.at !== 'number' ||
      typeof value.category !== 'string' ||
      typeof value.action !== 'string' ||
      typeof value.outcome !== 'string' ||
      typeof value.prev_hash !== 'string' ||
      typeof value.hash !== 'string'
    ) {
      return null;
    }
    return value as SecurityAuditRecord;
  } catch {
    return null;
  }
}

type HashBody = Omit<SecurityAuditRecord, 'hash'>;

function hashRecord(record: HashBody): string {
  return createHash('sha256').update(stableStringify(record)).digest('hex');
}

/**
 * JSON with sorted object keys, so a record hashes the same after a parse and
 * re-serialize. Arrays keep their order.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

function isNotFound(err: unknown): boolean {
  return errCode(err) === 'ENOENT';
}

function isAlreadyExists(err: unknown): boolean {
  return errCode(err) === 'EEXIST';
}

function errCode(err: unknown): unknown {
  return typeof err === 'object' && err !== null && 'code' in err
    ? (err as { code?: unknown }).code
    : undefined;
}
