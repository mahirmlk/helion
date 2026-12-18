import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionStore } from '@helion/sessions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  runSessionsAudit,
  runSessionsDelete,
  runSessionsList,
  runSessionsShow,
} from '../src/commands/sessions-runtime.js';
import { projectSessionsDir } from '../src/lib/paths.js';

let tmp: string;
let sessionsDirPath: string;
let store: SessionStore;

/** What the commands wrote to stdout. */
let out: string[];
let err: string[];

/** Capture the output of a command instead of writing it to the terminal. */
async function capture(fn: () => Promise<void>): Promise<void> {
  const outWrite = process.stdout.write.bind(process.stdout);
  const errWrite = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    out.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    err.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    await fn();
  } finally {
    process.stdout.write = outWrite;
    process.stderr.write = errWrite;
  }
}

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-sessions-json-'));
  sessionsDirPath = projectSessionsDir(tmp, tmp);
  store = new SessionStore(sessionsDirPath);
  await store.init();
  out = [];
  err = [];
});

afterEach(async () => {
  await store.close();
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('helion sessions --json (IMP-038)', () => {
  it('lists the sessions the store knows', async () => {
    await store.create({ id: 'sess_1', title: 'First', cwd: tmp, model: 'm' });
    await store.create({ id: 'sess_2', title: 'Second', cwd: tmp, model: 'm' });

    await capture(() => runSessionsList({ cwd: tmp, dataDir: tmp, json: true }));

    const listed = JSON.parse(out.join('')) as Array<{ id: string; title: string }>;
    expect(listed.map((s) => s.id).sort()).toEqual(['sess_1', 'sess_2']);
    // The store's own names, so the desktop can adapt them without guessing.
    expect(listed[0]).toHaveProperty('createdAt');
    expect(listed[0]).not.toHaveProperty('created_at');
  });

  it('reports a session as the store records it', async () => {
    await store.create({ id: 'sess_1', title: 'First', cwd: tmp, model: 'm' });
    await store.appendMessage('sess_1', { role: 'user', content: 'hi' });
    await store.appendMessage('sess_1', {
      role: 'assistant',
      content: 'hello',
      finish_reason: 'stop',
    });

    await capture(() =>
      runSessionsShow({ cwd: tmp, sessionId: 'sess_1', json: true, dataDir: tmp }),
    );

    const record = JSON.parse(out.join('')) as {
      metadata: { id: string; createdAt: number };
      messages: Array<{ role: string; content: string; finish_reason?: string }>;
    };
    expect(record.metadata.id).toBe('sess_1');
    expect(record.metadata.createdAt).toBeGreaterThan(0);
    expect(record.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(record.messages[1]?.finish_reason).toBe('stop');
  });

  it('redacts credential-shaped strings and sensitive read output in session exports', async () => {
    const key = 'sk-abcdefghijklmnopqrstuvwxyz123456';
    await store.create({ id: 'sess_private', title: 'Private', cwd: tmp, model: 'm' });
    await store.appendMessage('sess_private', { role: 'system', content: `system key ${key}` });
    await store.appendMessage('sess_private', { role: 'user', content: `key ${key}` });
    await store.appendMessage('sess_private', {
      role: 'assistant',
      content: `I saw ${key}`,
      finish_reason: 'tool_calls',
      tool_calls: [{ id: 'read-secret', name: 'read', arguments: { path: '.env' } }],
    });
    await store.appendMessage('sess_private', {
      role: 'tool',
      tool_call_id: 'read-secret',
      name: 'read',
      content: 'PRIVATE_ENV_VALUE',
    });

    await capture(() =>
      runSessionsShow({ cwd: tmp, sessionId: 'sess_private', json: true, dataDir: tmp }),
    );
    const json = out.join('');
    expect(json).not.toContain(key);
    expect(json).toContain('[redacted:openai-style-api-key]');
    expect(json).toContain('system key');
    expect(json).not.toContain('PRIVATE_ENV_VALUE');
    expect(json).toContain('[redacted:sensitive file output]');

    out = [];
    await capture(() => runSessionsShow({ cwd: tmp, sessionId: 'sess_private', dataDir: tmp }));
    expect(out.join('')).not.toContain(key);
    expect(out.join('')).not.toContain('PRIVATE_ENV_VALUE');
  });

  it('reports a session that does not exist as null', async () => {
    await capture(() =>
      runSessionsShow({ cwd: tmp, sessionId: 'sess_missing', json: true, dataDir: tmp }),
    );
    expect(JSON.parse(out.join(''))).toBeNull();
  });

  it('reports whether a session was deleted', async () => {
    await store.create({ id: 'sess_1', title: 'First', cwd: tmp, model: 'm' });

    await capture(() =>
      runSessionsDelete({ cwd: tmp, sessionId: 'sess_1', json: true, dataDir: tmp }),
    );
    expect(JSON.parse(out.join(''))).toBe(true);

    out = [];
    await capture(() =>
      runSessionsDelete({ cwd: tmp, sessionId: 'sess_1', json: true, dataDir: tmp }),
    );
    expect(JSON.parse(out.join(''))).toBe(false);
  });

  it('finds the sessions of a project the desktop asks about', async () => {
    // The desktop asks the CLI for a project's sessions with the project's
    // own path; the CLI has to resolve that path to the same store the
    // session was written to.
    const store2 = new SessionStore(projectSessionsDir(tmp, tmp));
    try {
      await store2.init();
      await store2.create({ id: 'sess_1', title: 'First', cwd: tmp, model: 'm' });
    } finally {
      await store2.close();
    }

    await capture(() => runSessionsList({ cwd: tmp, dataDir: tmp, json: true }));
    const listed = JSON.parse(out.join('')) as Array<{ id: string }>;
    expect(listed.map((s) => s.id)).toEqual(['sess_1']);
  });

  it('reports and verifies the security audit log', async () => {
    await store.create({ id: 'sess_1', title: 'First', cwd: tmp, model: 'm' });
    await store.appendAuditEvent('sess_1', {
      category: 'permission',
      action: 'shell',
      outcome: 'allow',
      subject: { command: 'echo sk-abcdefghijklmnopqrstuvwxyz123456' },
    });

    await capture(() =>
      runSessionsAudit({ cwd: tmp, sessionId: 'sess_1', json: true, dataDir: tmp }),
    );
    const report = JSON.parse(out.join('')) as {
      verification: { valid: boolean; records: number };
      records: Array<{ category: string; action: string }>;
    };
    expect(report.verification).toMatchObject({ valid: true, records: 1 });
    expect(report.records[0]).toMatchObject({ category: 'permission', action: 'shell' });
    expect(out.join('')).not.toContain('sk-abcdefghijklmnopqrstuvwxyz123456');

    out = [];
    err = [];
    await capture(() =>
      runSessionsAudit({
        cwd: tmp,
        sessionId: 'sess_1',
        verify: true,
        dataDir: tmp,
      }),
    );
    expect(err.join('')).toBe('');
    expect(out.join('')).toContain('is valid');

    out = [];
    await capture(() =>
      runSessionsAudit({
        cwd: tmp,
        sessionId: 'sess_1',
        verify: true,
        json: true,
        dataDir: tmp,
      }),
    );
    const verified = JSON.parse(out.join('')) as { verification: { valid: boolean } };
    expect(verified.verification.valid).toBe(true);
  });

  it('reports a broken audit chain without hiding the readable records', async () => {
    await store.create({ id: 'sess_1', cwd: tmp, model: 'm' });
    await store.appendAuditEvent('sess_1', {
      category: 'permission',
      action: 'shell',
      outcome: 'allow',
    });
    const logPath = path.join(sessionsDirPath, 'sess_1.audit.jsonl');
    const raw = await fsp.readFile(logPath, 'utf8');
    await fsp.writeFile(logPath, raw.replace('"allow"', '"deny"'), 'utf8');

    out = [];
    err = [];
    process.exitCode = 0;
    await capture(() =>
      runSessionsAudit({
        cwd: tmp,
        sessionId: 'sess_1',
        verify: true,
        json: true,
        dataDir: tmp,
      }),
    );
    expect(process.exitCode).toBe(1);
    const report = JSON.parse(out.join('')) as {
      verification: { valid: boolean; errors: string[] };
      records: unknown[];
    };
    expect(report.verification.valid).toBe(false);
    expect(report.verification.errors.join(' ')).toContain('hash mismatch');
    expect(report.records).toHaveLength(1);
    process.exitCode = 0;
  });

  it('honours the data directory the caller asked for', async () => {
    // The flag used to be accepted and then ignored: the commands read the
    // default data directory, so a caller pointing somewhere else saw
    // nothing.
    const other = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-sessions-other-'));
    try {
      const otherStore = new SessionStore(projectSessionsDir(tmp, other));
      try {
        await otherStore.init();
        await otherStore.create({ id: 'sess_elsewhere', title: 'Elsewhere', cwd: tmp, model: 'm' });
      } finally {
        await otherStore.close();
      }

      await capture(() => runSessionsList({ cwd: tmp, dataDir: other, json: true }));
      const listed = JSON.parse(out.join('')) as Array<{ id: string }>;
      expect(listed.map((s) => s.id)).toEqual(['sess_elsewhere']);
    } finally {
      await fsp.rm(other, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});

describe('helion sessions --data-dir (IMP-038)', () => {
  it('is wired to the command, not just to the function', async () => {
    // The commands take a `dataDir`; the flag has to reach them. A test
    // that calls the function directly cannot see a flag that was never
    // declared.
    const { buildProgram } = await import('../src/program.js');
    const program = buildProgram({
      providerFactory: async () => null,
      tools: [],
      systemPrompt: 'p',
    });
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await program.parseAsync([
      'node',
      'helion',
      'sessions',
      'list',
      '--json',
      '--data-dir',
      tmp,
      '--cwd',
      tmp,
    ]);
    const out = write.mock.calls.map((c) => c.join('')).join('');
    write.mockRestore();
    // The store's directory for this project is empty, so the list is
    // empty — but it is JSON, which is what the flag asked for.
    expect(JSON.parse(out)).toEqual([]);
  });
});
