import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultPolicy } from '@helion/security/policy';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runEscapeProbes, sandboxAvailable } from '../src/index.js';

let tmp: string;
beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-escape-'));
});
afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('escape probes against the real sandbox (IMP-019)', () => {
  const policy = {
    ...defaultPolicy(),
    backend: 'auto' as const,
    allowNetwork: false,
    allowUnisolatedWindowsShell: true,
  };
  const availability = sandboxAvailable(policy);

  it('every verifiable probe behaves as the policy requires', async () => {
    const results = await runEscapeProbes({ policy, projectDir: tmp });

    expect(results.length).toBeGreaterThan(0);
    const failures = results.filter((r) => r.status === 'failed');
    if (failures.length > 0) {
      throw new Error(
        `escape probes failed:\n${failures.map((f) => `  ${f.id}: ${f.detail}`).join('\n')}`,
      );
    }
    // The runner must have actually verified something on a platform that has
    // a mechanism. When the mechanism is missing, every probe is unverified —
    // which is reported, not passed.
    const verified = results.filter((r) => r.status === 'passed');
    const unverified = results.filter((r) => r.status === 'unverified');
    expect(verified.length + unverified.length).toBe(results.length);
    if (availability.available && process.platform !== 'win32') {
      expect(verified.length).toBeGreaterThan(0);
    }
  }, 120_000);

  it('does not run probes when containment is explicitly disabled', async () => {
    const disabledPolicy = { ...policy, backend: 'none' as const };
    const results = await runEscapeProbes({ policy: disabledPolicy, projectDir: tmp });
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((result) => result.status === 'unverified')).toBe(true);
  }, 120_000);
});
