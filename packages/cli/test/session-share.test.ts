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

  it('redacts credentials and omits sensitive files from share exports', () => {
    const record = sampleRecord();
    record.messages = [
      { role: 'system', content: 'operator-only system prompt' },
      { role: 'user', content: 'key sk-abcdefghijklmnopqrstuvwxyz123456' },
      {
        role: 'assistant',
        content: '',
        finish_reason: 'tool_calls',
        tool_calls: [
          { id: 'secret-read', name: 'read', arguments: { path: '.env' } },
          { id: 'plain-read', name: 'read', arguments: { path: 'src/app.ts' } },
        ],
      },
      { role: 'tool', tool_call_id: 'secret-read', name: 'read', content: 'PRIVATE_VALUE' },
      {
        role: 'tool',
        tool_call_id: 'plain-read',
        name: 'read',
        content: 'token sk-abcdefghijklmnopqrstuvwxyz123456',
      },
    ];
    record.fileJournal = [
      { seq: 1, path: '.env', content: 'PRIVATE_VALUE', recordedAt: 110 },
      {
        seq: 2,
        path: 'src/app.ts',
        content: 'sk-abcdefghijklmnopqrstuvwxyz123456',
        recordedAt: 120,
      },
    ];

    const share = buildShareFile(record, '0.1.0');
    const raw = exportShareFile(share);
    expect(raw).not.toContain('operator-only system prompt');
    expect(raw).not.toContain('PRIVATE_VALUE');
    expect(raw).not.toContain('sk-abcdefghijklmnopqrstuvwxyz123456');
    expect(raw).toContain('[redacted:sensitive file output]');
    expect(share.journal.map((entry) => entry.path)).toEqual(['src/app.ts']);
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
