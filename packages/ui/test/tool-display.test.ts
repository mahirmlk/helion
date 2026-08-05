import { describe, expect, it } from 'vitest';
import {
  STATUS_ICON,
  TOOL_KIND,
  countLines,
  previewLines,
  stringifyArgs,
} from '../src/render/tool-display.js';

describe('stringifyArgs', () => {
  it('returns strings as-is', () => {
    expect(stringifyArgs('ls -la')).toBe('ls -la');
  });
  it('JSON-stringifies objects', () => {
    const out = stringifyArgs({ path: 'foo', count: 3 });
    expect(out).toContain('"path": "foo"');
    expect(out).toContain('"count": 3');
  });
  it('falls back to String() for non-serializable values', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const out = stringifyArgs(circular);
    expect(typeof out).toBe('string');
  });
});

describe('countLines', () => {
  it('returns 0 for empty string', () => {
    expect(countLines('')).toBe(0);
  });
  it('counts newlines + 1', () => {
    expect(countLines('a\nb\nc')).toBe(3);
  });
});

describe('previewLines', () => {
  it('returns full text when under limit', () => {
    expect(previewLines('a\nb', 5, false)).toBe('a\nb');
  });
  it('slices when over limit and not expanded', () => {
    expect(previewLines('a\nb\nc\nd\ne', 2, false)).toBe('a\nb');
  });
  it('returns full text when expanded', () => {
    expect(previewLines('a\nb\nc', 1, true)).toBe('a\nb\nc');
  });
});

describe('STATUS_ICON', () => {
  it('has icons for each status', () => {
    expect(STATUS_ICON.running).toBeTruthy();
    expect(STATUS_ICON.done).toBeTruthy();
    expect(STATUS_ICON.error).toBeTruthy();
  });
});

describe('TOOL_KIND', () => {
  it('maps read-family tools to read', () => {
    expect(TOOL_KIND.read).toBe('read');
    expect(TOOL_KIND.glob).toBe('read');
    expect(TOOL_KIND.grep).toBe('read');
  });
  it('maps write-family tools to write', () => {
    expect(TOOL_KIND.write).toBe('write');
    expect(TOOL_KIND.edit).toBe('write');
  });
  it('maps shell-family tools to shell', () => {
    expect(TOOL_KIND.bash).toBe('shell');
    expect(TOOL_KIND.shell).toBe('shell');
  });
});
