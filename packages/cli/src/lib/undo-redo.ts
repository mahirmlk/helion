import { promises as fsp } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import type { FileJournalEntry, SessionStore } from '@helion/sessions';

export type UndoResult = {
  restored: { path: string; content: string } | null;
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

export async function undo(state: UndoRedoState, cwd: string = process.cwd()): Promise<UndoResult> {
  const entry = state.undoStack.pop();
  if (!entry) return { restored: null, reason: 'nothing to undo' };
  const absPath = path.isAbsolute(entry.path) ? entry.path : path.join(cwd, entry.path);
  const existing = await fsp.readFile(absPath, 'utf8').catch(() => null);
  if (existing !== null) {
    const inverse: FileJournalEntry = {
      seq: entry.seq,
      path: entry.path,
      content: existing,
      recordedAt: Date.now(),
    };
    state.redoStack.push(inverse);
  }
  await fsp.mkdir(path.dirname(absPath), { recursive: true });
  await fsp.writeFile(absPath, entry.content, 'utf8');
  return { restored: { path: absPath, content: entry.content }, popFrom: 'undo' };
}

export async function redo(state: UndoRedoState, cwd: string = process.cwd()): Promise<UndoResult> {
  const entry = state.redoStack.pop();
  if (!entry) return { restored: null, reason: 'nothing to redo' };
  const absPath = path.isAbsolute(entry.path) ? entry.path : path.join(cwd, entry.path);
  const existing = await fsp.readFile(absPath, 'utf8').catch(() => null);
  if (existing !== null) {
    const inverse: FileJournalEntry = {
      seq: entry.seq,
      path: entry.path,
      content: existing,
      recordedAt: Date.now(),
    };
    state.undoStack.push(inverse);
  }
  await fsp.mkdir(path.dirname(absPath), { recursive: true });
  await fsp.writeFile(absPath, entry.content, 'utf8');
  return { restored: { path: absPath, content: entry.content }, popFrom: 'redo' };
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

void fsp;
