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

describe('applyEdit — multi-tier search/replace', () => {
  it('tier 1: applies a byte-exact match with no reconciliation tag', () => {
    const r = applyEdit('  a\n  b', { kind: 'replace', path: 'a.txt', old: 'b', new: 'c' }, true);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.newContent).toBe('  a\n  c');
      expect(r.reconciledBy).toBeUndefined();
    }
  });

  it('tier 2: accepts a whitespace-mismatched search and flags it', () => {
    // File uses a single tab; search mixes space+tab and a double run. Both
    // collapse to one space, so the strings match after whitespace-normalization.
    const original = 'if (x) {\n\treturn 1;\n}\n';
    const r = applyEdit(
      original,
      { kind: 'replace', path: 'a.ts', old: '\t\treturn 1;', new: 'return 2;' },
      true,
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.reconciledBy).toBe('whitespace');
      // The file keeps its own (single-tab) indentation on the whole block.
      expect(r.newContent.startsWith('if (x) {\n\treturn 2;')).toBe(true);
    }
  });

  it('tier 2: indentation-only difference is reconciled', () => {
    const original = 'const a = {\n\tx: 1,\n};\n';
    const r = applyEdit(
      original,
      { kind: 'replace', path: 'a.ts', old: '    x: 1,', new: 'x: 999,' },
      true,
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.reconciledBy).toBeDefined();
      // Re-indents to the file's tab, not the search's spaces.
      expect(r.newContent).toContain('\tx: 999,');
    }
  });

  it('tier 3: not_found errors carry a line-numbered context window', () => {
    const original = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
    const r = applyEdit(
      original,
      { kind: 'replace', path: 'a.txt', old: 'near line 12 exact\nxxx', new: 'z' },
      true,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toBe('not_found');
      expect(r.context).toBeDefined();
      expect(r.context?.lines.length).toBeGreaterThan(0);
      // The window should include the closest row (line 12) plus neighbours.
      const joined = r.context!.lines.join('\n');
      expect(joined).toMatch(/line 1[0-4]/);
      expect(r.context!.startLine).toBe(10); // 12 - 3 = 9 (0-based) -> 1-based 10
      expect(r.context!.endLine).toBe(16); // 12 + 3 = 15 (0-based) -> 1-based 16
    }
  });

  it('tier 3: context is absent for file_exists errors', () => {
    const r = applyEdit('existing', { kind: 'create', path: 'a.txt', content: 'x' }, true);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.context).toBeUndefined();
  });

  it('replace_all refuses a fuzzy-only match (never guess)', () => {
    const original = 'a  b  a  b';
    const r = applyEdit(
      original,
      { kind: 'replace', path: 'a.txt', old: 'a\tb', new: 'x', replace_all: true },
      true,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('not_found');
  });

  it('reconciles a multi-line block with mixed indentation', () => {
    const original = 'function f() {\n        const x = 1;\n    const y = 2;\n}\n';
    const r = applyEdit(
      original,
      {
        kind: 'replace',
        path: 'a.ts',
        old: '  const x = 1;\n  const y = 2;',
        new: '  const z = 3;',
      },
      true,
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      // Original indentation of the matched block is preserved (8 + 4 spaces).
      expect(r.newContent).toBe('function f() {\n        const z = 3;\n}\n');
    }
  });
});
