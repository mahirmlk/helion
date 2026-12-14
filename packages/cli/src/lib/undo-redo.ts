import { promises as fsp } from 'node:fs';
import path from 'node:path';
import type { FileFingerprint, FileStore } from '@helion/fs';
import type { FileJournalEntry, SessionStore } from '@helion/sessions';

export type UndoResult = {
  restored: { path: string; content: string | null } | null;
  reason?: string;
  popFrom?: 'undo' | 'redo';
};

export type UndoRedoState = {
  undoStack: FileJournalEntry[];
  redoStack: FileJournalEntry[];
};

export function newUndoRedoState(): UndoRedoState {
  return { undoStack: [], redoStack: [] };
}

export function pushUndo(state: UndoRedoState, entry: FileJournalEntry): void {
  state.undoStack.push(entry);
}

/**
 * Restores the pre-image of the last mutation through the jailed atomic
 * FileStore path. Before restoring, the file's current content is compared
 * against the post-image the mutation recorded: when the file has changed
 * since — a later edit, an external tool, anything — the restore is refused
 * instead of clobbering work the snapshot never saw. The fingerprint from
 * that same observation is bound into the restore commit, so an external
 * change landing between the check and the write is a conflict at the
 * store boundary, not a silent overwrite.
 *
 * Entries without a recorded post-image (older journals) cannot be verified,
 * so they are refused too: an unverifiable restore is exactly the clobber
 * this gate exists to prevent.
 */
