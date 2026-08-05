import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FileJournalEntry } from '@helion/sessions';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newUndoRedoState, pushUndo, redo, undo } from '../src/lib/undo-redo.js';

let tmp: string;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-undo-'));
});
afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

describe('undo/redo', () => {
  it('restores a file from the undo stack', async () => {
    const file = path.join(tmp, 'a.txt');
    await fsp.writeFile(file, 'first', 'utf8');
    const state = newUndoRedoState();
    const entry: FileJournalEntry = {
      seq: 1,
      path: file,
      content: 'first',
      recordedAt: Date.now(),
    };
    pushUndo(state, entry);
    await fsp.writeFile(file, 'second', 'utf8');
    const result = await undo(state, tmp);
    expect(result.restored?.path).toBe(file);
    const after = await fsp.readFile(file, 'utf8');
    expect(after).toBe('first');
  });

  it('redo reapplies a change undone by undo', async () => {
    const file = path.join(tmp, 'a.txt');
    await fsp.writeFile(file, 'first', 'utf8');
    const state = newUndoRedoState();
    pushUndo(state, { seq: 1, path: file, content: 'first', recordedAt: 0 });
    await fsp.writeFile(file, 'second', 'utf8');
    await undo(state, tmp);
    const after = await fsp.readFile(file, 'utf8');
    expect(after).toBe('first');
    await redo(state, tmp);
    const finalContent = await fsp.readFile(file, 'utf8');
    expect(finalContent).toBe('second');
  });

  it('returns a reason when there is nothing to undo', async () => {
    const state = newUndoRedoState();
    const result = await undo(state, tmp);
    expect(result.restored).toBeNull();
    expect(result.reason).toBeDefined();
  });
});
