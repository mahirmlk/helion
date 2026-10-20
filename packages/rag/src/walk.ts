// Dependency-free recursive directory walker for index building.
//
// Skips well-known build/vendor directories, honors `.gitignore`, and never
// indexes files that conventionally hold secrets. Kept deliberately small —
// the only job is to enumerate the files a retrieval index should ingest.

import { type Dirent, promises as fsp } from 'node:fs';
import path from 'node:path';
import { isSensitivePath } from '@helion/security';

const DEFAULT_IGNORED_DIRS = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'dist',
  'build',
  'out',
  '.next',
  '.cache',
  'coverage',
  'target',
  'vendor',
  '.turbo',
]);

/**
 * The default cap on the number of files an index may contain.
 *
 * Without a cap, indexing a large repository walks (and reads) everything.
 */
export const DEFAULT_MAX_FILES = 5_000;

export type WalkOptions = {
  excludeDirs?: string[];
  includeGlobs?: string[];
  maxFiles?: number;
};

export async function walkFiles(root: string, options: WalkOptions = {}): Promise<string[]> {
  const ignored = new Set([...DEFAULT_IGNORED_DIRS, ...(options.excludeDirs ?? [])]);
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const include = options.includeGlobs ?? [];
  const patterns = include.map(globToRegExp);
  const gitignore = await readGitignore(root);
  const files: string[] = [];

  async function walk(dir: string): Promise<void> {
    if (files.length >= maxFiles) return;
    let entries: Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= maxFiles) return;
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join('/');
      if (entry.isDirectory()) {
        if (ignored.has(entry.name)) continue;
        if (isGitIgnored(gitignore, rel, true)) continue;
        await walk(full);
      } else if (entry.isFile()) {
        // A file that holds a secret never enters the index: retrieval
        // snippets are shown to the model, so an indexed `.env` would hand
        // the credentials to the model.
        if (isSensitivePath(rel)) continue;
        if (isGitIgnored(gitignore, rel, false)) continue;
        if (patterns.length > 0 && !patterns.some((re) => re.test(rel))) {
          continue;
        }
        files.push(full);
      }
    }
  }

  await walk(root);
  return files;
}

/** Read the project's `.gitignore` (the root one). */
async function readGitignore(root: string): Promise<string[]> {
  try {
    const raw = await fsp.readFile(path.join(root, '.gitignore'), 'utf8');
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#') && !line.startsWith('!'));
  } catch {
    return [];
  }
}

/**
 * A small `.gitignore` matcher.
 *
 * This covers the common cases — a bare name, a directory suffix, and a
 * leading-slash path — not the full gitignore grammar. It is a safety net
 * for the index, not a git-compatible implementation.
 */
function isGitIgnored(patterns: string[], relPath: string, isDirectory: boolean): boolean {
  if (patterns.length === 0) return false;
  const base = relPath.split('/').pop() ?? relPath;
  for (const raw of patterns) {
    const anchored = raw.startsWith('/');
    const pattern = raw.replace(/^\//, '').replace(/\/$/, '');
    if (pattern.length === 0) continue;
    if (anchored) {
      if (relPath === pattern || relPath.startsWith(`${pattern}/`)) return true;
      continue;
    }
    // An unanchored pattern matches the file name at any depth, and a
    // directory pattern matches everything beneath it.
    if (base === pattern) return true;
    if (relPath.startsWith(`${pattern}/`)) return true;
    if (relPath.includes(`/${pattern}/`)) return true;
    if (isDirectory && base === pattern) return true;
  }
  return false;
}

function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') {
      i += 1;
      if (glob[i + 1] === '/') {
        // `**/` matches zero or more path segments, so `**/*.ts` matches
        // `a.ts` as well as `src/deep/a.ts`.
        i += 1;
        re += '(?:[^/\\\\]*/)*';
      } else {
        re += '.*';
      }
    } else if (c === '*') {
      re += '[^/\\\\]*';
    } else if (c === '?') {
      re += '[^/\\\\]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}
