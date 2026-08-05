// Dependency-free recursive directory walker for index building.
//
// Skips well-known build/vendor directories and honors simple glob filters
// (`*.ts`, `**/*.test.ts`, `src/**`). Kept deliberately small — the only job is
// to enumerate the files a retrieval index should ingest.

import { type Dirent, promises as fsp } from 'node:fs';
import path from 'node:path';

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

export type WalkOptions = {
  excludeDirs?: string[];
  includeGlobs?: string[];
  maxFiles?: number;
};

export async function walkFiles(root: string, options: WalkOptions = {}): Promise<string[]> {
  const ignored = new Set([...DEFAULT_IGNORED_DIRS, ...(options.excludeDirs ?? [])]);
  const maxFiles = options.maxFiles ?? Number.POSITIVE_INFINITY;
  const include = options.includeGlobs ?? [];
  const patterns = include.map(globToRegExp);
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
      if (entry.isDirectory()) {
        if (ignored.has(entry.name)) continue;
        await walk(full);
      } else if (entry.isFile()) {
        if (patterns.length > 0 && !patterns.some((re) => re.test(full.replaceAll('\\', '/')))) {
          continue;
        }
        files.push(full);
      }
    }
  }

  await walk(root);
  return files;
}

function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') {
      i += 1;
      re += '.*';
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
