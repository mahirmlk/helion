#!/usr/bin/env node
// Build the Windows sandbox helper (`helion-sandbox.exe`).
//
// The helper creates the Job Object that contains a sandboxed command's
// process tree. It is only needed on Windows; on other platforms the script
// prints a note and exits successfully.
//
// Output:
//   packages/sandbox-helper/bin/helion-sandbox.exe   (Windows)
//   packages/sandbox-helper/bin/helion-sandbox        (other platforms)
//
// Env:
//   HELION_SANDBOX_HELPER_STRICT=1  fail instead of warning when the build fails
//   CARGO_TARGET_DIR                override cargo's target directory

import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(scriptDir, '..');
const nativeDir = join(pkgRoot, 'native');
const outDir = join(pkgRoot, 'bin');
const isWindows = process.platform === 'win32';
const outName = isWindows ? 'helion-sandbox.exe' : 'helion-sandbox';

if (!isWindows) {
  console.warn(`[build-sandbox-helper] not needed on ${process.platform}; skipping`);
  process.exit(0);
}

const args = ['build', '--release'];
if (process.env.HELION_SANDBOX_HELPER_PROFILE === 'debug') args.push('--profile', 'dev');

console.warn(`[build-sandbox-helper] cargo ${args.join(' ')}`);
const r = spawnSync('cargo', args, { cwd: nativeDir, stdio: 'inherit', shell: true });
if (r.status !== 0) {
  const message = `[build-sandbox-helper] cargo build failed (status ${r.status})`;
  if (process.env.HELION_SANDBOX_HELPER_STRICT === '1') {
    console.error(message);
    process.exit(1);
  }
  console.warn(`${message} — the sandbox will refuse to run commands until it is built`);
  process.exit(0);
}

const built = join(nativeDir, 'target', 'release', outName);
if (!existsSync(built)) {
  const message = `[build-sandbox-helper] expected binary not found at ${built}`;
  if (process.env.HELION_SANDBOX_HELPER_STRICT === '1') {
    console.error(message);
    process.exit(1);
  }
  console.warn(message);
  process.exit(0);
}
mkdirSync(outDir, { recursive: true });
const target = join(outDir, outName);
copyFileSync(built, target);
if (isWindows) {
  try {
    chmodSync(target, 0o755);
  } catch {
    /* best effort */
  }
}
console.warn(`[build-sandbox-helper] ready: ${target}`);
