import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { InvalidPathError, PathEscapeError, isWithin, resolveWithin } from '../src/path-jail.js';

const ROOT = process.platform === 'win32' ? 'C:\\projects\\myapp' : '/projects/myapp';

describe('resolveWithin', () => {
  it('resolves a relative path within root', () => {
    const r = resolveWithin('src/index.ts', ROOT);
    expect(r).toBe(path.resolve(ROOT, 'src/index.ts'));
  });

  it('rejects absolute paths by default', () => {
    const abs = process.platform === 'win32' ? 'D:\\evil\\file' : '/etc/passwd';
    expect(() => resolveWithin(abs, ROOT)).toThrow(PathEscapeError);
  });

  it('allows absolute paths within root when allowAbsolute is true', () => {
    const abs = path.resolve(ROOT, 'src/index.ts');
    const r = resolveWithin(abs, ROOT, { allowAbsolute: true });
    expect(r).toBe(abs);
  });

  it('rejects absolute paths that escape root even with allowAbsolute', () => {
    const abs = process.platform === 'win32' ? 'D:\\evil' : '/etc';
    expect(() => resolveWithin(abs, ROOT, { allowAbsolute: true })).toThrow(PathEscapeError);
  });

  it('rejects .. traversal', () => {
    expect(() => resolveWithin('../foo', ROOT)).toThrow(PathEscapeError);
  });

  it('rejects deep .. traversal', () => {
    expect(() => resolveWithin('a/b/../../../escape', ROOT)).toThrow(PathEscapeError);
  });

  it('allows .. that stays inside root (e.g., src/../lib)', () => {
    const r = resolveWithin('src/../lib/x.ts', ROOT);
    expect(r).toBe(path.resolve(ROOT, 'lib/x.ts'));
    expect(isWithin(r, ROOT)).toBe(true);
  });

  it('rejects empty path', () => {
    expect(() => resolveWithin('', ROOT)).toThrow(InvalidPathError);
  });

  it('rejects non-string', () => {
    expect(() => resolveWithin(undefined as unknown as string, ROOT)).toThrow(InvalidPathError);
  });

  it('normalizes redundant slashes', () => {
    const r = resolveWithin('src//index.ts', ROOT);
    expect(r).toBe(path.resolve(ROOT, 'src/index.ts'));
  });

  it('rejects Windows drive-relative paths', () => {
    expect(() => resolveWithin('C:foo', ROOT)).toThrow(PathEscapeError);
    expect(() => resolveWithin('c:..\\secret', ROOT)).toThrow(PathEscapeError);
  });

  it('allows files whose names merely start with ".."', () => {
    const r = resolveWithin('..foo', ROOT);
    expect(r).toBe(path.resolve(ROOT, '..foo'));
    expect(isWithin(r, ROOT)).toBe(true);
  });
});

describe('isWithin', () => {
  it('returns true for the root itself', () => {
    expect(isWithin(ROOT, ROOT)).toBe(true);
  });

  it('returns true for a child', () => {
    expect(isWithin(path.join(ROOT, 'src'), ROOT)).toBe(true);
  });

  it('returns false for a sibling', () => {
    const sibling = process.platform === 'win32' ? 'C:\\projects\\other' : '/projects/other';
    expect(isWithin(sibling, ROOT)).toBe(false);
  });

  it('returns false for a parent', () => {
    const parent = process.platform === 'win32' ? 'C:\\projects' : '/projects';
    expect(isWithin(parent, ROOT)).toBe(false);
  });
});
