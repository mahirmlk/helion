import { describe, expect, it } from 'vitest';
import {
  formatCost,
  formatDuration,
  formatRelativeTime,
  formatTokens,
  indent,
  truncate,
} from '../src/render/format.js';

describe('formatTokens', () => {
  it('renders small counts plainly', () => {
    expect(formatTokens(0)).toBe('0');
    expect(formatTokens(999)).toBe('999');
  });
  it('uses k for thousands', () => {
    expect(formatTokens(1000)).toBe('1.0k');
    expect(formatTokens(12_345)).toBe('12.3k');
  });
  it('uses M for millions', () => {
    expect(formatTokens(1_000_000)).toBe('1.00M');
  });
});

describe('formatCost', () => {
  it('renders zero', () => {
    expect(formatCost(0)).toBe('$0.00');
  });
  it('renders sub-cent costs with 4 decimals', () => {
    expect(formatCost(0.0001)).toBe('$0.0001');
  });
  it('renders sub-dollar costs with 3 decimals', () => {
    expect(formatCost(0.5)).toBe('$0.500');
  });
  it('renders full-dollar costs with 2 decimals', () => {
    expect(formatCost(12.34)).toBe('$12.34');
  });
});

describe('formatDuration', () => {
  it('renders sub-second in ms', () => {
    expect(formatDuration(123)).toBe('123ms');
  });
  it('renders sub-minute in seconds', () => {
    expect(formatDuration(1500)).toBe('1.5s');
  });
  it('renders minute+second breakdown', () => {
    expect(formatDuration(75_000)).toBe('1m 15s');
  });
  it('floors seconds so the s→m boundary does not round across the label', () => {
    // 59_999ms must not display as '60.0s'
    expect(formatDuration(59_999)).toBe('59.9s');
    expect(formatDuration(60_000)).toBe('1m 0s');
    expect(formatDuration(61_000)).toBe('1m 1s');
  });
  it('renders hours for durations of an hour or more', () => {
    expect(formatDuration(3_600_000)).toBe('1h 0m');
    expect(formatDuration(5_400_000)).toBe('1h 30m');
    expect(formatDuration(7_385_000)).toBe('2h 3m');
  });
  it('clamps non-finite and negative inputs to 0ms', () => {
    // Chosen: clamp to '0ms' rather than rendering a signed/NaN raw value.
    expect(formatDuration(-5)).toBe('0ms');
    expect(formatDuration(Number.NaN)).toBe('0ms');
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('0ms');
  });
});

describe('formatRelativeTime', () => {
  const now = 1_700_000_000_000;
  it('renders "just now" for sub-minute', () => {
    expect(formatRelativeTime(now - 30_000, now)).toBe('just now');
  });
  it('renders minutes', () => {
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe('5m ago');
  });
  it('renders hours', () => {
    expect(formatRelativeTime(now - 2 * 3_600_000, now)).toBe('2h ago');
  });
  it('renders days', () => {
    expect(formatRelativeTime(now - 3 * 86_400_000, now)).toBe('3d ago');
  });
  it('renders ISO date for old timestamps', () => {
    expect(formatRelativeTime(now - 30 * 86_400_000, now)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it('uses the LOCAL calendar date for old timestamps', () => {
    const base = new Date(2022, 5, 20, 1, 15);
    const epoch = base.getTime();
    const old = epoch - 90 * 86_400_000;
    const d = new Date(old);
    const expected = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`;
    expect(formatRelativeTime(old, epoch)).toBe(expected);
    // When the local date differs from the UTC date, a toISOString-based
    // implementation would return the wrong day — assert that cannot happen.
    const utcDate = d.toISOString().slice(0, 10);
    if (utcDate !== expected) {
      expect(formatRelativeTime(old, epoch)).not.toBe(utcDate);
    }
  });
  it('returns the absolute date for future timestamps', () => {
    const base = new Date(2022, 5, 20, 12, 0);
    expect(formatRelativeTime(base.getTime() + 5 * 60_000, base.getTime())).toMatch(
      /^\d{4}-\d{2}-\d{2}$/,
    );
  });
  it('returns "unknown" for non-finite input', () => {
    expect(formatRelativeTime(Number.NaN, now)).toBe('unknown');
    expect(formatRelativeTime(now, Number.NaN)).toBe('unknown');
    expect(formatRelativeTime(Number.POSITIVE_INFINITY, now)).toBe('unknown');
  });
});

describe('truncate', () => {
  it('returns short strings unchanged', () => {
    expect(truncate('hi', 10)).toBe('hi');
  });
  it('truncates with default ellipsis', () => {
    expect(truncate('hello world', 8)).toBe('hello w…');
  });
  it('truncates with custom suffix', () => {
    expect(truncate('hello world', 9, '...')).toBe('hello ...');
  });
  it('never produces lone surrogates from astral characters', () => {
    const out = truncate('\u{1F44D}\u{1F44D}\u{1F44D}', 2);
    // Round-tripping through code points proves no half-cut surrogate pair.
    expect(Array.from(out).join('')).toBe(out);
    expect(out).toBe('\u{1F44D}\u2026');
  });
  it('counts code points, not UTF-16 units', () => {
    expect(truncate('\u{1F44D}'.repeat(5), 4)).toBe('\u{1F44D}\u{1F44D}\u{1F44D}\u2026');
  });
  it('returns empty string for maxLen 0', () => {
    expect(truncate('abc', 0)).toBe('');
  });
  it('drops the suffix when maxLen does not fit it, only when truncating', () => {
    expect(truncate('abcdef', 2, '...')).toBe('ab');
    expect(truncate('ab', 2, '...')).toBe('ab');
  });
});

describe('indent', () => {
  it('prefixes every non-empty line', () => {
    expect(indent('a\nb\nc', '  ')).toBe('  a\n  b\n  c');
  });
  it('preserves empty lines', () => {
    expect(indent('a\n\nb', '> ')).toBe('> a\n\n> b');
  });
  it('treats CRLF content line-wise (CR stays at the end of each line)', () => {
    // Locked semantics: indent splits on \n only; \r is kept as part of the
    // line content, not treated as a line separator.
    expect(indent('a\r\nb\r\n', '  ')).toBe('  a\r\n  b\r\n');
  });
  it('prefixes whitespace-only lines because they are non-empty', () => {
    expect(indent('a\n   \nb', '> ')).toBe('> a\n>    \n> b');
  });
});
