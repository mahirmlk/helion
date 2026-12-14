#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';

const desktopRoot = resolve(import.meta.dirname, '..', 'apps', 'desktop');
const repoRoot = resolve(import.meta.dirname, '..');
const executableName = process.platform === 'win32' ? 'bun.exe' : 'bun';
const bunExecutable =
  process.env.BUN_EXECUTABLE ??
  [process.env.USERPROFILE, process.env.HOME]
    .filter((directory) => typeof directory === 'string' && directory.length > 0)
    .map((directory) => join(directory, '.bun', 'bin', executableName))
    .find(existsSync) ??
  executableName;

const helperBuild = spawnSync(
  process.execPath,
  [join(repoRoot, 'packages', 'sandbox-helper', 'scripts', 'build.mjs')],
  {
    cwd: repoRoot,
    env: { ...process.env, HELION_SANDBOX_HELPER_STRICT: '1' },
    stdio: 'inherit',
  },
);
if (helperBuild.error) {
  console.error(`Failed to build the native filesystem helper: ${helperBuild.error.message}`);
  process.exit(1);
}
if (helperBuild.status !== 0) process.exit(helperBuild.status ?? 1);

const helperExtension = process.platform === 'win32' ? '.exe' : '';
const helperSource = join(
  repoRoot,
  'packages',
  'sandbox-helper',
  'bin',
  `helion-sandbox${helperExtension}`,
);
verifyBinary(helperSource, 'native helper');
const targetTriple = desktopTargetTriple();
const binDir = join(repoRoot, 'apps', 'desktop', 'src-tauri', 'bin');
// A fresh clone has no bin/ directory (it is git-ignored): create it
// before copying, or the first build fails on the copy instead of
// building anything.
mkdirSync(binDir, { recursive: true });
const helperDest = join(binDir, `helion-sandbox-${targetTriple}${helperExtension}`);
copyFileSync(helperSource, helperDest);
verifyBinary(helperDest, 'native helper (staged)');

for (const args of [
  ['run', 'build:sidecar'],
  ['run', 'build'],
]) {
  const result = spawnSync(bunExecutable, args, {
    cwd: desktopRoot,
    env: process.env,
    stdio: 'inherit',
  });

  if (result.error) {
    console.error(`Failed to run ${bunExecutable} ${args.join(' ')}: ${result.error.message}`);
    process.exit(1);
  }

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

// Both external binaries must exist, be non-empty, and be executable
// before any cargo build consumes them. `cargo test` otherwise fails
// deep inside the Tauri build script with a missing-binary error that
// names neither the output nor the producing step.
verifyBinary(join(binDir, `helion-${targetTriple}${helperExtension}`), 'sidecar');
verifyBinary(helperDest, 'native helper (staged)');

if (process.platform === 'win32' && process.env.WINDOWS_CERTIFICATE_THUMBPRINT) {
  const signBinaries = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      join(repoRoot, 'scripts', 'sign-windows-artifacts.ps1'),
      '-Phase',
      'external-binaries',
    ],
    { cwd: repoRoot, env: process.env, stdio: 'inherit' },
  );
  if (signBinaries.error) {
    console.error(`Failed to sign Windows helper binaries: ${signBinaries.error.message}`);
    process.exit(1);
  }
  if (signBinaries.status !== 0) {
    process.exit(signBinaries.status ?? 1);
  }
}

function desktopTargetTriple() {
  const archByNode = { arm64: 'aarch64', x64: 'x86_64' };
  const arch = archByNode[process.arch];
  if (arch === undefined) {
    console.error(`unsupported host architecture for desktop build: ${process.arch}`);
    process.exit(1);
  }
  if (process.platform === 'win32') return `${arch}-pc-windows-msvc`;
  if (process.platform === 'darwin') return `${arch}-apple-darwin`;
  if (process.platform === 'linux') return `${arch}-unknown-linux-gnu`;
  console.error(`unsupported host platform for desktop build: ${process.platform}`);
  process.exit(1);
}

/**
 * Fail the desktop preparation when an expected executable is missing,
 * empty, or (off Windows) not executable. Arch correctness comes from
 * building on the host for the host triple above; a wrong-arch binary
 * staged by hand still fails later at spawn, with this check naming it.
 */
function verifyBinary(file, label) {
  let stat;
  try {
    stat = statSync(file);
  } catch {
    console.error(`${label} missing: ${file}`);
    process.exit(1);
  }
  if (!stat.isFile() || stat.size === 0) {
    console.error(`${label} is empty or not a file: ${file}`);
    process.exit(1);
  }
  if (process.platform !== 'win32') {
    if ((stat.mode & 0o111) === 0) {
      try {
        chmodSync(file, 0o755);
        stat = statSync(file);
      } catch {
        /* rechecked below */
      }
    }
    if ((stat.mode & 0o111) === 0) {
      console.error(`${label} is not executable: ${file}`);
      process.exit(1);
    }
  }
}
