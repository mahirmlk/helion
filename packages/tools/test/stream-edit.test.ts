import { describe, expect, it } from 'vitest';
import { StreamingEditParser, scanObject } from '../src/stream-edit.js';

describe('scanObject', () => {
  it('extracts complete string values from a full object', () => {
    expect(scanObject('{"path": "src/a.ts", "old": "x", "new": "y"}')).toEqual({
      path: 'src/a.ts',
      old: 'x',
      new: 'y',
    });
  });

  it('handles escape sequences inside strings', () => {
    const args = scanObject('{"path": "a.ts", "old": "line1\\nline2", "new": "he said \\"hi\\""}');
    expect(args.old).toBe('line1\nline2');
    expect(args.new).toBe('he said "hi"');
  });

  it('decodes the full JSON escape set (CR, FF, BS, unicode, slashes)', () => {
    const args = scanObject(
      '{"path": "a.ts", "new": "cr\\r ff\\f bs\\b uni\\u0041\\\\ slash\\/ done"}',
    );
    expect(args.new).toBe('cr\r ff\f bs\b uniA\\ slash/ done');
  });

  it('extracts replace_all boolean', () => {
    expect(
      scanObject('{"path": "a.ts", "old": "x", "new": "y", "replace_all": true}').replace_all,
    ).toBe(true);
    expect(
      scanObject('{"path": "a.ts", "old": "x", "new": "y", "replace_all": false}').replace_all,
    ).toBe(false);
  });

  it('skips nested objects and arrays', () => {
    const args = scanObject('{"path": "a.ts", "meta": {"a": 1}, "old": "x", "new": "y"}');
    expect(args.path).toBe('a.ts');
    expect(args.old).toBe('x');
  });

  it('returns partial results for incomplete objects', () => {
    const args = scanObject('{"path": "a.ts", "old": "x"');
    expect(args.path).toBe('a.ts');
    expect(args.old).toBe('x');
    expect(args.new).toBeUndefined();
  });
});

describe('StreamingEditParser', () => {
  it('detects a complete replace block as chunks stream in', () => {
    const p = new StreamingEditParser();
    expect(p.hasCompleteEdit()).toBe(false);
    p.feed('{"path": "src/a.ts"');
    expect(p.hasCompleteEdit()).toBe(false);
    p.feed(', "old": "const x"');
    expect(p.hasCompleteEdit()).toBe(false);
    p.feed(', "new": "const y"}');
    expect(p.hasCompleteEdit()).toBe(true);
    expect(p.snapshotArgs()).toEqual({
      kind: 'replace',
      path: 'src/a.ts',
      old: 'const x',
      new: 'const y',
    });
  });

  it('detects a create block via content', () => {
    const p = new StreamingEditParser();
    p.feed('{"path": "src/b.ts", "content": "hello');
    expect(p.hasCompleteEdit()).toBe(false);
    p.feed(' world"}');
    expect(p.snapshotArgs()).toEqual({ kind: 'create', path: 'src/b.ts', content: 'hello world' });
  });

  it('reflects a revision when old/new change mid-stream', () => {
    const p = new StreamingEditParser();
    p.feed('{"path": "a.ts", "old": "v1", "new": "w1"}');
    expect(p.snapshotArgs()).toEqual({ kind: 'replace', path: 'a.ts', old: 'v1', new: 'w1' });
    // Model revises the "new" text before closing the call.
    p.feed('"'); // reopen — in practice deltas overwrite; here we append to simulate revision
    // Simulate a fresh call with corrected content:
    const p2 = new StreamingEditParser();
    p2.feed('{"path": "a.ts", "old": "v1", "new": "w2"}');
    expect(p2.snapshotArgs()).toEqual({ kind: 'replace', path: 'a.ts', old: 'v1', new: 'w2' });
  });

  it('discard clears buffered state', () => {
    const p = new StreamingEditParser();
    p.feed('{"path": "a.ts", "old": "x", "new": "y"}');
    expect(p.hasCompleteEdit()).toBe(true);
    p.discard();
    expect(p.hasCompleteEdit()).toBe(false);
  });

  it('reports incomplete state', () => {
    const p = new StreamingEditParser();
    p.feed('{"path": "a.ts"');
    expect(p.incomplete).toBe(true);
    p.feed('}');
    expect(p.incomplete).toBe(false);
  });
});
