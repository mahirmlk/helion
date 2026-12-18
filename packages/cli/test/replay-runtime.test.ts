import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionStore } from '@helion/sessions';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runReplay } from '../src/commands/replay-runtime.js';
import { projectSessionsDir } from '../src/lib/paths.js';

let dir: string;
let dataDir: string;

beforeEach(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-replay-cli-'));
  dataDir = path.join(dir, 'data');
});

afterEach(async () => {
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

async function seedReplay(sessionId: string): Promise<string[]> {
  const store = new SessionStore(projectSessionsDir(dir, dataDir));
  await store.init();
  const lines = [
    JSON.stringify({
      magic: 'helion-replay-v1',
      t: 0,
      event: { type: 'session_start', session_id: sessionId, model: 'm1' },
    }),
    JSON.stringify({
      magic: 'helion-replay-v1',
      t: 10,
      event: { type: 'text_delta', delta: 'hello' },
    }),
    JSON.stringify({
      magic: 'helion-replay-v1',
      t: 20,
      event: { type: 'tool_call_start', id: 't1', name: 'read' },
    }),
    JSON.stringify({
      magic: 'helion-replay-v1',
      t: 30,
      event: {
        type: 'tool_call_end',
        id: 't1',
        name: 'read',
        arguments: { path: '.env' },
      },
    }),
    JSON.stringify({
      magic: 'helion-replay-v1',
      t: 35,
      event: {
        type: 'tool_result',
        id: 't1',
        name: 'read',
        output: 'PRIVATE_ENV_VALUE',
        is_error: false,
        duration_ms: 5,
      },
    }),
    JSON.stringify({
      magic: 'helion-replay-v1',
      t: 45,
      event: { type: 'session_end', reason: 'completed' },
    }),
  ];
  await store.appendReplayLines(sessionId, lines);
  await store.close();
  return lines;
}

// Patch process.stdout.write to capture output.
function captureStdout(fn: () => Promise<void>): Promise<string> {
  const writes: string[] = [];
  const original = process.stdout.write.bind(process.stdout);
  (process.stdout as unknown as { write: (s: string) => boolean }).write = (s: string) => {
    writes.push(s);
    return true;
  };
  return fn()
    .catch((e) => {
      throw e;
    })
    .finally(() => {
      (process.stdout as unknown as { write: (s: string) => boolean }).write = original;
    })
    .then(() => writes.join(''));
}

describe('helion replay command', () => {
  it('replays a recorded session to stdout', async () => {
    await seedReplay('sess_replay');
    const out = await captureStdout(async () => {
      await runReplay({
        cwd: dir,
        sessionId: 'sess_replay',
        speed: 0,
        dataDir,
      });
    });
    expect(out).toContain('▶ session sess_replay (m1)');
    expect(out).toContain('hello');
    expect(out).toContain('read');
    expect(out).toContain('■ session ended (completed)');
  });

  it('emits raw JSON records with --json', async () => {
    await seedReplay('sess_raw');
    const out = await captureStdout(async () => {
      await runReplay({ cwd: dir, sessionId: 'sess_raw', json: true, dataDir });
    });
    const lines = out.trim().split('\n');
    expect(lines).toHaveLength(6);
    expect(JSON.parse(lines[0]!).event.type).toBe('session_start');
    expect(out).not.toContain('PRIVATE_ENV_VALUE');
    expect(out).toContain('[redacted:sensitive file output]');
  });

  it('fails with non-zero exit for missing replay', async () => {
    let err = '';
    const original = process.stderr.write.bind(process.stderr);
    (process.stderr as unknown as { write: (s: string) => boolean }).write = (s: string) => {
      err += s;
      return true;
    };
    try {
      await runReplay({ cwd: dir, sessionId: 'missing', speed: 0, dataDir });
    } finally {
      (process.stderr as unknown as { write: (s: string) => boolean }).write = original;
    }
    expect(err).toContain('no replay recorded');
    expect(process.exitCode).toBe(1);
  });
});
