import path from 'node:path';
import type { FileStore } from '@helion/fs';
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
 * instead of clobbering work the snapshot never saw.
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
  const storePath = toStorePath(entry.path, fs);
  const expectedPostImage = entry.nextExists === false ? null : entry.nextContent;
  if (expectedPostImage === undefined) {
    state.undoStack.push(entry);
    return { restored: null, reason: `cannot verify the current state of ${entry.path}` };
  }
  const conflict = await conflictReason(fs, storePath, expectedPostImage);
  if (conflict !== null) {
    state.undoStack.push(entry);
    return { restored: null, reason: conflict };
  }
  try {
    await restorePreImage(fs, storePath, entry, expectedPostImage);
  } catch (err) {
    state.undoStack.push(entry);
    return {
      restored: null,
      reason: `undo failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  state.redoStack.push(inverseOf(entry));
  return {
    restored: { path: entry.path, content: entry.previousExists === false ? null : entry.content },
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
  const storePath = toStorePath(entry.path, fs);
  const expectedPostImage = entry.nextExists === false ? null : entry.nextContent;
  if (expectedPostImage === undefined) {
    state.redoStack.push(entry);
    return { restored: null, reason: `cannot verify the current state of ${entry.path}` };
  }
  const conflict = await conflictReason(fs, storePath, expectedPostImage);
  if (conflict !== null) {
    state.redoStack.push(entry);
    return { restored: null, reason: conflict };
  }
  try {
    await restorePreImage(fs, storePath, entry, expectedPostImage);
  } catch (err) {
    state.redoStack.push(entry);
    return {
      restored: null,
      reason: `redo failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  state.undoStack.push(inverseOf(entry));
  return {
    restored: { path: entry.path, content: entry.previousExists === false ? null : entry.content },
    popFrom: 'redo',
  };
}

async function restorePreImage(
  fs: FileStore,
  storePath: string,
  entry: FileJournalEntry,
  expectedPostImage: string | null,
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
  );
}

/**
 * Journal entries from older sessions carry absolute paths, and the path jail
 * rejects absolute requests. An absolute path that resolves inside the store
 * root is expressed relatively so the jailed mutation path accepts it; one
 * outside the root is passed through and rejected by the jail, which is the
 * outcome it deserves.
 */
function toStorePath(entryPath: string, fs: FileStore): string {
  if (!path.isAbsolute(entryPath)) return entryPath;
  const abs = path.resolve(entryPath);
  const rel = path.relative(fs.root, abs);
  if (rel === '' || isEscapeRel(rel)) return entryPath;
  return rel.split(path.sep).join('/');
}

function isEscapeRel(rel: string): boolean {
  return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
}

/**
 * The conflict gate: `expected` is what the journal says the file holds at
 * this point in its history. Any divergence — including the file vanishing —
 * is a conflict, reported rather than overwritten.
 */
async function conflictReason(
  fs: FileStore,
  entryPath: string,
  expected: string | null,
): Promise<string | null> {
  let current: string | null = null;
  try {
    current = await fs.read(entryPath);
  } catch {
    current = null;
  }
  if (expected === null) {
    return current === null
      ? null
      : `refusing to restore ${entryPath}: the file exists, but the recorded state says it should be absent`;
  }
  if (current === null || current !== expected) {
    return `refusing to restore ${entryPath}: the file changed after this snapshot was recorded (a later edit or an external change)`;
  }
  return null;
}

/**
 * The inverse entry, so a restore is itself restorable: redoing an undo
 * restores the mutation's post-image, and undoing that redo returns to the
 * pre-image. `recordedAt` is the restore's own time; `seq` is inherited from
 * the entry being inverted so the pair reads as one history.
 */
function inverseOf(entry: FileJournalEntry): FileJournalEntry {
  const postImageExists = entry.nextExists !== false;
  const previousImageExists = entry.previousExists !== false;
  return {
    seq: entry.seq,
    path: entry.path,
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
