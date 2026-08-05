import { describe, expect, it } from 'vitest';
import { applyEdit, countOccurrences } from '../src/edit.js';

describe('countOccurrences', () => {
  it('returns 0 for empty needle', () => {
    expect(countOccurrences('abc', '')).toBe(0);
  });

  it('returns 0 when needle is not present', () => {
    expect(countOccurrences('hello world', 'xyz')).toBe(0);
  });

  it('counts a single match', () => {
    expect(countOccurrences('hello world', 'world')).toBe(1);
  });

  it('counts multiple non-overlapping matches', () => {
    expect(countOccurrences('aaa', 'a')).toBe(3);
  });

  it('does not double-count overlapping matches', () => {
    expect(countOccurrences('aaaa', 'aa')).toBe(2);
  });

  it('handles multi-line matches', () => {
    expect(countOccurrences('a\nb\na\nb', 'a\nb')).toBe(2);
  });

  it('handles unicode matches', () => {
    expect(countOccurrences('héllo wörld', 'wörld')).toBe(1);
  });
});

describe('applyEdit — create', () => {
  it('creates when file does not exist', () => {
    const r = applyEdit('', { kind: 'create', path: 'a.txt', content: 'new' }, false);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.newContent).toBe('new');
      expect(r.occurrences).toBe(1);
    }
  });

  it('rejects when file exists', () => {
    const r = applyEdit('existing', { kind: 'create', path: 'a.txt', content: 'new' }, true);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toBe('file_exists');
      expect(r.details).toContain('a.txt');
    }
  });
});

describe('applyEdit — overwrite', () => {
  it('replaces file content entirely', () => {
    const r = applyEdit('old stuff', { kind: 'overwrite', path: 'a.txt', content: 'new' }, true);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.newContent).toBe('new');
  });
});

describe('applyEdit — replace', () => {
  it('replaces a single match', () => {
    const original = 'const x = 1;\nconst y = 2;';
    const r = applyEdit(
      original,
      { kind: 'replace', path: 'a.ts', old: 'const y = 2;', new: 'const y = 99;' },
      true,
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.newContent).toBe('const x = 1;\nconst y = 99;');
      expect(r.occurrences).toBe(1);
    }
  });

  it('replaces all matches when replace_all is true', () => {
    const r = applyEdit(
      'foo bar foo',
      { kind: 'replace', path: 'a.txt', old: 'foo', new: 'baz', replace_all: true },
      true,
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.newContent).toBe('baz bar baz');
      expect(r.occurrences).toBe(2);
    }
  });

  it('returns not_found when old text is absent', () => {
    const r = applyEdit(
      'hello world',
      { kind: 'replace', path: 'a.txt', old: 'goodbye', new: 'hi' },
      true,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toBe('not_found');
      expect(r.details).toContain('a.txt');
    }
  });

  it('returns ambiguous when multiple matches and not replace_all', () => {
    const r = applyEdit(
      'foo foo foo',
      { kind: 'replace', path: 'a.txt', old: 'foo', new: 'bar' },
      true,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toBe('ambiguous');
      expect(r.details).toContain('3');
    }
  });

  it('handles multi-line replacements', () => {
    const original = 'function a() {\n  return 1;\n}';
    const newFn = 'function a() {\n  return 42;\n}';
    const r = applyEdit(
      original,
      { kind: 'replace', path: 'a.ts', old: original, new: newFn },
      true,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.newContent).toBe(newFn);
  });

  it('handles empty replacement (deletion)', () => {
    const r = applyEdit(
      'foo bar baz',
      { kind: 'replace', path: 'a.txt', old: ' bar', new: '' },
      true,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.newContent).toBe('foo baz');
  });

  it('handles empty old (no-op safety)', () => {
    const r = applyEdit('hello', { kind: 'replace', path: 'a.txt', old: '', new: 'X' }, true);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('not_found');
  });

  it('is a no-op when old and new are equal and match once', () => {
    const r = applyEdit('foo', { kind: 'replace', path: 'a.txt', old: 'foo', new: 'foo' }, true);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.newContent).toBe('foo');
  });

  it('preserves CRLF line endings', () => {
    const original = 'line1\r\nline2\r\nline3\r\n';
    const r = applyEdit(
      original,
      { kind: 'replace', path: 'a.txt', old: 'line2\r\n', new: 'replaced\r\n' },
      true,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.newContent).toBe('line1\r\nreplaced\r\nline3\r\n');
  });

  it('does not convert LF to CRLF or vice versa', () => {
    const original = 'a\nb\nc\n';
    const r = applyEdit(original, { kind: 'replace', path: 'a.txt', old: 'b', new: 'B' }, true);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.newContent).toBe('a\nB\nc\n');
  });

  it('handles unicode replacements', () => {
    const r = applyEdit(
      'héllo wörld',
      { kind: 'replace', path: 'a.txt', old: 'wörld', new: 'WÖRLD' },
      true,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.newContent).toBe('héllo WÖRLD');
  });

  it('handles BOM correctly (preserves it)', () => {
    const original = '\uFEFFhello world';
    const r = applyEdit(
      original,
      { kind: 'replace', path: 'a.txt', old: 'world', new: 'there' },
      true,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.newContent).toBe('\uFEFFhello there');
  });

  it('replace_all with zero matches returns not_found', () => {
    const r = applyEdit(
      'abc',
      { kind: 'replace', path: 'a.txt', old: 'z', new: '!', replace_all: true },
      true,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('not_found');
  });
});
