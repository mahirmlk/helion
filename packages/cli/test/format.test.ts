import { describe, expect, it } from 'vitest';
import {
  formatCost,
  formatDuration,
  formatRelativeTime,
  formatTokens,
  indent,
  truncate,
} from '../src/lib/format.js';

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
    expect(formatCost(0.123)).toBe('$0.123');
  });
  it('renders dollars with 2 decimals', () => {
    expect(formatCost(12.5)).toBe('$12.50');
  });
});

describe('formatDuration', () => {
  it('renders ms', () => {
    expect(formatDuration(123)).toBe('123ms');
  });
  it('renders seconds', () => {
    expect(formatDuration(1500)).toBe('1.5s');
  });
  it('renders minutes', () => {
    expect(formatDuration(125_000)).toBe('2m 5s');
  });
});

describe('formatRelativeTime', () => {
  const now = 1_700_000_000_000;
  it('renders "just now" for very recent', () => {
    expect(formatRelativeTime(now - 1000, now)).toBe('just now');
  });
  it('renders minutes', () => {
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe('5m ago');
  });
  it('renders hours', () => {
    expect(formatRelativeTime(now - 3 * 3_600_000, now)).toBe('3h ago');
  });
  it('renders days', () => {
    expect(formatRelativeTime(now - 4 * 86_400_000, now)).toBe('4d ago');
  });
  it('renders ISO date for > 7 days', () => {
    const out = formatRelativeTime(now - 30 * 86_400_000, now);
    expect(out).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('truncate', () => {
  it('returns input when shorter than max', () => {
    expect(truncate('abc', 10)).toBe('abc');
  });
  it('truncates with default suffix', () => {
    expect(truncate('abcdef', 4)).toBe('abc\u2026');
  });
  it('truncates with custom suffix', () => {
    expect(truncate('abcdef', 5, '...')).toBe('ab...');
  });
});

describe('indent', () => {
  it('indents every line', () => {
    expect(indent('a\nb', '\u00BB ')).toBe('\u00BB a\n\u00BB b');
  });
  it('does not indent empty lines', () => {
    expect(indent('a\n\nb', '\u00BB ')).toBe('\u00BB a\n\n\u00BB b');
  });
});
