#!/usr/bin/env node
// CLI smoke test.
//
// Runs the built binary and asserts that it starts and answers a trivial
// command. This is the executable form of the Phase 0 acceptance gate
// "the built CLI prints its version" — the packaging path is where the
// contract used to break (the compiled binary aborted at startup with
// "Cannot find package 'react-devtools-core'").
//
// `--version` alone is not enough: a Windows binary compiled with the
// repository root as the build's working directory starts and prints its
// version, but every absolute-path filesystem mutation fails with EPERM,
// so it cannot create its session directory. The second check below runs a
// command that really does touch the filesystem, which is what catches it.
//
// Usage: node scripts/smoke-cli.mjs [path-to-binary]

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

// The filesystem check: the binary must be able to create a directory
// outside its own tree. `sessions list` opens the session store, which
// creates `<data-dir>/sessions/<project-hash>`. A binary that cannot
// create directories fails here with EPERM while `--version` still passes.
//
// Windows can refuse that write for a moment while it scans a freshly
// written executable, so the check is repeated before it is called a
// failure — a single refusal is not a broken binary.
const workdir = mkdtempSync(path.join(tmpdir(), 'helion-cli-smoke-'));
// The data directory is deliberately not inside the working directory the
// binary is given: a compiled Bun binary cannot create a directory
// underneath its own working directory (the path is resolved inside the
// binary's embedded filesystem), and the check would fail on that rather
// than on the thing it is checking.
const dataDir = mkdtempSync(path.join(tmpdir(), 'helion-cli-smoke-data-'));
try {
  let last = null;
  let ok = false;
  for (let attempt = 1; attempt <= 5; attempt++) {
    const fs = spawnSync(binary, ['sessions', 'list', '--cwd', workdir], {
      encoding: 'utf8',
      timeout: 60_000,
      env: { ...process.env, HELION_DATA_DIR: dataDir },
    });
    if (fs.error) {
      console.error(`cli smoke test failed: ${fs.error.message}`);
      process.exit(1);
    }
    if (fs.status === 0) {
      ok = true;
      break;
    }
    last = fs;
    if (attempt < 5) {
      console.warn(`cli smoke test: attempt ${attempt} failed, retrying`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  if (!ok) {
    console.error(
      `cli smoke test failed: the binary could not use the filesystem (exit ${last?.status})`,
    );
    console.error(last?.stderr ?? '');
    process.exit(1);
  }
} finally {
  rmSync(workdir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

console.warn(`cli smoke test OK — version ${version}`);
