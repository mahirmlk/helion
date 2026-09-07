import { describe, expect, it } from 'vitest';
import { NO_NEWLINE_MARKER, computeUnifiedDiff, splitLines } from '../src/render/diff.js';

describe('splitLines', () => {
  it('returns empty for empty input', () => {
    expect(splitLines('')).toEqual([]);
  });
  it('splits on newlines', () => {
    expect(splitLines('a\nb\nc')).toEqual(['a', 'b', 'c']);
  });
  it('keeps the trailing empty artifact for a trailing newline', () => {
    expect(splitLines('a\n')).toEqual(['a', '']);
  });
});

describe('computeUnifiedDiff', () => {
  it('returns empty for identical empty input', () => {
    expect(computeUnifiedDiff('', '')).toEqual([]);
  });

  it('returns all context for identical input', () => {
    const out = computeUnifiedDiff('a\nb\nc', 'a\nb\nc');
    expect(out.map((l) => l.kind)).toEqual(['context', 'context', 'context']);
    expect(out.map((l) => l.text)).toEqual(['a', 'b', 'c']);
    expect(out.map((l) => l.oldLine)).toEqual([1, 2, 3]);
    expect(out.map((l) => l.newLine)).toEqual([1, 2, 3]);
  });

  it('classifies del, add and context in order', () => {
    const out = computeUnifiedDiff('a\nb\nc', 'a\nB\nc');
    expect(out.map((l) => `${l.kind}:${l.text}`)).toEqual([
      'context:a',
      'del:b',
      'add:B',
      'context:c',
    ]);
    expect(out[1]).toMatchObject({ oldLine: 2 });
    expect(out[2]).toMatchObject({ newLine: 2 });
  });

  it('emits pure dels and adds with correct line numbers', () => {
    const out = computeUnifiedDiff('x\ny', 'p\nq\nr');
    expect(out.map((l) => `${l.kind}:${l.text}`)).toEqual([
      'del:x',
      'del:y',
      'add:p',
      'add:q',
      'add:r',
    ]);
    expect(out.map((l) => l.oldLine)).toEqual([1, 2, undefined, undefined, undefined]);
    expect(out.map((l) => l.newLine)).toEqual([undefined, undefined, 1, 2, 3]);
  });

  it('does not show a phantom empty line for trailing-newline asymmetry', () => {
    const out = computeUnifiedDiff('a', 'a\n');
    expect(out.map((l) => `${l.kind}:${l.text}`)).toEqual([
      'context:a',
      `context:${NO_NEWLINE_MARKER}`,
    ]);
    // The marker line carries no line numbers.
    expect(out[1]!.oldLine).toBeUndefined();
    expect(out[1]!.newLine).toBeUndefined();
  });

  it('marks the symmetric case (only one side has the trailing newline)', () => {
    expect(computeUnifiedDiff('a\nb\n', 'a\nb')).toEqual([
      { kind: 'context', text: 'a', oldLine: 1, newLine: 1 },
      { kind: 'context', text: 'b', oldLine: 2, newLine: 2 },
      { kind: 'context', text: NO_NEWLINE_MARKER },
    ]);
    expect(computeUnifiedDiff('a\nb\n', 'a\nb\n')).toEqual([
      { kind: 'context', text: 'a', oldLine: 1, newLine: 1 },
      { kind: 'context', text: 'b', oldLine: 2, newLine: 2 },
    ]);
  });

  it('keeps numbering consistent when both files end in a newline', () => {
    const out = computeUnifiedDiff('one\ntwo\nthree\n', 'one\ntwo\nTHREE\n');
    const numbered = out.filter((l) => l.kind !== 'context' || l.text !== NO_NEWLINE_MARKER);
    expect(numbered.filter((l) => l.kind === 'context').map((l) => l.oldLine)).toEqual([1, 2]);
    expect(out.find((l) => l.kind === 'del')).toMatchObject({ oldLine: 3, text: 'three' });
    expect(out.find((l) => l.kind === 'add')).toMatchObject({ newLine: 3, text: 'THREE' });
  });

  it('bails out to a del+add fallback when the DP table would be too large', () => {
    const oldLines = Array.from({ length: 2100 }, (_, i) => `old ${i}`).join('\n');
    const newLines = Array.from({ length: 2100 }, (_, i) => `new ${i}`).join('\n');
    const out = computeUnifiedDiff(oldLines, newLines);
    const dels = out.filter((l) => l.kind === 'del');
    const adds = out.filter((l) => l.kind === 'add');
    expect(dels.length).toBe(2100);
    expect(adds.length).toBe(2100);
    // One contiguous del block then one contiguous add block.
    const kinds = out.map((l) => l.kind);
    expect(kinds).toEqual([
      ...kinds.filter((k) => k === 'del'),
      ...kinds.filter((k) => k === 'add'),
    ]);
    expect(out[0]).toMatchObject({ kind: 'del', oldLine: 1, text: 'old 0' });
    expect(out[2100]).toMatchObject({ kind: 'add', newLine: 1, text: 'new 0' });
  });

  it('honors a custom maxCells threshold', () => {
    const before = Array.from({ length: 10 }, (_, i) => `a${i}`).join('\n');
    const after = Array.from({ length: 10 }, (_, i) => `b${i}`).join('\n');
    // 10x10 = 100 cells > 50 → bail-out.
    const out = computeUnifiedDiff(before, after, 50);
    expect(out.map((l) => l.kind)).toEqual([
      ...Array<string>(10).fill('del'),
      ...Array<string>(10).fill('add'),
    ]);
    // 100 <= 100 → normal path; cheap check that it still diffs correctly.
    const normal = computeUnifiedDiff(before, after, 100);
    expect(normal.filter((l) => l.kind === 'add').length).toBe(10);
  });
});
