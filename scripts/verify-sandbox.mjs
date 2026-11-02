#!/usr/bin/env node
// Verify the OS sandbox by running the escape probes against it.
//
// Usage: node --import tsx scripts/verify-sandbox.mjs
//
// Exits non-zero when a probe that could be verified did not behave as the
// policy requires. Probes that could not be verified on this machine (no
// mechanism, or the probe does not apply to this platform) are reported as
// `unverified` — never as passing.
//
// `--allow-unavailable` exits 0 when *nothing* could be verified, and says
// so. Use it where the machine is known not to be able to run the mechanism
// (a CI runner whose AppArmor profile blocks user namespaces), and pair it
// with a run somewhere that can.

import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { defaultPolicy } from '@helion/security/policy';
import { detectSandboxBackend, runEscapeProbes } from '@helion/shell';

const allowUnavailable = process.argv.includes('--allow-unavailable');

const projectDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-sandbox-verify-'));
const policy = {
  ...defaultPolicy(),
  backend: process.env.HELION_SANDBOX ?? 'auto',
  // The network probe needs the network to be denied to be meaningful; the
  // "allowed" probe is run separately with it enabled.
  allowNetwork: false,
};

const backend = detectSandboxBackend(policy, process.platform);
console.warn(`[sandbox] backend: ${backend ?? 'none available'}`);
console.warn(`[sandbox] project dir: ${projectDir}`);

let results;
try {
  results = await runEscapeProbes({ policy, projectDir });
} catch (err) {
  console.error(`[sandbox] the probes could not run: ${err instanceof Error ? err.message : err}`);
  await fsp.rm(projectDir, { recursive: true, force: true });
  process.exit(1);
}

for (const result of results) {
  const tag = result.status === 'passed' ? 'PASS' : result.status === 'failed' ? 'FAIL' : 'SKIP';
  console.warn(`[sandbox] [${tag}] ${result.id} — ${result.name}: ${result.detail}`);
}

const failures = results.filter((r) => r.status === 'failed');
const verified = results.filter((r) => r.status === 'passed');
const unverified = results.filter((r) => r.status === 'unverified');
console.warn(
  `[sandbox] ${verified.length} verified, ${unverified.length} unverified, ${failures.length} failed`,
);

await fsp.rm(projectDir, { recursive: true, force: true });

if (failures.length > 0) {
  process.exit(1);
}
if (verified.length === 0) {
  // Nothing was verified. The sandbox may be missing, unusable, or disabled
  // — reporting success here would claim a verification that never happened.
  if (allowUnavailable) {
    console.error(
      '[sandbox] nothing was verified: the mechanism is not available on this ' +
        'machine, so the sandbox was not exercised here.',
    );
    process.exit(0);
  }
  console.error(
    '[sandbox] nothing was verified: no probe could run on this machine. ' +
      'The sandbox is not being exercised.',
  );
  process.exit(1);
}
process.exit(0);
