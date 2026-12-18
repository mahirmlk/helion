import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { isWithin, resolveReal } from '@helion/fs';
import { isSensitivePath } from '@helion/security';

const MAX_CONTEXT_FILE_BYTES = 512 * 1024;

export function escapeContextFileAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

export type WorkspaceContextFile =
  | { kind: 'file'; absolutePath: string; content: string }
  | {
      kind: 'error';
      reason:
        | 'outside the workspace'
        | 'sensitive file'
        | 'is a directory'
        | 'not found'
        | 'file too large';
    };

export async function readWorkspaceContextFile(
  target: string,
  cwd: string,
  maxCharacters = 64_000,
): Promise<WorkspaceContextFile> {
  let absolutePath: string;
  try {
    absolutePath = await resolveReal(target, cwd, { followSymlinks: true });
  } catch {
    return { kind: 'error', reason: 'outside the workspace' };
  }

  try {
    const [rootReal, fileReal] = await Promise.all([fsp.realpath(cwd), fsp.realpath(absolutePath)]);
    const relative = path.relative(rootReal, fileReal);
    if (
      relative.length === 0 ||
      relative === '..' ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      return { kind: 'error', reason: 'outside the workspace' };
    }
    if (isSensitivePath(target) || isSensitivePath(relative)) {
      return { kind: 'error', reason: 'sensitive file' };
    }

    const stat = await fsp.stat(fileReal);
    if (stat.isDirectory()) return { kind: 'error', reason: 'is a directory' };
    if (!stat.isFile()) return { kind: 'error', reason: 'not found' };
    if (stat.size > MAX_CONTEXT_FILE_BYTES) return { kind: 'error', reason: 'file too large' };
    const handle = await fsp.open(fileReal, 'r');
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.nlink > 1) {
        return { kind: 'error', reason: 'outside the workspace' };
      }
      const openedPath = await resolveReal(absolutePath, cwd, {
        allowAbsolute: true,
        followSymlinks: true,
      });
      const currentPath = await fsp.realpath(openedPath);
      const currentStat = await fsp.stat(openedPath);
      if (
        !isWithin(currentPath, rootReal) ||
        opened.dev !== currentStat.dev ||
        opened.ino !== currentStat.ino
      ) {
        return { kind: 'error', reason: 'outside the workspace' };
      }
      if (opened.size > MAX_CONTEXT_FILE_BYTES) return { kind: 'error', reason: 'file too large' };
      const bytes = await handle.readFile();
      const afterRead = await handle.stat();
      if (
        opened.dev !== afterRead.dev ||
        opened.ino !== afterRead.ino ||
        opened.size !== afterRead.size ||
        opened.mtimeMs !== afterRead.mtimeMs ||
        opened.ctimeMs !== afterRead.ctimeMs
      ) {
        return { kind: 'error', reason: 'not found' };
      }
      let content = bytes.toString('utf8');
      if (content.length > maxCharacters) {
        content = `${content.slice(0, maxCharacters)}\n… (truncated at ${maxCharacters} characters)`;
      }
      return { kind: 'file', absolutePath, content };
    } finally {
      await handle.close();
    }
  } catch {
    return { kind: 'error', reason: 'not found' };
  }
}
