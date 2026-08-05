import { describe, expect, it } from 'vitest';
import {
  BpeTokenizer,
  CachedTokenizer,
  UnicodeTokenizer,
  countMessageTokens,
  countMessages,
  createTokenizer,
  wouldExceedMaxTokens,
} from '../src/index.js';

describe('UnicodeTokenizer', () => {
  it('counts ASCII at roughly 4 chars per token', () => {
    const t = new UnicodeTokenizer();
    expect(t.count('')).toBe(0);
    expect(t.count('hello world')).toBeGreaterThan(0);
    expect(t.count('abcd')).toBe(1);
    expect(t.count('abcdefgh')).toBe(2);
  });

  it('never returns zero for non-empty text', () => {
    const t = new UnicodeTokenizer();
    expect(t.count('a')).toBe(1);
  });

  it('treats CJK characters as roughly one token each', () => {
    const t = new UnicodeTokenizer();
    const cjk = '汉字测试';
    const ascii = 'abcd';
    // 4 CJK chars should cost far more than 4 ASCII chars.
    expect(t.count(cjk)).toBeGreaterThan(t.count(ascii));
  });

  it('handles emoji surrogate pairs', () => {
    const t = new UnicodeTokenizer();
    const emoji = '🚀🚀';
    expect(t.count(emoji)).toBe(2);
  });

  it('honors the requested encoding', () => {
    const t = new UnicodeTokenizer('cl100k');
    expect(t.encoding()).toBe('cl100k');
  });

  it('applies a safety margin in countWithMargin', () => {
    const t = new UnicodeTokenizer();
    const plain = t.count('hello world');
    const withMargin = t.countWithMargin('hello world', 0.1);
    expect(withMargin).toBeGreaterThan(plain);
  });
});

describe('BpeTokenizer', () => {
  it('counts with the real cl100k BPE vocabulary', () => {
    const t = new BpeTokenizer('cl100k');
    expect(t.encoding()).toBe('cl100k');
    expect(t.count('')).toBe(0);
    // Known tiktoken/cl100k count for this sentence.
    expect(t.count('Hello, world! This is a test.')).toBe(9);
  });

  it('supports o200k encoding', () => {
    const t = new BpeTokenizer('o200k');
    expect(t.encoding()).toBe('o200k');
    expect(t.count('Hello, world! This is a test.')).toBe(9);
  });

  it('counts tokens rather than characters', () => {
    const code = 'export function getURLValue(x: number): string { return String(x); }';
    const bpe = new BpeTokenizer('cl100k').count(code);
    expect(bpe).toBeGreaterThan(0);
    expect(bpe).toBeLessThan(code.length);
  });

  it('applies the safety margin', () => {
    const t = new BpeTokenizer('cl100k');
    expect(t.countWithMargin('Hello, world!', 0.1)).toBeGreaterThan(t.count('Hello, world!'));
  });
});

describe('createTokenizer', () => {
  it('returns a BpeTokenizer for cl100k/o200k', () => {
    expect(createTokenizer('cl100k')).toBeInstanceOf(BpeTokenizer);
    expect(createTokenizer('o200k')).toBeInstanceOf(BpeTokenizer);
  });

  it('returns the fast Unicode fallback for heuristic', () => {
    expect(createTokenizer('heuristic')).toBeInstanceOf(UnicodeTokenizer);
  });
});

describe('CachedTokenizer', () => {
  it('delegates to the inner tokenizer', () => {
    const inner = new UnicodeTokenizer();
    const cached = new CachedTokenizer(inner);
    expect(cached.count('hello world')).toBe(inner.count('hello world'));
  });

  it('returns cached results for repeated strings', () => {
    let calls = 0;
    const inner = new UnicodeTokenizer();
    const spy = {
      count: (text: string) => {
        calls += 1;
        return inner.count(text);
      },
      countWithMargin: (text: string, marginRatio?: number) =>
        Math.ceil(inner.count(text) * (1 + (marginRatio ?? 0.05))),
      encoding: () => inner.encoding(),
    };
    const cached = new CachedTokenizer(spy);
    cached.count('repeat');
    cached.count('repeat');
    expect(calls).toBe(1);
  });

  it('clears the cache on request', () => {
    const inner = new UnicodeTokenizer();
    const cached = new CachedTokenizer(inner);
    cached.count('x');
    cached.clearCache();
    expect(cached.count('x')).toBe(inner.count('x'));
  });
});

describe('countMessageTokens / countMessages', () => {
  it('counts a single message', () => {
    const t = new UnicodeTokenizer();
    const n = countMessageTokens(t, 'user', 'hello');
    expect(n).toBeGreaterThan(0);
  });

  it('counts an array of messages', () => {
    const t = new UnicodeTokenizer();
    const total = countMessages(t, [
      { role: 'system', content: 'be brief' },
      { role: 'user', content: 'hello' },
    ]);
    expect(total).toBeGreaterThan(0);
  });
});

describe('wouldExceedMaxTokens', () => {
  it('returns false when the margin-adjusted count fits', () => {
    const t = new BpeTokenizer('cl100k');
    const text = 'Hello, world!';
    expect(wouldExceedMaxTokens(t, text, 10_000)).toBe(false);
  });

  it('returns true when the count crosses the margin-adjusted limit', () => {
    const t = new BpeTokenizer('cl100k');
    const text = 'Hello, world!';
    expect(wouldExceedMaxTokens(t, text, t.count(text))).toBe(true);
  });
});
