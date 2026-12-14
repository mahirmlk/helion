import { promises as fsp } from 'node:fs';
import path from 'node:path';

export type ResolveOptions = {
  allowAbsolute?: boolean;
  followSymlinks?: boolean;
};

export class PathEscapeError extends Error {
  constructor(
    public readonly requested: string,
    public readonly root: string,
  ) {
    super(`Path escapes project root: "${requested}" is outside "${root}"`);
    this.name = 'PathEscapeError';
  }
}

export class InvalidPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidPathError';
  }
}

/**
 * True when a `path.relative` result escapes its base: exactly `..`, a `..`
 * segment, or an absolute path. A bare `startsWith('..')` is wrong — it
 * rejects legitimate names like `..foo` whose relative form also starts
 * with two dots but never leaves the root.
 */
function isEscapeRel(rel: string): boolean {
  return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
}

export function resolveWithin(requested: string, root: string, opts: ResolveOptions = {}): string {
  if (typeof requested !== 'string') {
    throw new InvalidPathError('path must be a string');
  }
  if (requested.length === 0) {
    throw new InvalidPathError('path must not be empty');
  }

  const rootAbs = path.resolve(root);
  const rootReal = path.resolve(rootAbs);

  const isAbsolute = path.isAbsolute(requested);
  if (isAbsolute && !opts.allowAbsolute) {
    throw new PathEscapeError(requested, rootReal);
  }

  // Windows drive-relative paths (C:foo) are neither absolute nor rooted —
  // reject outright instead of resolving them against the project root.
  if (/^[A-Za-z]:[^\\/]/.test(requested)) {
    throw new PathEscapeError(requested, rootReal);
  }

  const joined = isAbsolute ? path.resolve(requested) : path.resolve(rootAbs, requested);

  const normalized = path.normalize(joined);
  const rel = path.relative(rootReal, normalized);

  // Match '..' as a full path segment — a file literally named '..foo'
  // must not be treated as a traversal.
  if (rel === '' || !isEscapeRel(rel)) {
    return normalized;
  }

  throw new PathEscapeError(requested, rootReal);
}

/**
 * Lexically resolves `requested` and then verifies the real (symlink-resolved)
 * path stays inside the real root. When `followSymlinks` is not explicitly
 * enabled, any existing symlink in the resolved chain is rejected outright —
 * the lexical jail alone is not a containment boundary once a link points
 * outside the project root.
 */
export async function resolveReal(
  requested: string,
  root: string,
  opts: ResolveOptions = {},
): Promise<string> {
  const abs = resolveWithin(requested, root, opts);
  const rootAbs = path.resolve(root);
  const rootReal = await fsp.realpath(rootAbs);

  if (opts.followSymlinks !== true) {
    const rel = path.relative(rootAbs, abs);
    let probe = rootAbs;
    for (const seg of rel.split(path.sep)) {
      if (seg === '' || seg === '.') continue;
      probe = path.join(probe, seg);
      let stats: import('node:fs').Stats;
      try {
        stats = await fsp.lstat(probe);
      } catch (error) {
        if (isMissingPath(error)) break;
        throw error;
      }
      if (stats.isSymbolicLink()) {
        throw new PathEscapeError(requested, rootAbs);
      }
    }
  }

  const ancestor = await deepestExistingAncestor(abs, rootAbs);
  const ancestorReal = await fsp.realpath(ancestor);
  if (!isWithin(ancestorReal, rootReal)) {
    throw new PathEscapeError(requested, rootAbs);
  }
  try {
    const target = await fsp.stat(abs);
    if (target.isFile() && target.nlink > 1) {
      throw new PathEscapeError(requested, rootAbs);
    }
  } catch (error) {
    if (!isMissingPath(error)) throw error;
  }
  return abs;
}

/** Deepest existing ancestor of `abs`, never walking above `root`. */
async function deepestExistingAncestor(abs: string, root: string): Promise<string> {
  let current = abs;
  while (true) {
    try {
      await fsp.access(current);
      return current;
    } catch (error) {
      if (!isMissingPath(error)) throw error;
      if (current === root) return current;
      const parent = path.dirname(current);
      if (parent === current) return current;
      current = parent;
    }
  }
}

function isMissingPath(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

export function isWithin(child: string, parent: string): boolean {
  const parentAbs = path.resolve(parent);
  const childAbs = path.resolve(child);
  const rel = path.relative(parentAbs, childAbs);
  if (rel === '') return true;
  if (rel === '..' || rel.startsWith(`..${path.sep}`)) return false;
  if (path.isAbsolute(rel)) return false;
  return true;
}

export function normalizeRelative(rel: string): string {
  return rel.split(path.sep).join('/');
}
