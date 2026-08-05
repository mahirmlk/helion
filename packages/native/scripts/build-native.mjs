#!/usr/bin/env bun
// Build the @helion/native Rust napi-rs addon into <package>/<name>.node.
//
// Output:
//   packages/native/helion-native.<platform-arch>.node
//   packages/native/index.node            (platform-agnostic copy)
//
// When the Rust toolchain (or the MSVC linker) is unavailable, this exits with
// code 0 and prints a warning — the TypeScript fallback in src/ts-core.ts is
// then used automatically by src/loader.ts. Use --strict to force a failure.
//
// Env:
//   CARGO_TARGET_DIR   override cargo target dir
//   --strict           exit non-zero if the build fails
//   --release          build in release mode (default)

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { arch, platform } from 'node:process';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(scriptDir, '..');
const targetName = `helion-native.${platform}-${arch}`;
const outNode = join(pkgRoot, `${targetName}.node`);
const aliasNode = join(pkgRoot, 'index.node');

const args = process.argv.slice(2);
let strict = false;
for (const a of args) {
  if (a === '--strict') strict = true;
  else if (a === '--help' || a === '-h') {
    console.warn('Usage: bun run build:native [--strict]');
    process.exit(0);
  } else {
    console.error(`unknown arg: ${a}`);
    process.exit(2);
  }
}

function fail(message) {
  if (strict) {
    console.error(`[build-native] ${message}`);
    process.exit(1);
  }
  console.warn(`[build-native] ${message}`);
  console.warn('[build-native] continuing with the TypeScript fallback (src/ts-core.ts).');
}

const cargo = spawnSync('cargo', ['--version'], { encoding: 'utf8' });
if (cargo.status !== 0) {
  fail('cargo not found on PATH; the Rust addon cannot be built.');
  process.exit(0);
}

// A quick pre-flight check that a usable linker exists. On Windows the MSVC
// linker (`link.exe`) ships with the C++ Build Tools; its absence is the most
// common blocker for napi-rs builds on this machine.
const preflight = spawnSync(
  'cargo',
  [
    'build',
    '--manifest-path',
    join(pkgRoot, 'native', 'Cargo.toml'),
    '--target-dir',
    join(pkgRoot, 'native', 'target'),
    '--release',
  ],
  {
    cwd: pkgRoot,
    encoding: 'utf8',
  },
);
if (preflight.status !== 0) {
  const out = `${preflight.stdout}\n${preflight.stderr}`;
  if (/linker\s+`?link\.exe`?\s+not\s+found|error:\s+linker/i.test(out)) {
    fail('MSVC linker not found. Install Visual Studio Build Tools with the C++ workload.');
    process.exit(0);
  }
  fail(`cargo build failed (status ${preflight.status}).`);
  process.exit(0);
}

if (!existsSync(outNode)) {
  fail(`addon output missing after build: ${outNode}`);
  process.exit(0);
}

mkdirSync(dirname(aliasNode), { recursive: true });
copyFileSync(outNode, aliasNode);
console.warn(`[build-native] addon ready: ${outNode} -> ${aliasNode}`);
