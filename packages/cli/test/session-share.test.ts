import type { SessionRecord } from '@helion/sessions';
import { describe, expect, it } from 'vitest';
import {
  SHARE_FORMAT_VERSION,
  assertSafeMemberNames,
  buildShareFile,
  exportShareFile,
  parseShareFile,
} from '../src/lib/session-share.js';

const sampleRecord = (): SessionRecord => ({
  metadata: {
    id: 'sess_test_001',
    title: 'Test session',
    cwd: '/tmp',
    model: 'claude-sonnet-4-5',
    createdAt: 100,
    updatedAt: 200,
  },
  messages: [
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: 'hello' },
  ],
  fileJournal: [{ seq: 1, path: 'a.txt', content: 'A', recordedAt: 110 }],
  compactionEvents: [],
});

describe('session share', () => {
  it('builds a share file with the right shape', () => {
    const share = buildShareFile(sampleRecord(), '0.1.0');
    expect(share.manifest.format).toBe('helion-session');
    expect(share.manifest.version).toBe(SHARE_FORMAT_VERSION);
    expect(share.metadata.id).toBe('sess_test_001');
    expect(share.messages).toHaveLength(2);
    expect(share.journal).toHaveLength(1);
  });

  it('round-trips through export/parse', () => {
    const share = buildShareFile(sampleRecord(), '0.1.0');
    const raw = exportShareFile(share);
    const restored = parseShareFile(raw);
    expect(restored.metadata.id).toBe('sess_test_001');
    expect(restored.messages[0]?.content).toBe('hi');
    expect(restored.journal[0]?.path).toBe('a.txt');
  });

  it('rejects a malformed share file', () => {
    expect(() => parseShareFile('{"manifest":{}}')).toThrow(/manifest/);
  });

  it('accepts safe tar members', () => {
    expect(() =>
      assertSafeMemberNames(['session.json', 'journal/1.json', './x.json']),
    ).not.toThrow();
  });

  it('rejects traversal, absolute, and drive-letter members', () => {
    expect(() => assertSafeMemberNames(['../evil.json'])).toThrow();
    expect(() => assertSafeMemberNames(['a/../../evil.json'])).toThrow();
    expect(() => assertSafeMemberNames(['/etc/passwd'])).toThrow();
    expect(() => assertSafeMemberNames(['C:\\evil.json'])).toThrow();
    expect(() => assertSafeMemberNames([''])).toThrow();
  });
});
