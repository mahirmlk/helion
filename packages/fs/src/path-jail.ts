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

  const joined = isAbsolute ? path.resolve(requested) : path.resolve(rootAbs, requested);

  const normalized = path.normalize(joined);
  const rel = path.relative(rootReal, normalized);

  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    return normalized;
  }

  const segments = rel.split(path.sep);
  if (segments[0] === '..' || path.isAbsolute(rel)) {
    throw new PathEscapeError(requested, rootReal);
  }

  return normalized;
}

export function isWithin(child: string, parent: string): boolean {
  const parentAbs = path.resolve(parent);
  const childAbs = path.resolve(child);
  const rel = path.relative(parentAbs, childAbs);
  if (rel === '') return true;
  if (rel.startsWith('..')) return false;
  if (path.isAbsolute(rel)) return false;
  return true;
}

export function normalizeRelative(rel: string): string {
  return rel.split(path.sep).join('/');
}
