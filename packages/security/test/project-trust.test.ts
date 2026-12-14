import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { projectConfigTrustFingerprint } from '../src/project-trust.js';

let tempRoot = '';

afterEach(async () => {
  if (tempRoot) await fsp.rm(tempRoot, { recursive: true, force: true });
  tempRoot = '';
});

describe('projectConfigTrustFingerprint', () => {
  it('binds exact bytes to the canonical workspace', async () => {
    tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-project-trust-'));
    const otherWorkspace = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-project-trust-'));
    const first = await projectConfigTrustFingerprint(tempRoot, '{"servers":{}}');
    const unchanged = await projectConfigTrustFingerprint(tempRoot, '{"servers":{}}');
    const changedBytes = await projectConfigTrustFingerprint(tempRoot, '{"servers": {}}');
    const otherRoot = await projectConfigTrustFingerprint(otherWorkspace, '{"servers":{}}');

    await fsp.rm(otherWorkspace, { recursive: true, force: true });
    expect(unchanged).toBe(first);
    expect(changedBytes).not.toBe(first);
    expect(otherRoot).not.toBe(first);
  });

  it('rejects a missing workspace instead of issuing a trust fingerprint', async () => {
    await expect(
      projectConfigTrustFingerprint(path.join(os.tmpdir(), 'helion-no-such-workspace'), '{}'),
    ).rejects.toThrow();
  });
});
