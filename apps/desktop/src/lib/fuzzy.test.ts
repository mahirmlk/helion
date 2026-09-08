import { describe, expect, it } from 'vitest';
import { fuzzyFilter, fuzzyMatch } from './fuzzy.js';

describe('fuzzyMatch', () => {
  it('matches empty query with zero score', () => {
    expect(fuzzyMatch('anything', '')).toEqual({ score: 0, indices: [] });
  });

  it('returns null when query is not a subsequence', () => {
    expect(fuzzyMatch('settings', 'xyz')).toBeNull();
    expect(fuzzyMatch('cc', 'ca')).toBeNull();
  });

  it('matches exact substring', () => {
    const match = fuzzyMatch('Open settings', 'settings');
    expect(match).not.toBeNull();
    expect(match?.indices).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('is case-insensitive', () => {
    expect(fuzzyMatch('Command Center', 'command')).not.toBeNull();
    expect(fuzzyMatch('command center', 'COMMAND')).not.toBeNull();
  });

  it('boosts consecutive characters', () => {
    const consecutive = fuzzyMatch('settings', 'set');
    const scattered = fuzzyMatch('s e t t i n g s', 'set');
    expect(consecutive!.score).toBeGreaterThan(scattered!.score);
  });

  it('boosts boundary characters', () => {
    const boundary = fuzzyMatch('open-settings', 'set');
    const middle = fuzzyMatch('aoseqt', 'set');
    expect(boundary!.score).toBeGreaterThan(middle!.score);
  });

  it('boosts word starts', () => {
    const wordStart = fuzzyMatch('open settings', 'set');
    const glued = fuzzyMatch('opensettings', 'set');
    expect(wordStart!.score).toBeGreaterThan(glued!.score);
  });
});

describe('fuzzyFilter', () => {
  const items = ['Open settings', 'Open project', 'Toggle theme', 'New session'];

  it('returns all items for empty or blank query in original order', () => {
    expect(fuzzyFilter(items, '', (s) => s)).toEqual(items);
    expect(fuzzyFilter(items, '   ', (s) => s)).toEqual(items);
  });

  it('filters out non-matching items', () => {
    const result = fuzzyFilter(items, 'settings', (s) => s);
    expect(result).toEqual(['Open settings']);
  });

  it('ranks substring matches above scattered matches', () => {
    const result = fuzzyFilter(['settings page', 'se t', 'other settings'], 'set', (s) => s);
    expect(result[0]).toBe('settings page');
  });

  it('works with object items via getText', () => {
    const objects = [
      { id: 1, label: 'Command Center' },
      { id: 2, label: 'Global Search' },
    ];
    const result = fuzzyFilter(objects, 'cc', (o) => o.label);
    expect(result).toHaveLength(1);
    expect(result[0]?.id).toBe(1);
  });

  it('does not mutate the input array', () => {
    const input = ['b', 'a'];
    fuzzyFilter(input, '', (s) => s);
    expect(input).toEqual(['b', 'a']);
  });
});
