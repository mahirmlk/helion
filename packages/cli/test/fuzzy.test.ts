import { describe, expect, it } from 'vitest';
import { fuzzyMatch, rankResults } from '../src/search/fuzzy.js';

describe('fuzzyMatch', () => {
  it('exact substring match returns score 0', () => {
    const r = fuzzyMatch('mod', 'model');
    expect(r.match).toBe(true);
    expect(r.score).toBe(0);
    expect(r.indices).toEqual([0, 1, 2]);
  });

  it('prefix match returns score 0 (exact substring)', () => {
    const r = fuzzyMatch('mod', 'model-switch');
    expect(r.match).toBe(true);
    expect(r.score).toBe(0);
  });

  it('fuzzy subsequence match returns score >= 2', () => {
    const r = fuzzyMatch('ml', 'model');
    expect(r.match).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(2);
    expect(r.indices.length).toBe(2);
  });

  it('no match returns false', () => {
    const r = fuzzyMatch('xyz', 'model');
    expect(r.match).toBe(false);
    expect(r.score).toBe(Number.POSITIVE_INFINITY);
  });

  it('empty query matches everything', () => {
    const r = fuzzyMatch('', 'anything');
    expect(r.match).toBe(true);
    expect(r.score).toBe(0);
  });

  it('case insensitive', () => {
    const r = fuzzyMatch('MOD', 'model');
    expect(r.match).toBe(true);
    expect(r.score).toBe(0);
  });
});

describe('rankResults', () => {
  it('sorts by score ascending', () => {
    const results = [
      { id: 'a', type: 'command' as const, label: 'a', detail: '', score: 5, action: () => {} },
      { id: 'b', type: 'command' as const, label: 'b', detail: '', score: 1, action: () => {} },
      { id: 'c', type: 'command' as const, label: 'c', detail: '', score: 3, action: () => {} },
    ];
    const ranked = rankResults(results);
    expect(ranked.map((r) => r.id)).toEqual(['b', 'c', 'a']);
  });

  it('filters out non-matches', () => {
    const results = [
      {
        id: 'a',
        type: 'command' as const,
        label: 'a',
        detail: '',
        score: Number.POSITIVE_INFINITY,
        action: () => {},
      },
      { id: 'b', type: 'command' as const, label: 'b', detail: '', score: 1, action: () => {} },
    ];
    const ranked = rankResults(results);
    expect(ranked.length).toBe(1);
    expect(ranked[0]!.id).toBe('b');
  });
});
