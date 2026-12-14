#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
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
if (!existsSync(helperSource)) {
  console.error(`Native filesystem helper was not produced: ${helperSource}`);
  process.exit(1);
}
const targetTriple = desktopTargetTriple();
copyFileSync(
  helperSource,
  join(
    repoRoot,
    'apps',
    'desktop',
    'src-tauri',
    'bin',
    `helion-sandbox-${targetTriple}${helperExtension}`,
  ),
);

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
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  if (process.platform === 'win32') return `${arch}-pc-windows-msvc`;
  if (process.platform === 'darwin') return `${arch}-apple-darwin`;
  return `${arch}-unknown-linux-gnu`;
}
