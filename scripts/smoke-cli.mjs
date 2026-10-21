#!/usr/bin/env node
// CLI smoke test.
//
// Runs the built binary and asserts that it starts and answers a trivial
// command. This is the executable form of the Phase 0 acceptance gate
// "the built CLI prints its version" — the packaging path is where the
// contract used to break (the compiled binary aborted at startup with
// "Cannot find package 'react-devtools-core'").
//
// Usage: node scripts/smoke-cli.mjs [path-to-binary]

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const repoRoot = path.resolve(import.meta.dirname, '..');
const binary =
  process.argv[2] ??
  path.join(repoRoot, 'dist', process.platform === 'win32' ? 'helion.exe' : 'helion');

if (!existsSync(binary)) {
  console.error(`cli binary not found: ${binary}`);
  console.error('build it first with: bun run build:cli');
  process.exit(1);
}

const r = spawnSync(binary, ['--version'], { encoding: 'utf8', timeout: 60_000 });
if (r.error) {
  console.error(`cli smoke test failed: ${r.error.message}`);
  process.exit(1);
}
if (r.status !== 0) {
  console.error(`cli smoke test failed (exit ${r.status})`);
  console.error(r.stderr ?? '');
  process.exit(1);
}
const version = (r.stdout ?? '').trim();
if (!/^\d+\.\d+\.\d+/.test(version)) {
  console.error(`cli smoke test failed: unexpected --version output: ${JSON.stringify(version)}`);
  process.exit(1);
}
console.warn(`cli smoke test OK — version ${version}`);
