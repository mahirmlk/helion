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
});

describe('indent', () => {
  it('prefixes every non-empty line', () => {
    expect(indent('a\nb\nc', '  ')).toBe('  a\n  b\n  c');
  });
  it('preserves empty lines', () => {
    expect(indent('a\n\nb', '> ')).toBe('> a\n\n> b');
  });
});
