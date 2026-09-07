import { describe, expect, it } from 'vitest';
import { charWidth, countLines, measureWidth, truncate, wrapText } from '../src/render/unicode.js';

describe('unicode widths', () => {
  it('measures narrow glyphs as 1', () => {
    expect(measureWidth('abc')).toBe(3);
  });

  it('measures CJK and emoji as wide', () => {
    expect(charWidth('汉')).toBe(2);
    expect(measureWidth('你好')).toBe(4);
    expect(charWidth('🚀')).toBe(2);
    expect(measureWidth('a🚀b')).toBe(4);
  });

  it('treats combining marks as zero-width', () => {
    expect(charWidth('\u0301')).toBe(0);
  });

  it('counts wide glyphs correctly', () => {
    expect(countLines('你好世界', 4)).toBe(2);
  });
});

describe('wrapping', () => {
  it('hard-wraps narrow text', () => {
    expect(wrapText('abcdef', 3)).toEqual(['abc', 'def']);
  });

  it('avoids splitting wide glyphs', () => {
    expect(wrapText('你好世界', 4)).toEqual(['你好', '世界']);
  });

  it('handles newlines', () => {
    expect(wrapText('a\nb', 10)).toEqual(['a', 'b']);
  });
});

describe('truncation', () => {
  it('fits within the width', () => {
    expect(truncate('hello world', 5)).toBe('hello');
  });

  it('drops a wide glyph that would straddle the boundary', () => {
    expect(truncate('你好', 2)).toBe('你');
  });

  it('measures display width', () => {
    expect(measureWidth('hello')).toBe(5);
  });
});
