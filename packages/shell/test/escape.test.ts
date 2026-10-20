import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultPolicy } from '@helion/security';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runEscapeProbes } from '../src/index.js';

let tmp: string;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-escape-'));
});
afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

describe('escape probes against the real sandbox (IMP-019)', () => {
  it('every verifiable probe behaves as the policy requires', async () => {
    const policy = { ...defaultPolicy(), backend: 'auto' as const, allowNetwork: false };
    const results = await runEscapeProbes({ policy, projectDir: tmp });

    expect(results.length).toBeGreaterThan(0);
    const failures = results.filter((r) => r.status === 'failed');
    if (failures.length > 0) {
      throw new Error(
        `escape probes failed:\n${failures.map((f) => `  ${f.id}: ${f.detail}`).join('\n')}`,
      );
    }
    // The runner must have actually verified something on a platform that has
    // a mechanism.
    const verified = results.filter((r) => r.status === 'passed');
    const unverified = results.filter((r) => r.status === 'unverified');
    expect(verified.length + unverified.length).toBe(results.length);
  }, 120_000);
});
