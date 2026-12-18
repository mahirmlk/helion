#!/usr/bin/env node

import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { escapeTests } from '@helion/security';
import { policyFromEnv } from '@helion/security/policy';
import {
  findWindowsSandboxHelper,
  getSandboxCapabilityReport,
  runEscapeProbes,
} from '@helion/shell';
import {
  windowsReleaseCapabilityFailures,
  windowsReleaseProbeFailures,
} from './lib/windows-release-gate.mjs';

if (process.platform !== 'win32') {
  throw new Error('The Windows release isolation gate must run on a Windows host.');
}

const policy = policyFromEnv();
const sourceHelper = findWindowsSandboxHelper(undefined, process.platform);
if (sourceHelper === null) {
  throw new Error(
    'Windows staging and production builds are blocked by Q-001: sandbox helper is missing.',
  );
}

// A restricted local checkout can mark executables Low Integrity, which makes
// AppContainer profile creation fail even when the same binary works normally.
// Probe the same helper bits from a standard-integrity temp directory; release
// packages place this helper beside the product executables.
const helperDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-windows-helper-'));
const helperPath = path.join(helperDir, path.basename(sourceHelper));
const previousHelper = process.env.HELION_SANDBOX_HELPER;
let projectDir;
try {
  await fsp.copyFile(sourceHelper, helperPath);
  process.env.HELION_SANDBOX_HELPER = helperPath;

  const report = getSandboxCapabilityReport(policy, process.platform, helperPath);
  const missing = windowsReleaseCapabilityFailures(report);
  if (missing.length > 0) {
    throw new Error(
      `Windows staging and production builds are blocked by Q-001: ${missing.join('; ')}.`,
    );
  }

  projectDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'helion-windows-release-gate-'));
  // Exercise the same helper path used by packaged CLI and Desktop sidecars.
  // The separate PowerShell verifier checks profile setup and adversarial
  // filesystem/network boundaries at Medium integrity before this gate runs.
  const results = await runEscapeProbes({
    policy: { ...policy, allowNetwork: false },
    projectDir,
    backend: report.backend ?? undefined,
  });
  const failures = windowsReleaseProbeFailures(report, escapeTests, results);
  if (failures.length > 0) {
    throw new Error(
      `Windows staging and production builds are blocked by Q-001: escape probes did not pass (${failures.join(', ')}).`,
    );
  }
  process.stdout.write('Windows filesystem and network isolation passed the release gate.\n');
} finally {
  if (previousHelper === undefined) {
    Reflect.deleteProperty(process.env, 'HELION_SANDBOX_HELPER');
  } else {
    process.env.HELION_SANDBOX_HELPER = previousHelper;
  }
  if (projectDir !== undefined) {
    await fsp.rm(projectDir, { recursive: true, force: true });
  }
  await fsp.rm(helperDir, { recursive: true, force: true });
}
