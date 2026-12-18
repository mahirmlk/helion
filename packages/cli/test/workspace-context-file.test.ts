import { promises as fsp } from 'node:fs';
import { link, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  escapeContextFileAttribute,
  readWorkspaceContextFile,
} from '../src/lib/workspace-context-file.js';

describe('readWorkspaceContextFile', () => {
  let dir = '';

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'helion-context-file-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('reads ordinary in-workspace files', async () => {
    await writeFile(path.join(dir, 'notes.txt'), 'context is safe', 'utf8');
    await expect(readWorkspaceContextFile('notes.txt', dir)).resolves.toMatchObject({
      kind: 'file',
      content: 'context is safe',
    });
  });

  it('escapes file paths inserted into context markup', () => {
    expect(escapeContextFileAttribute('notes&"<.txt')).toBe('notes&amp;&quot;&lt;.txt');
  });

  it('rejects sensitive files even when the filename differs only by case', async () => {
    await writeFile(path.join(dir, '.ENV.LOCAL'), 'DO_NOT_ATTACH', 'utf8');
    await expect(readWorkspaceContextFile('.ENV.LOCAL', dir)).resolves.toEqual({
      kind: 'error',
      reason: 'sensitive file',
    });
  });

  it('rejects a harmless-looking symlink that targets a sensitive file', async ({ skip }) => {
    const secret = path.join(dir, '.env');
    const alias = path.join(dir, 'notes.txt');
    await writeFile(secret, 'DO_NOT_ATTACH', 'utf8');
    try {
      await symlink(secret, alias);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') {
        skip('the current Windows account cannot create file symlinks');
      }
      throw error;
    }
    await expect(readWorkspaceContextFile('notes.txt', dir)).resolves.toEqual({
      kind: 'error',
      reason: 'sensitive file',
    });
  });

  it('rejects paths outside the workspace', async () => {
    const outside = await mkdtemp(path.join(tmpdir(), 'helion-context-outside-'));
    try {
      await writeFile(path.join(outside, 'notes.txt'), 'outside', 'utf8');
      const outsidePath = path.join(outside, 'notes.txt');
      await expect(readWorkspaceContextFile(outsidePath, dir)).resolves.toEqual({
        kind: 'error',
        reason: 'outside the workspace',
      });
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('rejects a hard link to a file outside the workspace', async () => {
    const outside = await mkdtemp(path.join(tmpdir(), 'helion-context-hardlink-'));
    try {
      const secret = path.join(outside, 'secret.txt');
      await writeFile(secret, 'OUTSIDE_SECRET', 'utf8');
      await link(secret, path.join(dir, 'notes.txt'));
      await expect(readWorkspaceContextFile('notes.txt', dir)).resolves.toEqual({
        kind: 'error',
        reason: 'outside the workspace',
      });
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('rejects a path replaced with a hard link between validation and open', async () => {
    const outside = await mkdtemp(path.join(tmpdir(), 'helion-context-race-'));
    const secret = path.join(outside, 'secret.txt');
    const target = path.join(dir, 'notes.txt');
    await writeFile(secret, 'OUTSIDE_SECRET', 'utf8');
    await writeFile(target, 'safe initial content', 'utf8');
    const originalOpen = fsp.open.bind(fsp);
    let replaced = false;
    const openSpy = vi.spyOn(fsp, 'open').mockImplementation(async (file, flags) => {
      if (!replaced) {
        replaced = true;
        await fsp.unlink(target);
        await link(secret, target);
      }
      return originalOpen(file, flags);
    });
    try {
      const result = await readWorkspaceContextFile('notes.txt', dir);
      expect(result).toMatchObject({ kind: 'error' });
      expect(replaced).toBe(true);
    } finally {
      openSpy.mockRestore();
      await rm(outside, { recursive: true, force: true });
    }
  });
});
