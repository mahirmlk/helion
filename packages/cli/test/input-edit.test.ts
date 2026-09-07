import { describe, expect, it } from 'vitest';
import {
  clampCursor,
  codePointLength,
  deleteBackward,
  deleteForward,
  deleteWordAfter,
  deleteWordBefore,
  historyDown,
  historyUp,
  insertAt,
  sanitizePaste,
  wordEndAfter,
  wordStartBefore,
} from '../src/state/store.js';

describe('codePointLength / clampCursor', () => {
  it('counts code points, not UTF-16 units', () => {
    expect(codePointLength('abc')).toBe(3);
    // '👍🏽' = 4 UTF-16 units but 2 code points
    expect(codePointLength('👍🏽')).toBe(2);
    expect('👍🏽'.length).toBe(4);
  });

  it('clamps the cursor into [0, code point length]', () => {
    expect(clampCursor('abc', 99)).toBe(3);
    expect(clampCursor('abc', -5)).toBe(0);
    expect(clampCursor('👍🏽', 2)).toBe(2);
    expect(clampCursor('👍🏽', 4)).toBe(2);
  });
});

describe('insertAt', () => {
  it('inserts at the cursor and advances it past the insert', () => {
    expect(insertAt('hello', 2, 'XX')).toEqual({ text: 'heXXllo', cursor: 4 });
  });

  it('inserts at start and end', () => {
    expect(insertAt('abc', 0, 'Z')).toEqual({ text: 'Zabc', cursor: 1 });
    expect(insertAt('abc', 99, 'Z')).toEqual({ text: 'abcZ', cursor: 4 });
  });

  it('is surrogate-safe around emoji', () => {
    // '👍' is one code point; cursor 1 is after it
    expect(insertAt('👍!', 1, 'a')).toEqual({ text: '👍a!', cursor: 2 });
    expect(insertAt('👍🏽', 1, 'x')).toEqual({ text: '👍x🏽', cursor: 2 });
  });
});

describe('deleteBackward / deleteForward', () => {
  it('deletes before the cursor', () => {
    expect(deleteBackward('abcd', 2)).toEqual({ text: 'acd', cursor: 1 });
    expect(deleteBackward('abcd', 0)).toEqual({ text: 'abcd', cursor: 0 });
  });

  it('deletes after the cursor', () => {
    expect(deleteForward('abcd', 2)).toEqual({ text: 'abd', cursor: 2 });
    expect(deleteForward('abcd', 4)).toEqual({ text: 'abcd', cursor: 4 });
  });

  it('does not split surrogate pairs', () => {
    // '👍' is one code point; deleting backward from cursor 2 must remove the
    // whole emoji, not half a surrogate pair.
    expect(deleteBackward('a👍b', 2)).toEqual({ text: 'ab', cursor: 1 });
    expect(deleteForward('a👍b', 1)).toEqual({ text: 'ab', cursor: 1 });
  });
});

describe('word operations', () => {
  it('wordStartBefore skips trailing whitespace then the word', () => {
    expect(wordStartBefore('foo bar ', 8)).toBe(4);
    expect(wordStartBefore('foo bar', 7)).toBe(4);
    expect(wordStartBefore('foo', 3)).toBe(0);
  });

  it('wordEndAfter skips leading whitespace then the word', () => {
    expect(wordEndAfter('  foo bar', 0)).toBe(5);
    expect(wordEndAfter('foo', 0)).toBe(3);
  });

  it('deleteWordBefore removes the word and preceding spaces before the cursor', () => {
    expect(deleteWordBefore('foo bar ', 8)).toEqual({ text: 'foo ', cursor: 4 });
    expect(deleteWordBefore('foo', 3)).toEqual({ text: '', cursor: 0 });
  });

  it('deleteWordAfter removes the word after the cursor', () => {
    expect(deleteWordAfter('foo bar', 0)).toEqual({ text: ' bar', cursor: 0 });
    expect(deleteWordAfter('  foo bar', 0)).toEqual({ text: ' bar', cursor: 0 });
  });
});

describe('sanitizePaste', () => {
  it('keeps plain text intact', () => {
    expect(sanitizePaste('hello world')).toBe('hello world');
  });

  it('strips bracketed-paste markers and CSI sequences', () => {
    expect(sanitizePaste('\u001b[200~pasted text\u001b[201~')).toBe('pasted text');
    expect(sanitizePaste('a\u001b[1;31mred\u001b[0mb')).toBe('aredb');
  });

  it('strips OSC sequences', () => {
    expect(sanitizePaste('a\u001b]0;title\u0007b')).toBe('ab');
  });

  it('converts newlines to spaces and tabs to two spaces (single-line box)', () => {
    expect(sanitizePaste('line1\nline2\r\nline3')).toBe('line1 line2  line3');
    expect(sanitizePaste('a\tb')).toBe('a  b');
  });

  it('drops other control characters', () => {
    expect(sanitizePaste('a\u0000\u0001\u007Fb')).toBe('ab');
  });

  it('is surrogate-safe for emoji', () => {
    expect(sanitizePaste('👍🏽 ok')).toBe('👍🏽 ok');
  });
});

describe('history navigation', () => {
  const nav = { list: ['newest', 'middle', 'oldest'], idx: null, draft: '' };

  it('up saves the draft on the first step, then walks to older entries', () => {
    const first = historyUp(nav, 'in progress');
    expect(first).toMatchObject({ idx: 0, value: 'newest', draft: 'in progress' });
    const second = historyUp({ ...nav, idx: first.idx, draft: first.draft }, 'ignored');
    expect(second).toMatchObject({ idx: 1, value: 'middle', draft: 'in progress' });
  });

  it('up clamps at the oldest entry', () => {
    const atOldest = historyUp({ ...nav, idx: 2, draft: 'd' }, 'x');
    expect(atOldest).toMatchObject({ idx: 2, value: 'oldest' });
  });

  it('down returns to newer entries and restores the draft past the newest', () => {
    const step = historyDown({ ...nav, idx: 2, draft: 'in progress' });
    expect(step).toMatchObject({ idx: 1, value: 'middle' });
    const backToDraft = historyDown({ ...nav, idx: 0, draft: 'in progress' });
    expect(backToDraft).toMatchObject({ idx: null, value: 'in progress' });
  });

  it('down is a no-op when not navigating', () => {
    expect(historyDown(nav)).toMatchObject({ idx: null, value: '' });
  });

  it('up is a no-op with empty history', () => {
    expect(historyUp({ list: [], idx: null, draft: '' }, 'cur')).toMatchObject({
      idx: null,
      value: 'cur',
    });
  });
});