export async function undo(state: UndoRedoState, fs: FileStore): Promise<UndoResult> {
  const entry = state.undoStack.pop();
  if (!entry) return { restored: null, reason: 'nothing to undo' };
  if (entry.nextExists !== false && entry.nextContent === undefined) {
    state.undoStack.push(entry);
    return {
      restored: null,
      reason: `cannot verify the current state of ${entry.path}: this snapshot predates post-image recording, so restoring it could clobber newer changes`,
    };
  }
  const storePath = await toStorePath(entry.path, fs);
  const expectedPostImage = entry.nextExists === false ? null : entry.nextContent;
  if (expectedPostImage === undefined) {
    state.undoStack.push(entry);
    return { restored: null, reason: `cannot verify the current state of ${entry.path}` };
  }
  const check = await checkConflict(fs, storePath, expectedPostImage);
  if (!check.ok) {
    state.undoStack.push(entry);
    return { restored: null, reason: check.reason };
  }
  try {
    await restorePreImage(fs, storePath, entry, expectedPostImage, check.fingerprint);
  } catch (err) {
    state.undoStack.push(entry);
    return {
      restored: null,
      reason: `undo failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  state.redoStack.push(inverseOf(entry, storePath));
  return {
    restored: { path: storePath, content: entry.previousExists === false ? null : entry.content },
    popFrom: 'undo',
  };
}

/** Redoes the last undone mutation, under the same conflict gate as undo. */
export async function redo(state: UndoRedoState, fs: FileStore): Promise<UndoResult> {
  const entry = state.redoStack.pop();
  if (!entry) return { restored: null, reason: 'nothing to redo' };
  if (entry.nextExists !== false && entry.nextContent === undefined) {
    state.redoStack.push(entry);
    return {
      restored: null,
      reason: `cannot verify the current state of ${entry.path}: this snapshot predates post-image recording, so restoring it could clobber newer changes`,
    };
  }
  const storePath = await toStorePath(entry.path, fs);
  const expectedPostImage = entry.nextExists === false ? null : entry.nextContent;
  if (expectedPostImage === undefined) {
    state.redoStack.push(entry);
    return { restored: null, reason: `cannot verify the current state of ${entry.path}` };
  }
  const check = await checkConflict(fs, storePath, expectedPostImage);
  if (!check.ok) {
    state.redoStack.push(entry);
    return { restored: null, reason: check.reason };
  }
  try {
    await restorePreImage(fs, storePath, entry, expectedPostImage, check.fingerprint);
  } catch (err) {
    state.redoStack.push(entry);
    return {
      restored: null,
      reason: `redo failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  state.undoStack.push(inverseOf(entry, storePath));
  return {
    restored: { path: storePath, content: entry.previousExists === false ? null : entry.content },
    popFrom: 'redo',
  };
}

async function restorePreImage(
  fs: FileStore,
  storePath: string,
  entry: FileJournalEntry,
  expectedPostImage: string | null,
  expectedFingerprint: FileFingerprint | null,
): Promise<void> {
  if (entry.previousExists === false) {
    if (expectedPostImage === null) return;
    await fs.remove(storePath, expectedPostImage);
    return;
  }
  await fs.applyEdit(
    expectedPostImage === null
      ? { kind: 'create', path: storePath, content: entry.content }
      : { kind: 'overwrite', path: storePath, content: entry.content },
    { expectedFingerprint },
  );
}

/**
 * Journal entries from older sessions carry absolute paths, and the path jail
 * rejects absolute requests. An absolute path that canonicalizes inside the
 * store root is expressed relatively so the jailed mutation path accepts it;
 * one outside the root is passed through and rejected by the jail, which is
 * the outcome it deserves.
 *
 * Canonicalization matters on real platforms: stored paths may carry a
 * `\\?\` device prefix, 8.3 short names, or symlinked temp components
 * (macOS `/tmp` → `/private/tmp`, Windows runner temp aliases), any of
 * which made the old lexical-only relativization spuriously escape the
 * root and refuse legitimate restores (L6). The entry path is realpathed
 * (or its parent is, for deleted files) and both sides are compared with
 * device prefixes stripped.
 */
async function toStorePath(entryPath: string, fs: FileStore): Promise<string> {
  if (!path.isAbsolute(entryPath)) return entryPath;
  const abs = path.resolve(stripDevicePrefix(entryPath));
  let canonical = abs;
  try {
    canonical = await fsp.realpath(abs);
  } catch {
    try {
      canonical = path.join(await fsp.realpath(path.dirname(abs)), path.basename(abs));
    } catch {
      canonical = abs;
    }
  }
  const rel = path.relative(stripDevicePrefix(fs.root), stripDevicePrefix(canonical));
  if (rel === '' || isEscapeRel(rel)) return entryPath;
  return rel.split(path.sep).join('/');
}

function stripDevicePrefix(p: string): string {
  if (p.startsWith('\\\\?\\UNC\\')) return `\\\\${p.slice(8)}`;
  if (p.startsWith('\\\\?\\')) return p.slice(4);
  return p;
}

function isEscapeRel(rel: string): boolean {
  return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
}

type ConflictCheck =
  | { ok: true; fingerprint: FileFingerprint | null }
  | { ok: false; reason: string };

/**
 * The conflict gate: `expected` is what the journal says the file holds at
 * this point in its history. Any divergence — including the file vanishing
 * or becoming unreadable — is a conflict, reported rather than overwritten.
 * Read errors other than absence fail closed with the real reason instead
 * of being conflated with "absent" (which previously let a jail-rejected
 * read masquerade as the recorded absence).
 */
async function checkConflict(
  fs: FileStore,
  entryPath: string,
  expected: string | null,
): Promise<ConflictCheck> {
  let current: { content: string; fingerprint: FileFingerprint } | null = null;
  try {
    const observed = await fs.readWithStat(entryPath);
    current = { content: observed.content, fingerprint: observed.stat };
  } catch (error) {
    if (isMissingPath(error)) {
      current = null;
    } else {
      return {
        ok: false,
        reason: `refusing to restore ${entryPath}: current state cannot be verified (${error instanceof Error ? error.message : String(error)})`,
      };
    }
  }
  if (expected === null) {
    return current === null
      ? { ok: true, fingerprint: null }
      : {
          ok: false,
          reason: `refusing to restore ${entryPath}: the file exists, but the recorded state says it should be absent`,
        };
  }
  if (current === null || current.content !== expected) {
    return {
      ok: false,
      reason: `refusing to restore ${entryPath}: the file changed after this snapshot was recorded (a later edit or an external change)`,
    };
  }
  return { ok: true, fingerprint: current.fingerprint };
}

function isMissingPath(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}

/**
 * The inverse entry, so a restore is itself restorable: redoing an undo
 * restores the mutation's post-image, and undoing that redo returns to the
 * pre-image. `recordedAt` is the restore's own time; `seq` is inherited from
 * the entry being inverted so the pair reads as one history. The path is
 * the normalized store-relative form, so legacy absolute entries do not
 * stay absolute (and re-canonicalize differently) across undo/redo cycles.
 */
function inverseOf(entry: FileJournalEntry, storePath: string): FileJournalEntry {
  const postImageExists = entry.nextExists !== false;
  const previousImageExists = entry.previousExists !== false;
  return {
    seq: entry.seq,
    path: storePath,
    content: entry.nextContent ?? '',
    previousExists: postImageExists,
    ...(previousImageExists ? { nextContent: entry.content } : {}),
    nextExists: previousImageExists,
    recordedAt: Date.now(),
  };
}

export async function buildUndoStackFromSession(
  store: SessionStore,
  sessionId: string,
  limit = 50,
): Promise<FileJournalEntry[]> {
  const rec = await store.load(sessionId);
  if (!rec) return [];
  return rec.fileJournal.slice(-limit);
}
