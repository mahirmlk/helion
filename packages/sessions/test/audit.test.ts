import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { auditPath } from '../src/audit.js';
import { SessionStore } from '../src/index.js';

let tmpDir: string;
let store: SessionStore;

beforeEach(async () => {
  tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-audit-'));
  store = new SessionStore(tmpDir);
  await store.init();
});

afterEach(async () => {
  await store.close();
  await fsp.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const event = (action: string) => ({
  category: 'permission' as const,
  action,
  outcome: 'allow' as const,
  subject: { tool: 'bash', command: 'echo hello' },
});

describe('security audit log', () => {
  it('chains records and verifies a clean log', async () => {
    const first = await store.appendAuditEvent('s1', event('bash'));
    const second = await store.appendAuditEvent('s1', event('read'));

    expect(first.seq).toBe(1);
    expect(first.prev_hash).toBe('genesis');
    expect(second.seq).toBe(2);
    expect(second.prev_hash).toBe(first.hash);

    expect(await store.verifyAuditLog('s1')).toEqual({
      valid: true,
      records: 2,
      errors: [],
    });
  });

  it('writes to a separate file, not the replay or session database', async () => {
    await store.appendAuditEvent('s1', event('bash'));

    const auditFile = auditPath(tmpDir, 's1');
    expect(path.basename(auditFile)).toBe('s1.audit.jsonl');
    expect(await fsp.readFile(auditFile, 'utf8')).toContain('"category":"permission"');
  });

  it('detects an edited record', async () => {
    await store.appendAuditEvent('s1', event('bash'));
    const file = auditPath(tmpDir, 's1');
    const raw = await fsp.readFile(file, 'utf8');
    await fsp.writeFile(file, raw.replace('"action":"bash"', '"action":"rm -rf /"'), 'utf8');

    const result = await store.verifyAuditLog('s1');
    expect(result.valid).toBe(false);
    expect(result.errors.join('\n')).toContain('record hash mismatch');
  });

  it('detects a deleted record', async () => {
    await store.appendAuditEvent('s1', event('first'));
    await store.appendAuditEvent('s1', event('second'));
    await store.appendAuditEvent('s1', event('third'));

    const file = auditPath(tmpDir, 's1');
    const lines = (await fsp.readFile(file, 'utf8')).split('\n').filter(Boolean);
    await fsp.writeFile(file, `${lines[0]}\n${lines[2]}\n`, 'utf8');

    const result = await store.verifyAuditLog('s1');
    expect(result.valid).toBe(false);
    expect(result.errors.join('\n')).toContain('expected seq 2, got 3');
    expect(result.errors.join('\n')).toContain('previous hash mismatch');
  });

  it('serializes concurrent appends without duplicating a sequence', async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => store.appendAuditEvent('s1', event(`action-${i}`))),
    );

    const records = await store.loadAuditEvents('s1');
    expect(records.map((r) => r.seq)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect((await store.verifyAuditLog('s1')).valid).toBe(true);
  });

  it('does not carry the chain between sessions', async () => {
    const a = await store.appendAuditEvent('a', event('a'));
    const b = await store.appendAuditEvent('b', event('b'));

    expect(a.prev_hash).toBe('genesis');
    expect(b.prev_hash).toBe('genesis');
  });

  it('deletes the audit log with the session', async () => {
    await store.create({ id: 's1' });
    await store.appendAuditEvent('s1', event('bash'));
    expect(await store.loadAuditEvents('s1')).toHaveLength(1);

    await store.delete('s1');

    expect(await store.loadAuditEvents('s1')).toEqual([]);
    expect((await store.verifyAuditLog('s1')).valid).toBe(true);
  });
});
