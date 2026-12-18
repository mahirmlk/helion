import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileStore } from '@helion/fs';
import type { FileJournalEntry } from '@helion/sessions';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newUndoRedoState, pushUndo, redo, undo } from '../src/lib/undo-redo.js';

let tmp: string;
let fs: FileStore;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-undo-'));
  fs = await FileStore.create(tmp);
});
afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function entry(seq: number, file: string, content: string, nextContent?: string): FileJournalEntry {
  return {
    seq,
    path: file,
    content,
    ...(nextContent !== undefined ? { nextContent } : {}),
    recordedAt: Date.now(),
  };
}

describe('undo/redo', () => {
  it('restores a project-relative journal entry when the process cwd differs', async () => {
    const file = path.join(tmp, 'relative.txt');
    await fsp.writeFile(file, 'second', 'utf8');
    const state = newUndoRedoState();
    pushUndo(state, entry(1, 'relative.txt', 'first', 'second'));
    const undone = await undo(state, fs);
    expect(undone.restored?.path).toBe('relative.txt');
    expect(await fsp.readFile(file, 'utf8')).toBe('first');
    const redone = await redo(state, fs);
    expect(redone.restored?.path).toBe('relative.txt');
    expect(await fsp.readFile(file, 'utf8')).toBe('second');
  });

  it('restores a file from the undo stack', async () => {
    const file = path.join(tmp, 'a.txt');
    await fsp.writeFile(file, 'first', 'utf8');
    const state = newUndoRedoState();
    pushUndo(state, entry(1, file, 'first', 'second'));
    await fsp.writeFile(file, 'second', 'utf8');
    const result = await undo(state, fs);
    // Legacy absolute entries normalize to the store-relative path.
    expect(result.restored?.path).toBe('a.txt');
    const after = await fsp.readFile(file, 'utf8');
    expect(after).toBe('first');
  });

  it('restores a legacy absolute entry carrying a device prefix', async ({ skip }) => {
    if (process.platform !== 'win32') {
      skip('device paths are a Windows form');
      return;
    }
    const file = path.join(tmp, 'a.txt');
    await fsp.writeFile(file, 'second', 'utf8');
    const state = newUndoRedoState();
    pushUndo(state, entry(1, `\\\\?\\${file}`, 'first', 'second'));
    const result = await undo(state, fs);
    expect(result.restored?.path).toBe('a.txt');
    expect(await fsp.readFile(file, 'utf8')).toBe('first');
  });

  it('restores through a symlinked alias of the workspace root', async ({ skip }) => {
    const alias = path.join(path.dirname(tmp), `${path.basename(tmp)}-alias`);
    try {
      await fsp.symlink(tmp, alias, 'junction');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') {
        skip('link creation denied for this account');
      }
      throw error;
    }
    try {
      const aliasedFile = path.join(alias, 'a.txt');
      await fsp.writeFile(path.join(tmp, 'a.txt'), 'second', 'utf8');
      const state = newUndoRedoState();
      pushUndo(state, entry(1, aliasedFile, 'first', 'second'));
      const result = await undo(state, fs);
      expect(result.restored?.path).toBe('a.txt');
      expect(await fsp.readFile(path.join(tmp, 'a.txt'), 'utf8')).toBe('first');
    } finally {
      await fsp.rm(alias, { recursive: true, force: true });
    }
  });

  it('fails closed with the real reason when current state cannot be read', async () => {
    const file = path.join(tmp, 'a.txt');
    await fsp.mkdir(file);
    const state = newUndoRedoState();
    pushUndo(state, entry(1, 'a.txt', 'first', 'second'));
    const result = await undo(state, fs);
    expect(result.restored).toBeNull();
    expect(result.reason).toContain('cannot be verified');
    // The entry stays on the stack for a later retry.
    expect(state.undoStack).toHaveLength(1);
  });

  it('redo reapplies a change undone by undo', async () => {
    const file = path.join(tmp, 'a.txt');
    await fsp.writeFile(file, 'first', 'utf8');
    const state = newUndoRedoState();
    pushUndo(state, entry(1, file, 'first', 'second'));
    await fsp.writeFile(file, 'second', 'utf8');
    await undo(state, fs);
    const after = await fsp.readFile(file, 'utf8');
    expect(after).toBe('first');
    await redo(state, fs);
    const finalContent = await fsp.readFile(file, 'utf8');
    expect(finalContent).toBe('second');
  });

  it('undo removes a created file and redo recreates it', async () => {
    const file = path.join(tmp, 'created.txt');
    await fsp.writeFile(file, 'created content', 'utf8');
    const state = newUndoRedoState();
    pushUndo(state, {
      ...entry(1, file, '', 'created content'),
      previousExists: false,
      nextExists: true,
    });

    const undone = await undo(state, fs);
    expect(undone.restored).toEqual({ path: 'created.txt', content: null });
    await expect(fsp.access(file)).rejects.toMatchObject({ code: 'ENOENT' });

    const redone = await redo(state, fs);
    expect(redone.restored).toEqual({ path: 'created.txt', content: 'created content' });
    await expect(fsp.readFile(file, 'utf8')).resolves.toBe('created content');
  });

  it('undo recreates a deleted file and redo removes it again', async () => {
    const file = path.join(tmp, 'deleted.txt');
    const state = newUndoRedoState();
    pushUndo(state, {
      ...entry(1, file, 'original content'),
      previousExists: true,
      nextExists: false,
    });

    const undone = await undo(state, fs);
    expect(undone.restored).toEqual({ path: 'deleted.txt', content: 'original content' });
    await expect(fsp.readFile(file, 'utf8')).resolves.toBe('original content');

    const redone = await redo(state, fs);
    expect(redone.restored).toEqual({ path: 'deleted.txt', content: null });
    await expect(fsp.access(file)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('returns a reason when there is nothing to undo', async () => {
    const state = newUndoRedoState();
    const result = await undo(state, fs);
    expect(result.restored).toBeNull();
    expect(result.reason).toBeDefined();
  });

  it('refuses to restore when the file changed after the snapshot (conflict gate)', async () => {
    const file = path.join(tmp, 'c.txt');
    await fsp.writeFile(file, 'first', 'utf8');
    const state = newUndoRedoState();
    pushUndo(state, entry(1, file, 'first', 'second'));
    // The file moved on after the mutation: undoing would clobber this.
    await fsp.writeFile(file, 'changed-by-someone-else', 'utf8');
    const result = await undo(state, fs);
    expect(result.restored).toBeNull();
    expect(result.reason).toContain('refusing to restore');
    // The entry is back on the stack — the decision not to clobber is not a
    // decision to forget the history.
    expect(state.undoStack).toHaveLength(1);
    expect(await fsp.readFile(file, 'utf8')).toBe('changed-by-someone-else');
  });

  it('refuses entries that predate post-image recording', async () => {
    const file = path.join(tmp, 'legacy.txt');
    await fsp.writeFile(file, 'legacy-new', 'utf8');
    const state = newUndoRedoState();
    pushUndo(state, entry(1, file, 'legacy-old')); // no nextContent
    const result = await undo(state, fs);
    expect(result.restored).toBeNull();
    expect(result.reason).toContain('predates post-image recording');
    expect(await fsp.readFile(file, 'utf8')).toBe('legacy-new');
  });

  it('restores are journaled like any other mutation', async () => {
    const file = path.join(tmp, 'j.txt');
    await fsp.writeFile(file, 'v1', 'utf8');
    const state = newUndoRedoState();
    pushUndo(state, entry(1, file, 'v1', 'v2'));
    await fsp.writeFile(file, 'v2', 'utf8');
    const seen: Array<{
      path: string;
      prevContent: string | null;
      nextContent: string | null;
    }> = [];
    fs.setMutationJournal({
      recordPreImage: async (record) => {
        seen.push(record);
      },
    });
    await undo(state, fs);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.path.replace(/\\/g, '/')).toBe('j.txt');
    expect(seen[0]?.prevContent).toBe('v2');
    expect(seen[0]?.nextContent).toBe('v1');
    // The undo itself is undoable through the journal it just wrote.
    expect(state.redoStack[0]?.nextContent).toBe('v1');
  });
});
