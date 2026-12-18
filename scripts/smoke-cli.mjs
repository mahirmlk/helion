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
import { existsSync, statSync } from 'node:fs';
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

// The packaged CLI is a pair: the adjacent native helper is its mutation
// broker (and Windows sandbox launcher). A binary that only prints its
// version but cannot mutate files must not pass the smoke gate — staged
// archives are checked with this same script after extraction.
const helperName = process.platform === 'win32' ? 'helion-sandbox.exe' : 'helion-sandbox';
const helperPath = path.join(path.dirname(path.resolve(binary)), helperName);
if (!existsSync(helperPath) || !statSync(helperPath).isFile() || statSync(helperPath).size === 0) {
  console.error(`cli smoke test failed: adjacent sandbox helper missing or empty: ${helperPath}`);
  console.error(
    'stage the helper next to the CLI (bun run build:cli does this) or extract the full archive',
  );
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
