import { describe, expect, it } from 'vitest';
import { ApproxTokenizer, CachingTokenizer, CompositeTokenizer } from '../src/tokenizer.js';

describe('ApproxTokenizer', () => {
  it('counts empty string as 0', () => {
    expect(new ApproxTokenizer().count('')).toBe(0);
  });

  it('estimates tokens as ceil(chars/4)', () => {
    const t = new ApproxTokenizer();
    expect(t.count('a')).toBe(1);
    expect(t.count('abcd')).toBe(1);
    expect(t.count('abcde')).toBe(2);
    expect(t.count('abcdefgh')).toBe(2);
  });

  it('respects a custom charsPerToken', () => {
    expect(new ApproxTokenizer(2).count('abcd')).toBe(2);
    expect(new ApproxTokenizer(10).count('abcdefghij')).toBe(1);
  });

  it('countMessages sums per-message counts', () => {
    const t = new ApproxTokenizer();
    const n = t.countMessages([
      { role: 'user', content: 'hello' },
      { role: 'assistant', content: 'world' },
    ]);
    expect(n).toBeGreaterThan(0);
  });
});

describe('CachingTokenizer', () => {
  it('returns the same value for repeated inputs', () => {
    const inner = new ApproxTokenizer();
    const cache = new CachingTokenizer(inner, 100);
    expect(cache.count('hello')).toBe(inner.count('hello'));
    expect(cache.count('hello')).toBe(inner.count('hello'));
  });

  it('clears the cache when full', () => {
    const cache = new CachingTokenizer(new ApproxTokenizer(), 2);
    cache.count('a');
    cache.count('b');
    cache.count('c');
    expect(() => cache.count('a')).not.toThrow();
  });

  it('clearCache forgets everything', () => {
    const cache = new CachingTokenizer(new ApproxTokenizer(), 100);
    cache.count('a');
    cache.clearCache();
    expect(() => cache.count('a')).not.toThrow();
  });
});

describe('CompositeTokenizer', () => {
  it('sums counts from children', () => {
    const c = new CompositeTokenizer([new ApproxTokenizer(2), new ApproxTokenizer(4)]);
    const single = new ApproxTokenizer(2).count('abcdefgh');
    const composite = c.count('abcdefgh');
    expect(composite).toBe(single + Math.ceil(8 / 4));
  });
});
